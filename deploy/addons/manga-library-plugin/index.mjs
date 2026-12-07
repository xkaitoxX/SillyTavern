/*
 * Manga Library - SillyTavern server plugin (private deployment).
 *
 * Turns uploaded manga (.cbz / .zip / page images) and written stories or task lists (.txt / .md) into roleplay notes using the LOCAL Ollama vision
 * model, in the background, one page at a time. Pages are shrunk before reading (much faster on CPU).
 * The finished Markdown file is saved to the user's Data Bank files; the Companion Hub page attaches it.
 *
 * Routes (under /api/plugins/manga-library, behind SillyTavern's login + CSRF):
 *   POST /create            {title, model, ollamaUrl, target}      -> {id}
 *   POST /upload/:id?name=   raw file body (octet-stream)           -> {ok}
 *   POST /start/:id                                                 -> {ok}
 *   GET  /jobs                                                      -> [job...]
 *   POST /cancel/:id   POST /delete/:id
 *   GET  /memory/:id   POST /memory/:id {text}   POST /remember/:id   (story memory: view / edit / rebuild)
 * After the notes are written, a short "story memory" (storyline, characters, how they talk, things to remember)
 * is condensed from them. The Companion Hub sends it with every message of chats that have this manga attached.
 * Data: <user root>/manga-library/<job id>/ (uploads, page cache, state). Install: copy this folder to
 * SillyTavern/plugins/manga-library and set enableServerPlugins: true in config.yaml.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import yauzl from 'yauzl';
import { Jimp, JimpMime } from '../../src/jimp.js';

export const info = { id: 'manga-library', name: 'Manga Library', description: 'Convert manga into roleplay notes with a local vision model.' };

const IMG = /\.(jpe?g|png|webp|gif|bmp)$/i;
const TXT = /\.(txt|md|markdown)$/i;
const MAX_SIDE = 896;          // longest side sent to the model; ~4x fewer image tokens than a 1500-2000px page
const PAGE_TOKENS = 380;
const queue = [];              // [{root, id}]
let working = null;            // {root, id}
const cancelled = new Set();

const PAGE_PROMPT = (n, known) => `This is page ${n} of a manga/comic. Write concise notes for a roleplay reference:
1. Characters on the page (names if shown or already known, otherwise short descriptions).
2. What happens, panel by panel, in reading order (manga reads right-to-left).
3. Dialogue: transcribe speech bubbles you can read, as  Name: "line".
4. Setting/mood.
Known so far: ${known}
Be factual and brief. No preamble.`;
const SUMMARY_PROMPT = (notes) => `Below are notes and/or text from a story (manga page notes, a written story, or a list of tasks and rules). Write a roleplay reference sheet in Markdown with sections:
## Characters (name - appearance, personality, how they speak, relationships)
## Setting & world
## Plot summary (in order)
## Roles, rules, tasks and duties (who gives which instructions, to whom, and how they respond - leave out if there are none)
## Memorable lines and moments
Only use what is in the notes or text.

NOTES:
${notes}`;

const MEMORY_PROMPT = (title, sheet) => `Below is a reference sheet for the story "${title}" (a manga, a written story, or a list of tasks and rules). Turn it into a STORY MEMORY that a roleplay AI will keep in mind during a long conversation.
Write in plain English, Markdown, about 700-1100 words, with exactly these sections:
## What the story is about
Two or three sentences on the premise and the main conflict, then a line "Tags:" with 5-12 short comma-separated tags for genre, tone and themes (for example: action, comedy, slow romance, rivalry, revenge, dominance and submission, humiliation, power imbalance, workplace, fantasy world).
## Storyline so far
Numbered list of the main events in order, one or two lines each. Finish with where the story currently stands.
## Characters
For each important character:
- **Name** - age (if shown), role. Tags: 3-6 short traits (for example: dominant, proud, shy, obedient, manipulative, protective).
- Personality and behaviour, motives, how they treat the others.
- How they talk: tone, manner, habits, typical kind of phrases (describe the style, do not copy long lines).
## Roles, rules & duties
Who is in charge of whom, ranks or positions, rules of the place or household, tasks and duties characters are given, instructions or orders and who gives them, rewards or punishments, and how each character responds to them.
## Relationships
Who is connected to whom and how that feels right now.
## Things to remember
Secrets, promises, unresolved threads, important objects or places, running jokes - details that could come up again later.
## World & setting
The place, its rules and atmosphere, briefly.
Only use facts from the sheet. Describe themes plainly and briefly. Write it as background knowledge, not as a script. No preamble.

REFERENCE SHEET:
${sheet}`;

const naturalKey = (s) => s.split(/(\d+)/).map(t => (/^\d+$/.test(t) ? t.padStart(8, '0') : t.toLowerCase())).join('');
const libRoot = (req) => path.join(req.user.directories.root, 'manga-library');
const jobDir = (root, id) => path.join(root, id);
const readState = (root, id) => JSON.parse(fs.readFileSync(path.join(jobDir(root, id), 'state.json'), 'utf8'));
const writeState = (root, id, st) => fs.writeFileSync(path.join(jobDir(root, id), 'state.json'), JSON.stringify(st, null, 1));
const validId = (id) => /^[a-f0-9]{16}$/.test(String(id));
const safeName = (n) => {
    const clean = String(n || 'file').replace(/[^\w.\- ()[\]]+/g, '_');
    const ext = path.extname(clean).slice(0, 10);
    return clean.slice(0, 110 - ext.length) + (clean.length > 110 ? ext : '');   // never lose the extension
};

function listZip(file) {
    return new Promise((resolve, reject) => {
        yauzl.open(file, { lazyEntries: true }, (err, zip) => {
            if (err) return reject(err);
            const names = [];
            zip.on('entry', (e) => { if (IMG.test(e.fileName) && !e.fileName.startsWith('__MACOSX')) names.push(e.fileName); zip.readEntry(); });
            zip.on('end', () => { zip.close(); resolve(names); });
            zip.on('error', reject);
            zip.readEntry();
        });
    });
}

function readZipEntry(file, name) {
    return new Promise((resolve, reject) => {
        yauzl.open(file, { lazyEntries: true }, (err, zip) => {
            if (err) return reject(err);
            zip.on('entry', (e) => {
                if (e.fileName !== name) return zip.readEntry();
                zip.openReadStream(e, (err2, stream) => {
                    if (err2) return reject(err2);
                    const chunks = [];
                    stream.on('data', c => chunks.push(c));
                    stream.on('end', () => { zip.close(); resolve(Buffer.concat(chunks)); });
                    stream.on('error', reject);
                });
            });
            zip.on('end', () => reject(new Error(`missing ${name}`)));
            zip.readEntry();
        });
    });
}

/** All pages of a job in reading order: [{key, load(): Buffer}] */
async function collectPages(dir) {
    const files = fs.readdirSync(path.join(dir, 'uploads')).sort((a, b) => naturalKey(a).localeCompare(naturalKey(b)));
    const pages = [];
    for (const f of files) {
        const full = path.join(dir, 'uploads', f);
        if (/\.(cbz|zip)$/i.test(f)) {
            const names = (await listZip(full)).sort((a, b) => naturalKey(a).localeCompare(naturalKey(b)));
            for (const n of names) pages.push({ key: `${f}::${n}`, load: () => readZipEntry(full, n) });
        } else if (IMG.test(f)) {
            pages.push({ key: f, load: async () => fs.readFileSync(full) });
        }
    }
    return pages;
}

