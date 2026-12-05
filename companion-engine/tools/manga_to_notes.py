#!/usr/bin/env python3
"""
Turn whole manga volumes/chapters into roleplay notes for SillyTavern's Data Bank.

Reads every page with your LOCAL vision model (Ollama, free and private), then writes one
Markdown file per volume/chapter:  page-by-page scene notes + a summary with characters,
setting and plot. Upload the .md files to SillyTavern -> Data Bank, turn on Vector Storage,
and characters can draw on the story during roleplay.

Inputs (any mix, any number):  folders of images, .cbz / .zip archives.
Pages are read in natural order (page2 before page10). Formats: jpg, jpeg, png, webp.
Long runs are resumable: finished pages are cached, so you can stop (Ctrl+C) and re-run.

  python manga_to_notes.py "D:\\Manga\\Vol 1.cbz" "D:\\Manga\\Vol 2.cbz"
  python manga_to_notes.py "D:\\Manga\\Chapter 12" --model qwen3.5:9b
  python manga_to_notes.py "D:\\Manga\\Vol 1.cbz" --limit 5        (quick test on 5 pages)

Output: <input name>_notes.md next to this script's "manga-notes" folder (or --out).
Personal use only: the notes come from books you own and stay on your PC.
"""
import argparse, base64, json, os, re, sys, time, urllib.request, zipfile

EXTS = (".jpg", ".jpeg", ".png", ".webp")
PAGE_PROMPT = (
    "This is page {n} of a manga/comic. Write concise notes for a roleplay reference:\n"
    "1. Characters on the page (names if shown or known from earlier, otherwise short descriptions).\n"
    "2. What happens, panel by panel, in reading order (manga reads right-to-left).\n"
    "3. Dialogue: transcribe speech bubbles you can read, as  Name: \"line\".\n"
    "4. Setting/mood.\n"
    "Known so far: {known}\n"
    "Be factual and brief. No preamble."
)
SUMMARY_PROMPT = (
    "Below are page-by-page notes from a manga. Write a roleplay reference sheet in Markdown with sections:\n"
    "## Characters (name - appearance, personality, how they speak, relationships)\n"
    "## Setting & world\n## Plot summary (in order)\n## Memorable lines and moments\n"
    "Only use what is in the notes.\n\nNOTES:\n{notes}"
)


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def load_pages(path):
    """Yield (page_name, image_bytes) in reading order."""
    if os.path.isdir(path):
        files = []
        for root, _, names in os.walk(path):
            files += [os.path.join(root, n) for n in names if n.lower().endswith(EXTS)]
        for f in sorted(files, key=lambda p: natural_key(os.path.relpath(p, path))):
            yield os.path.relpath(f, path), open(f, "rb").read()
    elif path.lower().endswith((".cbz", ".zip")):
        with zipfile.ZipFile(path) as z:
            names = sorted((n for n in z.namelist() if n.lower().endswith(EXTS) and not n.startswith("__MACOSX")), key=natural_key)
            for n in names:
                yield n, z.read(n)
    else:
        raise SystemExit(f"Unsupported input (use a folder, .cbz or .zip): {path}")


def ollama(host, model, prompt, image=None, max_tokens=500, ctx=8192):
    msg = {"role": "user", "content": prompt}
    if image is not None:
        msg["images"] = [base64.b64encode(image).decode()]
    body = {"model": model, "stream": False, "think": False, "messages": [msg],
            "options": {"num_predict": max_tokens, "num_ctx": ctx, "temperature": 0.2}, "keep_alive": "30m"}
    req = urllib.request.Request(host + "/api/chat", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=1800) as r:
        return json.loads(r.read())["message"]["content"].strip()


def known_characters(notes, limit=600):
    # short rolling context so names stay consistent across pages
    text = " ".join(n for _, n in notes[-6:])
    return (text[-limit:] if text else "nothing yet")


def process(path, a):
    title = os.path.splitext(os.path.basename(os.path.normpath(path)))[0]
    os.makedirs(a.out, exist_ok=True)
    cache_path = os.path.join(a.out, f".{title}.cache.json")
    cache = json.load(open(cache_path, encoding="utf-8")) if os.path.exists(cache_path) else {}
    pages = list(load_pages(path))
    if a.limit:
        pages = pages[: a.limit]
    print(f"\n== {title}: {len(pages)} pages (model {a.model})", flush=True)
    notes, t0 = [], time.time()
    for i, (name, img) in enumerate(pages, 1):
        if name in cache:
            notes.append((name, cache[name]))
            continue
        try:
            text = ollama(a.host, a.model, PAGE_PROMPT.format(n=i, known=known_characters(notes)), img)
        except Exception as e:
            print(f"  page {i} failed ({e}); will retry on next run", flush=True)
            continue
        cache[name] = text
        notes.append((name, text))
        json.dump(cache, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False)
        rate = (time.time() - t0) / max(1, i)
        print(f"  page {i}/{len(pages)} done  (~{rate * (len(pages) - i) / 60:.0f} min left)", flush=True)

    # Summary: condense in chunks so it fits the context window
    chunks, buf = [], ""
    for name, text in notes:
        if len(buf) + len(text) > 12000:
            chunks.append(buf); buf = ""
        buf += f"\n[{name}]\n{text}\n"
    if buf:
        chunks.append(buf)
    print("  writing summary...", flush=True)
    partials = [ollama(a.host, a.model, SUMMARY_PROMPT.format(notes=c), max_tokens=1200, ctx=16384) for c in chunks]
    summary = partials[0] if len(partials) == 1 else ollama(
        a.host, a.model, SUMMARY_PROMPT.format(notes="\n\n".join(partials)), max_tokens=1500, ctx=16384)

    out = os.path.join(a.out, f"{title}_notes.md")
    with open(out, "w", encoding="utf-8") as f:
        f.write(f"# {title} - roleplay reference\n\n{summary}\n\n---\n\n# Page notes\n")
        for i, (name, text) in enumerate(notes, 1):
            f.write(f"\n## Page {i}\n{text}\n")
    print(f"  saved -> {out}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+", help="folders, .cbz or .zip files")
    ap.add_argument("--model", default="qwen3.5:4b", help="Ollama vision model (qwen3.5:9b reads text better, ~2x slower)")
    ap.add_argument("--host", default="http://127.0.0.1:11434")
    ap.add_argument("--out", default=os.path.join(os.path.expanduser("~"), "manga-notes"))
    ap.add_argument("--limit", type=int, default=0, help="only the first N pages (for a quick test)")
    a = ap.parse_args()
    for p in a.inputs:
        process(p, a)
    print(f"\nAll done. Upload the _notes.md files from {a.out} to SillyTavern's Data Bank.")


if __name__ == "__main__":
    sys.exit(main())