function collectTexts(dir) {
    const files = fs.readdirSync(path.join(dir, 'uploads')).filter(f => TXT.test(f)).sort((a, b) => naturalKey(a).localeCompare(naturalKey(b)));
    return files.map(f => ({ name: f.replace(/^f\d{3}-/, ''), text: fs.readFileSync(path.join(dir, 'uploads', f), 'utf8').replace(/\r\n/g, '\n').trim() })).filter(t => t.text);
}

async function shrink(buf) {
    const img = await Jimp.read(buf);
    const { width, height } = img.bitmap;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    if (scale < 1) img.resize({ w: Math.round(width * scale), h: Math.round(height * scale) });
    return img.getBuffer(JimpMime.jpeg, { quality: 85, jpegColorSpace: 'ycbcr' });
}

/**
 * Ask Ollama and return the full reply, streaming.
 * Uses node:http rather than fetch: fetch (undici) aborts when no response headers arrive within 300 s,
 * and Ollama sends nothing until it has finished reading the prompt - on a busy CPU a long summary prompt
 * can take longer than that. node:http has no such limit; we only give up after 30 min of silence.
 */
function ollama(url, model, prompt, image, maxTokens, ctx, onPiece, retried = false) {
    const message = { role: 'user', content: prompt };
    if (image) message.images = [image.toString('base64')];
    const body = { model, stream: true, keep_alive: '30m', messages: [message], options: { num_predict: maxTokens, num_ctx: ctx, temperature: 0.2 } };
    if (!retried) body.think = false;
    const target = new URL(`${url}/api/chat`);
    const lib = target.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = lib.request(target, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, (res) => {
            if (res.statusCode === 400 && !retried) {
                res.resume();
                return resolve(ollama(url, model, prompt, image, maxTokens, ctx, onPiece, true));   // model without a thinking switch
            }
            if (res.statusCode >= 300) {
                let err = ''; res.on('data', c => { err += c; }); res.on('end', () => reject(new Error(`Ollama ${res.statusCode}: ${err.slice(0, 200)}`)));
                return;
            }
            res.setEncoding('utf8');
            let buf = '', out = '';
            const handle = (line) => {
                if (!line.trim()) return;
                const d = JSON.parse(line);
                if (d.error) throw new Error(`Ollama: ${d.error}`);
                out += d.message?.content || '';
                if (onPiece && !d.done) onPiece();
            };
            res.on('data', (chunk) => {
                buf += chunk;
                let nl;
                try {
                    while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
                } catch (e) { req.destroy(); reject(e); }
            });
            res.on('end', () => { try { handle(buf); resolve(out.trim()); } catch (e) { reject(e); } });
            res.on('error', reject);
        });
        req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error('Ollama did not respond for 30 minutes')));
        req.on('error', reject);
        req.end(payload);
    });
}

async function runJob(root, id) {
    const dir = jobDir(root, id);
    let st = readState(root, id);
    const cachePath = path.join(dir, 'pages.json');
    const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
    const pages = await collectPages(dir);
    const texts = collectTexts(dir);
    if (!pages.length && !texts.length) throw new Error('Nothing to read. Upload a .cbz/.zip/.pdf, page images or a .txt/.md story.');
    st = { ...st, status: 'running', total: pages.length, done: Object.keys(cache).length, error: null, startedAt: st.startedAt || Date.now() };
    writeState(root, id, st);
    const notes = [];
    let spent = 0, counted = 0;
    for (let i = 0; i < pages.length; i++) {
        if (cancelled.has(id)) { cancelled.delete(id); st.status = 'cancelled'; writeState(root, id, st); return; }
        const p = pages[i];
        if (!cache[p.key]) {
            const t0 = Date.now();
            const img = await shrink(await p.load());
            const known = notes.slice(-6).join(' ').slice(-600) || 'nothing yet';
            cache[p.key] = await ollama(st.ollamaUrl, st.model, PAGE_PROMPT(i + 1, known), img, PAGE_TOKENS, 6144);
            fs.writeFileSync(cachePath, JSON.stringify(cache));
            spent += Date.now() - t0; counted++;
            st.secPerPage = Math.round(spent / counted / 1000);
        }
        notes.push(cache[p.key]);
        st.done = i + 1;
        writeState(root, id, st);
    }
    st.status = 'summarising';
    const chunks = [];
    let buf = '';
    const add = (block) => { if (buf && buf.length + block.length > 8000) { chunks.push(buf); buf = ''; } buf += block; };
    notes.forEach((n, i) => add(`\n[Page ${i + 1}]\n${n}\n`));
    for (const t of texts) {
        // split long stories on paragraphs into ~7000-character pieces
        let piece = '';
        for (const para of t.text.split(/\n\s*\n/)) {
            if (piece && piece.length + para.length > 7000) { add(`\n[From "${t.name}"]\n${piece}\n`); piece = ''; }
            piece += (piece ? '\n\n' : '') + para.slice(0, 7000);
        }
        if (piece) add(`\n[From "${t.name}"]\n${piece}\n`);
    }
    if (buf) chunks.push(buf);
    const steps = chunks.length > 1 ? chunks.length + 1 : 1;   // one part per chunk, plus combining them
    st.summary = { step: 0, steps, pct: 0, phase: 'reading', tps: 0 };
    writeState(root, id, st);
    let lastWrite = 0;
    const part = async (prompt, maxTok) => {
        st.summary.step += 1; st.summary.phase = 'reading'; st.summary.tokens = 0; st.summary.max = maxTok;
        writeState(root, id, st);
        let t0 = 0;
        const text = await ollama(st.ollamaUrl, st.model, prompt, null, maxTok, 16384, () => {
            if (cancelled.has(id)) throw new Error('cancelled');
            const now = Date.now();
            if (!t0) { t0 = now; st.summary.phase = 'writing'; }
            st.summary.tokens += 1;
            const secs = (now - t0) / 1000;
            st.summary.tps = secs > 2 ? Math.round(st.summary.tokens / secs * 10) / 10 : 0;
            // a part usually ends well before its token cap; ~60% of the cap is a realistic expectation
            const partDone = Math.min(0.97, st.summary.tokens / (maxTok * 0.6));
            st.summary.pct = Math.round(((st.summary.step - 1) + partDone) / steps * 100);
            if (now - lastWrite > 2000) { lastWrite = now; writeState(root, id, st); }
        });
        st.summary.pct = Math.round(st.summary.step / steps * 100);
        writeState(root, id, st);
        return text;
    };
    const partials = [];
    const partsPath = path.join(dir, 'summary-parts.json');
    const saved = fs.existsSync(partsPath) ? JSON.parse(fs.readFileSync(partsPath, 'utf8')) : {};
    try {
        for (const [ci, c] of chunks.entries()) {
            const key = `${chunks.length}:${ci}:${c.length}`;          // invalidated if the notes change
            if (saved[key]) { partials.push(saved[key]); st.summary.step += 1; st.summary.pct = Math.round(st.summary.step / steps * 100); writeState(root, id, st); continue; }
            const text = await part(SUMMARY_PROMPT(c), 1200);
            saved[key] = text; fs.writeFileSync(partsPath, JSON.stringify(saved));
            partials.push(text);
        }
    } catch (e) {
        if (String(e.message) === 'cancelled') { cancelled.delete(id); st.status = 'cancelled'; writeState(root, id, st); return; }
        throw e;
    }
    const summary = partials.length === 1 ? partials[0] : await part(SUMMARY_PROMPT(partials.join('\n\n')), 1500);

    const md = `# ${st.title} - roleplay reference\n\n${summary}\n\n---\n\n# Page notes\n` + notes.map((n, i) => `\n## Page ${i + 1}\n${n}\n`).join('')
        + texts.map(t => `\n## Text: ${t.name}\n\n${t.text}\n`).join('');
    const filesDir = st.filesDir;
    fs.mkdirSync(filesDir, { recursive: true });
    const fileName = `manga-${safeName(st.title).replace(/\s+/g, '_')}-${id.slice(0, 6)}.md`;
    const filePath = path.join(filesDir, fileName);
    fs.writeFileSync(filePath, md, 'utf8');
    st = { ...st, status: 'done', finishedAt: Date.now(), output: { name: `${st.title} (${pages.length ? 'manga' : 'story'} notes).md`, url: st.filesUrlPrefix + fileName, size: Buffer.byteLength(md) }, memory: { status: 'queued' } };
    writeState(root, id, st);
}

function memoryPath(root, id) { return path.join(jobDir(root, id), 'memory.md'); }

// The reference sheet = the summary part of the notes file (before the page-by-page notes).
function readSheet(st) {
    if (!st.output?.url || !st.filesDir) throw new Error('No notes file yet');
    const file = path.join(st.filesDir, path.basename(st.output.url));
    if (!fs.existsSync(file)) throw new Error('The notes file was removed from the Data Bank');
    const md = fs.readFileSync(file, 'utf8');
    const cut = md.indexOf('\n---\n\n# Page notes');
    return (cut > 0 ? md.slice(0, cut) : md).replace(/^# .*\n+/, '').trim().slice(0, 24000);
}

async function buildMemory(root, id) {
    let st = readState(root, id);
    const sheet = readSheet(st);
    st.memory = { status: 'writing', pct: 0, tps: 0, tokens: 0 };
    writeState(root, id, st);
    const maxTok = 2000;
    let t0 = 0, lastWrite = 0;
    let text;
    try {
        text = await ollama(st.ollamaUrl, st.model, MEMORY_PROMPT(st.title, sheet), null, maxTok, 16384, () => {
            if (cancelled.has(id)) throw new Error('cancelled');
            const now = Date.now();
            if (!t0) t0 = now;
            st.memory.tokens += 1;
            const secs = (now - t0) / 1000;
            st.memory.tps = secs > 2 ? Math.round(st.memory.tokens / secs * 10) / 10 : 0;
            st.memory.pct = Math.min(97, Math.round(st.memory.tokens / (maxTok * 0.6) * 100));
            if (now - lastWrite > 2000) { lastWrite = now; writeState(root, id, st); }
        });
    } catch (e) {
        st = readState(root, id);
        if (String(e.message) === 'cancelled') { cancelled.delete(id); st.memory = { status: 'cancelled' }; }
        else st.memory = { status: 'error', error: String(e.message || e).slice(0, 300) };
        writeState(root, id, st);
        return;
    }
    text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (text.length < 200) { st = readState(root, id); st.memory = { status: 'error', error: 'The model returned an empty memory - try Rebuild' }; writeState(root, id, st); return; }
    fs.writeFileSync(memoryPath(root, id), text, 'utf8');
    st = readState(root, id);
    st.memory = { status: 'done', updated: Date.now(), chars: text.length, edited: false };
    writeState(root, id, st);
}

async function pump() {
    if (working || !queue.length) return;
    working = queue.shift();
    try {
        if (working.kind === 'memory') await buildMemory(working.root, working.id);
        else { await runJob(working.root, working.id); await buildMemory(working.root, working.id).catch(() => {}); }
    } catch (e) {
        if (working.kind === 'memory') { console.error('[manga-library] memory', e); return; }
        try { const st = readState(working.root, working.id); st.status = 'error'; st.error = String(e.message || e).slice(0, 300); writeState(working.root, working.id, st); } catch { /* deleted */ }
        console.error('[manga-library]', e);
    } finally {
        working = null;
        setImmediate(pump);
    }
}

function enqueueMemory(root, id) {
    if (working?.id === id || queue.some(q => q.id === id)) return;
    const st = readState(root, id);
    st.memory = { status: 'queued' }; writeState(root, id, st);
    queue.push({ root, id, kind: 'memory' });
    pump();
}

function enqueue(root, id) {
    if (working?.id === id || queue.some(q => q.id === id)) return;
    const st = readState(root, id);
    st.status = 'queued'; writeState(root, id, st);
    queue.push({ root, id });
    pump();
}

export async function init(router) {
    router.post('/create', (req, res) => {
        const { title, model, ollamaUrl, target, targetLabel } = req.body || {};
        if (!/^https?:\/\/[^\s]+$/i.test(String(ollamaUrl || ''))) return res.status(400).send('Invalid Ollama URL');
        const root = libRoot(req);
        const id = crypto.randomBytes(8).toString('hex');
        fs.mkdirSync(path.join(jobDir(root, id), 'uploads'), { recursive: true });
        const filesDir = req.user.directories.files;
        const filesUrlPrefix = path.relative(req.user.directories.root, filesDir).split(path.sep).join('/') + '/';
        writeState(root, id, {
            id, title: String(title || 'Untitled manga').slice(0, 100), model: String(model || 'qwen3.5:4b').slice(0, 80),
            ollamaUrl: String(ollamaUrl).replace(/\/+$/, ''), target: target ? String(target).slice(0, 300) : null, targetLabel: String(targetLabel || '').slice(0, 120),
            status: 'uploading', total: 0, done: 0, created: Date.now(), filesDir, filesUrlPrefix, attached: false,
        });
        res.send({ id });
    });

    router.post('/upload/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        const dir = path.join(jobDir(libRoot(req), id), 'uploads');
        if (!fs.existsSync(dir)) return res.sendStatus(404);
        const name = safeName(req.query.name);
        if (!IMG.test(name) && !TXT.test(name) && !/\.(cbz|zip)$/i.test(name)) return res.status(400).send('Use .cbz, .zip, image, .txt or .md files');
        const out = fs.createWriteStream(path.join(dir, name));
        req.pipe(out);
        out.on('finish', () => res.send({ ok: true }));
        out.on('error', (e) => res.status(500).send(String(e.message)));
    });

    router.post('/start/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id) || !fs.existsSync(jobDir(libRoot(req), id))) return res.sendStatus(404);
        enqueue(libRoot(req), id);
        res.send({ ok: true });
    });

    router.get('/jobs', (req, res) => {
        const root = libRoot(req);
        if (!fs.existsSync(root)) return res.send([]);
        const jobs = fs.readdirSync(root).filter(validId).map(id => { try { return readState(root, id); } catch { return null; } }).filter(Boolean);
        // uploads that never finished (browser closed, failed upload) -> show as failed instead of hanging forever
        for (const j of jobs) if (j.status === 'uploading' && Date.now() - j.created > 30 * 60 * 1000) {
            j.status = 'error'; j.error = 'Upload did not finish - remove this and add the file again';
            try { writeState(root, j.id, j); } catch { /* ignore */ }
        }
        // resume work interrupted by a restart
        for (const j of jobs) if (['running', 'queued', 'summarising'].includes(j.status) && working?.id !== j.id && !queue.some(q => q.id === j.id)) enqueue(root, j.id);
        for (const j of jobs) if (j.status === 'done' && ['queued', 'writing'].includes(j.memory?.status) && working?.id !== j.id && !queue.some(q => q.id === j.id)) enqueueMemory(root, j.id);
        res.send(jobs.map(({ filesDir, ...j }) => ({ ...j, position: queue.findIndex(q => q.id === j.id) })).sort((a, b) => b.created - a.created));
    });

    router.post('/attached/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        const root = libRoot(req);
        try { const st = readState(root, id); st.attached = true; writeState(root, id, st); res.send({ ok: true }); } catch { res.sendStatus(404); }
    });

    router.get('/memory/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        const file = memoryPath(libRoot(req), id);
        if (!fs.existsSync(file)) return res.sendStatus(404);
        res.send({ text: fs.readFileSync(file, 'utf8') });
    });

    router.post('/memory/:id', (req, res) => {
        const { id } = req.params;
        const text = String(req.body?.text ?? '').trim();
        if (!validId(id)) return res.sendStatus(400);
        if (!text || text.length > 40000) return res.status(400).send('Memory must be 1-40000 characters');
        const root = libRoot(req);
        try {
            const st = readState(root, id);
            if (working?.id === id) return res.status(409).send('Still being written - wait a moment');
            fs.writeFileSync(memoryPath(root, id), text, 'utf8');
            st.memory = { status: 'done', updated: Date.now(), chars: text.length, edited: true };
            writeState(root, id, st);
            res.send({ ok: true, memory: st.memory });
        } catch { res.sendStatus(404); }
    });

    router.post('/remember/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        const root = libRoot(req);
        try {
            const st = readState(root, id);
            if (st.status !== 'done') return res.status(409).send('The manga has not finished reading yet');
            readSheet(st);
            enqueueMemory(root, id);
            res.send({ ok: true });
        } catch (e) { res.status(400).send(String(e.message || e)); }
    });

    router.post('/cancel/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        const root = libRoot(req);
        const qi = queue.findIndex(q => q.id === id);
        if (qi >= 0) queue.splice(qi, 1);
        if (working?.id === id) cancelled.add(id);
        try {
            const st = readState(root, id);
            if (st.status !== 'done') st.status = 'cancelled';
            else if (['queued', 'writing'].includes(st.memory?.status)) st.memory = { status: 'cancelled' };
            writeState(root, id, st);
        } catch { /* ignore */ }
        res.send({ ok: true });
    });

    router.post('/delete/:id', (req, res) => {
        const { id } = req.params;
        if (!validId(id)) return res.sendStatus(400);
        if (working?.id === id) return res.status(409).send('Cancel it first');
        const qi = queue.findIndex(q => q.id === id);
        if (qi >= 0) queue.splice(qi, 1);
        fs.rmSync(jobDir(libRoot(req), id), { recursive: true, force: true });   // the notes file in the Data Bank is kept
        res.send({ ok: true });
    });
}

export async function exit() { queue.length = 0; }
