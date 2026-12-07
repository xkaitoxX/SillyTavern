/*
 * Companion Hub - a friendlier front page and layout for SillyTavern.
 *  - Home: gallery of character cards (portrait, name, tagline, tags) with search + filter chips
 *  - Side rail (bottom bar on phones): Home / Chat / Create / Characters / Settings
 *  - Portrait panel beside the chat on wide screens, with New chat / Edit
 * Purely additive: every original SillyTavern control stays where it was. Toggle in Extensions > Companion Hub
 * or with the /hub slash command.
 */
const MODULE = 'companion_hub';
const LOGO = '/scripts/extensions/third-party/companion-hub/logo.svg';
const DEFAULTS = { enabled: true, portrait: true, openHomeOnStart: true, tidyTop: true, unified: true, siteName: 'Mythweave' };

/* Settings menu: every original top-bar panel, grouped and labelled. [drawer element id, icon, label, hint] */
const MENU = [
    ['AI & connection', [
        ['sys-settings-button', 'fa-plug', 'Connection', 'AI provider, model, API key'],
        ['ai-config-button', 'fa-sliders', 'Response settings', 'Length, creativity, prompts'],
        ['advanced-formatting-button', 'fa-font', 'Prompt formatting', 'System prompt, templates'],
    ]],
    ['Characters & memory', [
        ['rightNavHolder', 'fa-address-card', 'Characters', 'Create, import, edit, groups'],
        ['persona-management-button', 'fa-face-smile', 'Your persona', 'Your name and description'],
        ['WI-SP-button', 'fa-book-atlas', 'Lorebooks & memory', 'World info, long-term facts'],
        ['@manga', 'fa-book-open', 'Manga Library', 'Turn manga into story notes'],
    ]],
    ['Look & extras', [
        ['user-settings-button', 'fa-user-gear', 'Appearance & app', 'Theme, layout, behaviour'],
        ['backgrounds-button', 'fa-panorama', 'Backgrounds', 'Chat background images'],
        ['extensions-settings-button', 'fa-cubes', 'Extensions', 'Voice, images, summaries, this layout'],
    ]],
];

const ctx = () => SillyTavern.getContext();
const settings = () => {
    const ext = ctx().extensionSettings;
    ext[MODULE] = Object.assign({}, DEFAULTS, ext[MODULE] || {});
    if (['Companions', 'Velvet Rose'].includes(ext[MODULE].siteName)) ext[MODULE].siteName = 'Mythweave';   // previous defaults
    return ext[MODULE];
};

const state = { query: '', filter: 'all' };

// Story pace: an instruction sent with every reply in the current chat (saved per chat).
const PACES = {
    slow: { label: 'Slow burn', icon: 'fa-hourglass-half',
        hint: 'Stays in the moment: dialogue, feelings, small details. The plot only moves when you move it.',
        prompt: '[Story pacing: SLOW BURN. Stay in the current scene and moment. Focus on dialogue, body language, feelings and sensory detail. Let relationships and tension build gradually. Do not skip time, change location or introduce major new plot events unless {{user}} leads there. React closely to what {{user}} just said or did.]' },
    steady: { label: 'Steady', icon: 'fa-shoe-prints',
        hint: 'Reacts to you, then moves the scene one step forward. Keeps track of what already happened.',
        prompt: '[Story pacing: STEADY. Respond to {{user}}\'s last message, then move the scene forward by one meaningful step: a new detail, a decision, a small development or a question that invites {{user}} to act. Stay consistent with earlier events, names, places and promises. Do not stall or repeat the same beat.]' },
    fast: { label: 'Fast-paced', icon: 'fa-person-running',
        hint: 'Keeps the plot moving: events, twists, scene changes. Skips quiet stretches.',
        prompt: '[Story pacing: FAST-PACED. Keep the story moving. After reacting to {{user}}, clearly advance the plot: introduce events, complications, discoveries, other characters or scene changes, and skip uneventful time with a short transition. End on a hook that gives {{user}} something to respond to. Keep established facts consistent.]' },
};
const PUSH_PROMPT = '[For this reply only: take the initiative and push the story forward with a significant new development, twist, arrival or scene change that fits what has happened so far, then hand the moment back to {{user}}.]';
let pushNext = false;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const avatarUrl = (file) => `/characters/${encodeURIComponent(file)}`;
const thumbUrl = (file) => ctx().getThumbnailUrl('avatar', file);

function tagline(ch) {
    const raw = ch?.data?.creator_notes || ch?.creatorcomment || ch?.personality || ch?.description || ch?.data?.description || '';
    const text = String(raw).replace(/\{\{[^}]+\}\}/g, '').replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim();
    return text.length > 110 ? text.slice(0, 107).trimEnd() + '…' : text;
}

function tagsFor(avatar) {
    const { tags, tagMap } = ctx();
    const ids = tagMap?.[avatar] || [];
    return ids.map(id => tags.find(t => t.id === id)).filter(Boolean);
}

function allTagsInUse() {
    const seen = new Map();
    for (const ch of ctx().characters) for (const t of tagsFor(ch.avatar)) seen.set(t.id, t);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const isFav = (ch) => ch.fav === true || ch.fav === 'true' || ch?.data?.extensions?.fav === true;

/* ---------------- DOM ---------------- */

function buildShell() {
    if ($('#ch-rail').length) return;
    const rail = $(`
      <nav id="ch-rail" aria-label="Companion Hub">
        <div class="ch-side-brand"><button class="ch-brand" data-act="home" title="Home"><img class="ch-logo" src="${LOGO}" alt=""><span class="ch-brand-name"></span></button>
          <button class="ch-collapse" data-act="collapse" title="Collapse sidebar"><i class="fa-solid fa-chevron-left"></i></button></div>
        <button class="ch-rail-btn" data-act="home" title="Home"><i class="fa-solid fa-house"></i><span>Home</span></button>
        <button class="ch-rail-btn" data-act="chat" title="Current chat"><i class="fa-solid fa-comment-dots"></i><span>Chat</span></button>
        <button class="ch-rail-btn" data-act="create" title="Create character"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Create</span></button>
        <button class="ch-rail-btn ch-desk" data-act="favs" title="Favourites"><i class="fa-solid fa-star"></i><span>Favourites</span></button>
        <button class="ch-rail-btn" data-act="characters" title="Character list"><i class="fa-solid fa-address-book"></i><span>List</span></button>
        <button class="ch-rail-btn ch-desk" data-act="manga" title="Manga Library"><i class="fa-solid fa-book-open"></i><span>Manga Library</span></button>
        <button class="ch-rail-btn ch-desk" data-act="profile" title="Your persona"><i class="fa-solid fa-user"></i><span>Profile</span></button>
        <div class="ch-side-sep ch-desk"></div>
        <div class="ch-side-label ch-desk">Recent chats</div>
        <div class="ch-side-recent ch-desk"></div>
        <div class="ch-side-spacer"></div>
        <button class="ch-rail-btn" data-act="settings" title="Settings"><i class="fa-solid fa-gear"></i><span>Settings</span></button>
      </nav>`);
    const home = $(`
      <section id="ch-home" aria-label="Characters">
        <header class="ch-home-head">
          <div class="ch-title">Your Worlds &amp; Characters</div>
          <button class="ch-new menu_button" data-act="create"><i class="fa-solid fa-plus"></i> New character</button>
        </header>
        <div class="ch-chips"></div>
        <div class="ch-section-label ch-recent-label">Continue chatting</div>
        <div class="ch-recent"></div>
        <div class="ch-section-label">All characters</div>
        <div class="ch-grid"></div>
        <div class="ch-empty">No characters match. <a href="#" data-act="create">Create one</a> or import a card.</div>
      </section>`);
    const manga = $(`
      <section id="ch-manga" aria-label="Manga Library">
        <div class="ch-home-head"><div class="ch-title">Manga Library</div></div>
        <p class="ch-manga-intro">Add a manga, a written story or your own list of tasks and rules. Your PC reads it in the background and writes a
          <b>story memory</b> - the storyline, each character's personality, tags, way of talking, roles, rules and duties - that your characters keep
          in mind. Add several to one chat and they're remembered together. You can close this page while it works.</p>
        <div class="ch-manga-form">
          <label class="ch-drop" tabindex="0">
            <input type="file" multiple accept=".cbz,.zip,.pdf,application/pdf,image/*,.txt,.md,text/plain" hidden>
            <i class="fa-solid fa-cloud-arrow-up"></i>
            <b>Choose or drop files</b>
            <small>Manga: .cbz, .zip, .pdf or page images · Stories and task lists: .txt or .md</small>
            <span class="ch-drop-files"></span>
          </label>
          <div class="ch-manga-fields">
            <label>Title <input type="text" class="text_pole ch-m-title" maxlength="100" placeholder="e.g. My Manga - Volume 1, or House rules"></label>
            <label>Or write / paste a story or task list <textarea class="text_pole ch-m-text" rows="4" placeholder="Paste a story, or write tasks, rules and duties - one per line"></textarea></label>
            <label>Use it for <select class="text_pole ch-m-target"></select>
              <small class="ch-m-target-hint"></small></label>
            <label>Reading mode <select class="text_pole ch-m-model">
              <option value="qwen3.5:4b">Fast (about 1 min per page)</option>
              <option value="qwen3.5:9b">Better reading of speech bubbles (about 2x slower)</option>
            </select></label>
            <button class="menu_button ch-new ch-m-start"><i class="fa-solid fa-play"></i> Upload and start</button>
            <div class="ch-m-upload"></div>
          </div>
        </div>
        <div class="ch-manga-tip"><i class="fa-solid fa-lightbulb"></i> The reading mode only matters for manga pages. Open <b>Story memory</b> on any item to read or correct what your characters remember.</div>
        <div class="ch-section-label">Your library</div>
        <div class="ch-manga-jobs"></div>
      </section>`);
    const portrait = $(`
      <aside id="ch-portrait" aria-label="Character">
        <div class="ch-portrait-img"></div>
        <div class="ch-portrait-body">
          <div class="ch-portrait-name"></div>
          <div class="ch-portrait-tag"></div>
          <div class="ch-portrait-tags"></div>
          <div class="ch-portrait-actions">
            <button class="menu_button" data-act="newchat"><i class="fa-solid fa-rotate"></i> New chat</button>
            <button class="menu_button" data-act="edit"><i class="fa-solid fa-pen"></i> Edit</button>
            <button class="menu_button" data-act="home"><i class="fa-solid fa-grip"></i> All</button>
          </div>
        </div>
      </aside>`);
    const menuHtml = MENU.map(([group, items]) => `
        <div class="ch-menu-group">${esc(group)}</div>
        ${items.map(([id, icon, label, hint]) => `
          <button class="ch-menu-item" data-drawer="${id}"><i class="fa-solid ${icon}"></i>
            <span><b>${esc(label)}</b><small>${esc(hint)}</small></span></button>`).join('')}`).join('');
    const top = $(`
      <header id="ch-topbar">
        <label class="ch-top-search"><i class="fa-solid fa-magnifying-glass"></i><input type="search" placeholder="Search characters…" autocomplete="off"></label>
        <div class="ch-top-char" title="Current character"></div>
        <button class="ch-story-btn" data-act="story" title="Story pace and tasks"><i class="fa-solid fa-feather-pointed"></i><span class="ch-story-label">Story</span><i class="fa-solid fa-chevron-down ch-caret"></i></button>
        <button class="ch-status" data-act="connect" title="AI connection"><span class="ch-dot"></span><span class="ch-status-text"></span></button>
        <button class="ch-settings-btn" data-act="menu" title="Settings"><i class="fa-solid fa-gear"></i><span>Settings</span></button>
      </header>
      <div id="ch-story" role="dialog" aria-label="Story settings">
        <div class="ch-story-tabs">
          <button class="ch-tab active" data-tab="pace"><i class="fa-solid fa-feather-pointed"></i> Pace</button>
          <button class="ch-tab" data-tab="tasks"><i class="fa-solid fa-list-check"></i> Tasks <span class="ch-task-count"></span></button>
          <button class="ch-menu-close" data-act="story-close" title="Close"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="ch-tabpane" data-pane="pace">
        <div class="ch-menu-head">Story pace <small>this chat</small></div>
        <div class="ch-pace-list">
          ${Object.entries(PACES).map(([k, p]) => `<button class="ch-pace" data-pace="${k}"><i class="fa-solid ${p.icon}"></i><span><b>${p.label}</b><small>${p.hint}</small></span></button>`).join('')}
        </div>
        <div class="ch-story-mem"></div>
        <button class="ch-push" data-act="push"><i class="fa-solid fa-forward"></i><span><b>Move the story on</b><small>Next reply brings a new event or twist</small></span></button>
        </div>
        <div class="ch-tabpane" data-pane="tasks" hidden>
          <div class="ch-menu-head">Tasks <small>this chat</small></div>
          <label class="ch-task-toggle"><input type="checkbox" class="ch-task-give"> The character can give me tasks</label>
          <div class="ch-task-list"></div>
          <form class="ch-task-add">
            <input type="text" class="text_pole ch-task-text" maxlength="200" placeholder="Add a task…">
            <select class="text_pole ch-task-freq"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select>
            <button class="menu_button ch-save" type="submit" title="Add task"><i class="fa-solid fa-plus"></i></button>
          </form>
          <div class="ch-menu-head ch-sub">Rules <small>always followed</small></div>
          <div class="ch-rule-list"></div>
          <form class="ch-rule-add">
            <input type="text" class="text_pole ch-rule-text" maxlength="200" placeholder="Add a rule…">
            <button class="menu_button ch-save" type="submit" title="Add rule"><i class="fa-solid fa-plus"></i></button>
          </form>
          <p class="ch-task-help">Tick a task when you've done it, or <i class="fa-solid fa-xmark"></i> if you didn't - the character reacts in the next reply. Daily and weekly tasks come back by themselves.</p>
        </div>
      </div>
      <div id="ch-menu" role="menu" aria-label="Settings">
        <div class="ch-menu-head">Settings <button class="ch-menu-close" data-act="menu-close" title="Close"><i class="fa-solid fa-xmark"></i></button></div>
        ${menuHtml}
      </div>`);
    $('body').append(rail, home, manga, portrait, top);
    bindManga();
    $(document).on('click', '#ch-topbar [data-act], #ch-menu [data-act]', onAction);
    $(document).on('click', '#ch-story .ch-pace', function () { setPace($(this).data('pace')); });
    $(document).on('click', '#ch-story [data-act]', onAction);
    $(document).on('click', '#ch-story .ch-tab', function () { showStoryTab($(this).data('tab')); });
    $(document).on('submit', '#ch-story .ch-task-add', function (e) { e.preventDefault(); addTask($(this).find('.ch-task-text').val(), $(this).find('.ch-task-freq').val(), 'you'); $(this).find('.ch-task-text').val(''); $(this).find('.ch-task-freq').val('once'); });
    $(document).on('submit', '#ch-story .ch-rule-add', function (e) { e.preventDefault(); addRule($(this).find('.ch-rule-text').val()); $(this).find('.ch-rule-text').val(''); });
    $(document).on('click', '#ch-story [data-task]', function () { taskAction($(this).data('task'), $(this).data('do')); });
    $(document).on('click', '#ch-story [data-rule]', function () { removeRule(Number($(this).data('rule'))); });
    $(document).on('change', '#ch-story .ch-task-give', function () { const b = board(); if (!b) return; b.give = this.checked; saveBoard(); });
    $(document).on('click', '#ch-menu .ch-menu-item', function () {
        const d = $(this).data('drawer');
        if (d === '@manga') { closeMenu(); showManga(); } else openDrawer(d);
    });
    $(document).on('mousedown touchstart', (e) => {
        if ($('body').hasClass('ch-menu-open') && !$(e.target).closest('#ch-menu, .ch-settings-btn, #ch-rail [data-act=settings]').length) closeMenu();
        if ($('body').hasClass('ch-story-open') && !$(e.target).closest('#ch-story, .ch-story-btn').length) $('body').removeClass('ch-story-open');
    });

    $(document).on('click', '#ch-rail [data-act], #ch-home [data-act], #ch-portrait [data-act]', onAction);
    $(document).on('input', '#ch-topbar .ch-top-search input', function () {
        state.query = this.value.toLowerCase();
        if (!$('body').hasClass('ch-home-open')) showHome(); else renderGrid();
    });
    $(document).on('click', '#ch-rail .ch-side-chat', function () { openCharacter($(this).data('avatar')); });
    home.on('click', '.ch-chip', function () { state.filter = $(this).data('filter'); renderHome(); });
    home.on('click', '.ch-card', function () { openCharacter($(this).data('avatar')); });
    home.on('keydown', '.ch-card', function (e) { if (e.key === 'Enter') openCharacter($(this).data('avatar')); });
    $(document).on('keydown', (e) => { if (e.key === 'Escape' && $('body').hasClass('ch-menu-open')) { closeMenu(); return; } if (e.key === 'Escape' && $('body').hasClass('ch-home-open') && ctx().characterId !== undefined) hideHome(); });
}

function card(ch, size = '') {
    const tags = tagsFor(ch.avatar).slice(0, 3).map(t => `<span class="ch-tag">${esc(t.name)}</span>`).join('');
    const last = ch.date_last_chat ? new Date(ch.date_last_chat).toLocaleDateString() : '';
    return `
      <article class="ch-card ${size}" tabindex="0" data-avatar="${esc(ch.avatar)}" title="Chat with ${esc(ch.name)}">
        <img loading="lazy" src="${esc(avatarUrl(ch.avatar))}" alt="" onerror="this.onerror=null;this.src='${esc(thumbUrl(ch.avatar))}'">
        ${isFav(ch) ? '<i class="ch-fav fa-solid fa-star" title="Favourite"></i>' : ''}
        <div class="ch-card-info">
          <div class="ch-card-name">${esc(ch.name)}</div>
          ${size ? '' : `<div class="ch-card-tagline">${esc(tagline(ch))}</div>`}
          <div class="ch-card-meta">${tags}${last ? `<span class="ch-last"><i class="fa-regular fa-clock"></i> ${esc(last)}</span>` : ''}</div>
        </div>
      </article>`;
}

function filtered() {
    let list = [...ctx().characters];
    if (state.filter === 'fav') list = list.filter(isFav);
    else if (state.filter === 'recent') list = list.filter(c => c.date_last_chat).sort((a, b) => b.date_last_chat - a.date_last_chat);
    else if (String(state.filter).startsWith('tag:')) {
        const id = state.filter.slice(4);
        list = list.filter(c => (ctx().tagMap?.[c.avatar] || []).includes(id));
    }
    if (state.query) {
        list = list.filter(c => `${c.name} ${tagline(c)} ${tagsFor(c.avatar).map(t => t.name).join(' ')}`.toLowerCase().includes(state.query));
    }
    if (state.filter === 'all') list.sort((a, b) => (isFav(b) - isFav(a)) || String(a.name).localeCompare(b.name));
    return list;
}

function renderGrid() {
    const list = filtered();
    $('#ch-home .ch-grid').html(list.map(c => card(c)).join(''));
    $('#ch-home .ch-empty').toggle(list.length === 0);
}

function renderHome() {
    const chips = [['all', 'All'], ['recent', 'Recent'], ['fav', 'Favourites'], ...allTagsInUse().map(t => [`tag:${t.id}`, t.name])];
    $('#ch-home .ch-chips').html(chips.map(([f, n]) =>
        `<button class="ch-chip ${state.filter === f ? 'active' : ''}" data-filter="${esc(f)}">${esc(n)}</button>`).join(''));
    const recent = ctx().characters.filter(c => c.date_last_chat).sort((a, b) => b.date_last_chat - a.date_last_chat).slice(0, 8);
    const showRecent = recent.length > 0 && state.filter === 'all' && !state.query;
    $('#ch-home .ch-recent').html(showRecent ? recent.map(c => card(c, 'ch-mini')).join('') : '').toggle(showRecent);
    $('#ch-home .ch-recent-label').toggle(showRecent);
    renderGrid();
}

function renderPortrait() {
    const c = ctx();
    const ch = c.characterId !== undefined && !c.groupId ? c.characters[c.characterId] : null;
    $('body').toggleClass('ch-has-portrait', Boolean(ch) && settings().portrait);
    if (!ch) return;
    $('#ch-portrait .ch-portrait-img').css('background-image', `url("${avatarUrl(ch.avatar)}")`);
    $('#ch-portrait .ch-portrait-name').text(ch.name);
    $('#ch-portrait .ch-portrait-tag').text(tagline(ch));
    $('#ch-portrait .ch-portrait-tags').html(tagsFor(ch.avatar).slice(0, 6).map(t => `<span class="ch-tag">${esc(t.name)}</span>`).join(''));
}

function renderTop() {
    const c = ctx();
    $('#ch-rail .ch-brand-name').text(settings().siteName || 'Mythweave');
    renderSideRecent();
    let who = '';
    if (c.groupId) who = (c.groups.find(g => String(g.id) === String(c.groupId)) || {}).name || '';
    else if (c.characterId !== undefined) who = c.characters[c.characterId]?.name || '';
    const ch = c.characterId !== undefined && !c.groupId ? c.characters[c.characterId] : null;
    $('#ch-topbar .ch-top-char').html(who && !$('body').hasClass('ch-home-open')
        ? `${ch ? `<img src="${esc(thumbUrl(ch.avatar))}" alt="">` : '<i class="fa-solid fa-users"></i>'}<span>${esc(who)}</span>` : '');
    renderStatus();
}

function renderSideRecent() {
    const c = ctx();
    const cur = c.characterId !== undefined && !c.groupId ? c.characters[c.characterId]?.avatar : null;
    const recent = c.characters.filter(x => x.date_last_chat).sort((a, b) => b.date_last_chat - a.date_last_chat).slice(0, 6);
    $('#ch-rail .ch-side-recent').html(recent.map(x => `
      <button class="ch-side-chat ${x.avatar === cur ? 'active' : ''}" data-avatar="${esc(x.avatar)}" title="${esc(x.name)}">
        <img src="${esc(thumbUrl(x.avatar))}" alt=""><span>${esc(x.name)}</span></button>`).join('') || '<div class="ch-side-none">No chats yet</div>');
}

function renderStatus() {
    const online = ctx().onlineStatus && ctx().onlineStatus !== 'no_connection';
    $('#ch-topbar .ch-status').toggleClass('ok', Boolean(online)).attr('title', online ? `Connected: ${ctx().onlineStatus}` : 'Not connected - click to connect');
    $('#ch-topbar .ch-status-text').text(online ? 'Connected' : 'Not connected');
}

function openMenu() { $('body').addClass('ch-menu-open'); }
function closeMenu() { $('body').removeClass('ch-menu-open'); }

function openDrawer(id) {
    closeMenu();
    hideHome();
    const drawer = $(`#${id}`);
    if (!drawer.find('> .drawer-content, .drawer-content').first().hasClass('openDrawer')) drawer.find('.drawer-toggle').first().trigger('click');
}

/* ---------------- actions ---------------- */

function showHome() { $('body').removeClass('ch-manga-open'); renderHome(); $('body').addClass('ch-home-open'); $('#ch-home').scrollTop(0); setActive('home'); renderTop(); }
function hideHome() { $('body').removeClass('ch-home-open ch-manga-open'); setActive('chat'); renderTop(); }
function setActive(act) { $('#ch-rail .ch-rail-btn').removeClass('active').filter(`[data-act="${act}"]`).addClass('active'); }

async function openCharacter(avatar) {
    const c = ctx();
    const index = c.characters.findIndex(x => x.avatar === avatar);
    if (index < 0) return;
    hideHome();
    if (String(c.characterId) !== String(index) || c.groupId) await c.selectCharacterById(index);
    renderPortrait();
}

function closeDrawers() {
    $('.drawer-content.openDrawer').each(function () { $(this).closest('.drawer').find('.drawer-toggle').trigger('click'); });
}

function openRightPanel(buttonSelector) {
    const panel = $('#right-nav-panel');
    if (!panel.hasClass('openDrawer')) $('#rightNavDrawerIcon').closest('.drawer-toggle').trigger('click');
    setTimeout(() => $(buttonSelector).trigger('click'), 50);
}

async function onAction(e) {
    e.preventDefault();
    const act = $(e.currentTarget).data('act');
    switch (act) {
        case 'story': closeMenu(); renderPace(); renderTasks(); $('body').toggleClass('ch-story-open'); break;
        case 'story-close': $('body').removeClass('ch-story-open'); break;
        case 'push': togglePush(); break;
        case 'home': state.filter = 'all'; closeDrawers(); showHome(); break;
        case 'chat':
            closeDrawers();
            if (ctx().characterId === undefined && !ctx().groupId) { showHome(); toastr.info('Pick a character to start chatting.'); }
            else hideHome();
            break;
        case 'create': hideHome(); openRightPanel('#rm_button_create'); setActive('create'); break;
        case 'characters': hideHome(); openRightPanel('#rm_button_characters'); setActive('characters'); break;
        case 'settings':
        case 'menu': $('body').hasClass('ch-menu-open') ? closeMenu() : (closeDrawers(), openMenu()); break;
        case 'menu-close': closeMenu(); break;
        case 'manga': closeDrawers(); showManga(); break;
        case 'favs': state.filter = 'fav'; closeDrawers(); showHome(); setActive('favs'); break;
        case 'profile': openDrawer('persona-management-button'); setActive('profile'); break;
        case 'collapse': settings().collapsed = !settings().collapsed; ctx().saveSettingsDebounced(); applyEnabled(); break;
        case 'connect': openDrawer('sys-settings-button'); break;
        case 'newchat': await ctx().executeSlashCommandsWithOptions('/newchat'); break;
        case 'edit': openRightPanel('#rm_button_selected_ch'); break;
    }
}

/* ---------------- Story pace ---------------- */

// Chat memory: the Summarize extension keeps a running summary of the conversation (every ~10 messages).
// It was pointed at the old "Extras" service, which isn't running, so nothing was being remembered. Done once.
function enableChatMemory() {
    const s = settings();
    if (s.chatMemoryOn) return;
    const mem = ctx().extensionSettings.memory;
    if (!mem) return;
    if (mem.source !== 'main') { mem.source = 'main'; $('#summary_source').val('main').trigger('change'); }
    if (!mem.promptWords || mem.promptWords < 300) { mem.promptWords = 300; $('#memory_prompt_words').val(300).trigger('input'); }
    s.chatMemoryOn = true;
    ctx().saveSettingsDebounced();
}

function currentPace() {
    const c = ctx();
    const p = c.chatId ? c.chatMetadata?.ch_pace : null;
    return PACES[p] ? p : (PACES[settings().pace] ? settings().pace : 'steady');
}

function applyPacePrompt() {
    const c = ctx();
    const text = c.chatId && settings().enabled
        ? PACES[currentPace()].prompt + (pushNext ? '\n' + PUSH_PROMPT : '')
        : '';
    // in chat, 1 message from the bottom, as a system note
    c.setExtensionPrompt('companion_hub_pace', text, 1, 1, false, 0);
}

function renderPace() {
    const cur = currentPace();
    $('#ch-story .ch-pace').each(function () { $(this).toggleClass('active', $(this).data('pace') === cur); });
    $('#ch-story .ch-push').toggleClass('active', pushNext);
    $('#ch-topbar .ch-story-label').text(PACES[cur].label);
    $('#ch-topbar .ch-story-btn > i:first-child').attr('class', `fa-solid ${PACES[cur].icon}`);
    applyPacePrompt();
}

function setPace(key) {
    if (!PACES[key]) return;
    const c = ctx();
    settings().pace = key;              // default for new chats
    c.saveSettingsDebounced();
    if (c.chatId) { c.chatMetadata.ch_pace = key; c.saveMetadataDebounced(); }
    renderPace();
    toastr.success(PACES[key].hint, `${PACES[key].label} pace`);
}

function togglePush() {
    if (!ctx().chatId) { toastr.info('Open a chat first.'); return; }
    pushNext = !pushNext;
    renderPace();
    if (pushNext) toastr.info('The next reply will move the story on. Send a message (or press the reply arrow) to continue.', 'Story push ready');
}


/* ---------------- Tasks & guidance ---------------- */
// Per chat (chat metadata): tasks the character gives or you add, standing rules, and what changed since the last
// reply. Sent a little above the latest message so the character checks in, praises or reacts. The character can
// hand out new tasks by writing [Task: ... | once/daily/weekly]; those lines become task cards.

const TASK_TAG = /\[\s*task\s*:\s*([^\]|]{2,200}?)\s*(?:\|\s*(once|daily|weekly)\s*)?\]/gi;
const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const weekKey = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d.getTime()); };
const periodKey = (task, t) => (task.freq === 'daily' ? dayKey(t) : task.freq === 'weekly' ? weekKey(t) : 'once');

function board() {
    const c = ctx();
    if (!c.chatId) return null;
    c.chatMetadata.ch_tasks ??= { tasks: [], rules: [], give: true, news: [] };
    const b = c.chatMetadata.ch_tasks;
    b.tasks ??= []; b.rules ??= []; b.news ??= [];
    return b;
}

function saveBoard() { ctx().saveMetadataDebounced(); renderTasks(); }

/** New day / week: repeating tasks that were done come back; ones left open count as missed. */
function rollTasks(b) {
    let changed = false;
    for (const t of b.tasks) {
        if (t.freq === 'once') continue;
        const now = periodKey(t);
        if (!t.period) { t.period = now; changed = true; continue; }
        if (t.period === now) continue;
        if (t.status === 'open') { t.missed = (t.missed || 0) + 1; b.news.push(`"${t.text}" (${t.freq}) was not done last ${t.freq === 'daily' ? 'day' : 'week'}`); }
        t.status = 'open'; t.period = now; changed = true;
    }
    return changed;
}

function addTask(text, freq = 'once', by = 'you') {
    const b = board();
    text = String(text || '').trim();
    if (!b) return toastr.info('Open a chat first.');
    if (!text) return;
    if (b.tasks.some(t => t.status === 'open' && t.text.toLowerCase() === text.toLowerCase())) return;
    const t = { id: Math.random().toString(36).slice(2, 9), text, freq, by, status: 'open', created: Date.now(), done: 0, missed: 0 };
    t.period = periodKey(t);
    b.tasks.push(t);
    if (by === 'you') b.news.push(`{{user}} added a task: "${text}" (${freq})`);
    saveBoard();
}

function taskAction(id, act) {
    const b = board(); if (!b) return;
    const t = b.tasks.find(x => x.id === id); if (!t) return;
    if (act === 'done' && t.status !== 'done') { t.status = 'done'; t.done = (t.done || 0) + 1; t.doneAt = Date.now(); b.news.push(`{{user}} completed: "${t.text}"`); }
    else if (act === 'missed' && t.status === 'open') { t.status = 'missed'; t.missed = (t.missed || 0) + 1; b.news.push(`{{user}} did NOT do: "${t.text}"`); }
    else if (act === 'undo') { t.status = 'open'; }
    else if (act === 'remove') { b.tasks = b.tasks.filter(x => x.id !== id); }
    saveBoard();
}

function addRule(text) {
    const b = board(); text = String(text || '').trim();
    if (!b) return toastr.info('Open a chat first.');
    if (!text || b.rules.includes(text)) return;
    b.rules.push(text); b.news.push(`New rule: "${text}"`); saveBoard();
}
function removeRule(i) { const b = board(); if (!b) return; b.rules.splice(i, 1); saveBoard(); }

function taskPrompt(b) {
    if (!b || !settings().enabled) return '';
    const open = b.tasks.filter(t => t.status === 'open');
    const done = b.tasks.filter(t => t.status === 'done');
    const missed = b.tasks.filter(t => t.status === 'missed');
    if (!b.tasks.length && !b.rules.length && !b.give) return '';
    const fmt = (t) => `- ${t.text} (${t.freq}${t.by === 'char' ? ', given by {{char}}' : ''}${t.done ? `, done ${t.done}x` : ''}${t.missed ? `, missed ${t.missed}x` : ''})`;
    const lines = ['[Tasks & rules for {{user}} in this roleplay.'];
    if (open.length) lines.push('Open tasks:', ...open.map(fmt));
    if (done.length) lines.push('Completed (this period):', ...done.map(fmt));
    if (missed.length) lines.push('Not done:', ...missed.map(fmt));
    if (b.rules.length) lines.push('Standing rules {{user}} must follow:', ...b.rules.map(r => `- ${r}`));
    if (b.news.length) lines.push('Since the last reply:', ...b.news.slice(-6).map(n => `- ${n}`), 'React to this in character (praise, approval, disappointment or a fitting consequence).');
    lines.push('Keep these in mind and check in on them naturally when it fits; do not list them all every time.');
    if (b.give) lines.push(`You may give {{user}} a new task when it fits the story (at most one per reply${open.length >= 5 ? '; there are already many open tasks, so prefer following up on those' : ''}). Put each new task on its own line exactly like: [Task: short description | once] (or daily / weekly).`);
    lines.push(']');
    return lines.join('\n');
}

function applyTaskPrompt() {
    const c = ctx();
    const text = c.chatId ? taskPrompt(board()) : '';
    c.setExtensionPrompt('companion_hub_tasks', text, 1, 2, false, 0);   // in chat, 2 messages up
}

function renderTasks() {
    const c = ctx();
    const b = c.chatId ? board() : null;
    if (b && rollTasks(b)) c.saveMetadataDebounced();
    applyTaskPrompt();
    const open = b ? b.tasks.filter(t => t.status === 'open').length : 0;
    $('#ch-story .ch-task-count, #ch-topbar .ch-task-badge').text(open || '');
    if (!$('#ch-topbar .ch-task-badge').length) $('#ch-topbar .ch-story-btn').append('<span class="ch-task-badge"></span>');
    $('#ch-topbar .ch-task-badge').text(open || '');
    const pane = $('#ch-story [data-pane=tasks]');
    if (!b) { pane.find('.ch-task-list').html('<div class="ch-task-empty">Open a chat to see its tasks.</div>'); pane.find('.ch-rule-list').html(''); return; }
    pane.find('.ch-task-give').prop('checked', b.give !== false);
    const order = { open: 0, missed: 1, done: 2 };
    const tasks = [...b.tasks].sort((x, y) => order[x.status] - order[y.status] || x.created - y.created);
    pane.find('.ch-task-list').html(tasks.length ? tasks.map(t => `
      <div class="ch-task ch-task-${t.status}">
        <button class="ch-task-check" data-task="${t.id}" data-do="${t.status === 'open' ? 'done' : 'undo'}" title="${t.status === 'open' ? 'Mark done' : 'Back to open'}">
          <i class="fa-${t.status === 'done' ? 'solid fa-circle-check' : t.status === 'missed' ? 'solid fa-circle-xmark' : 'regular fa-circle'}"></i></button>
        <span class="ch-task-body"><span class="ch-task-txt">${esc(t.text)}</span>
          <small>${t.freq === 'once' ? 'One-off' : t.freq === 'daily' ? 'Daily' : 'Weekly'}${t.by === 'char' ? ' · from the character' : ''}${t.done ? ` · done ${t.done}x` : ''}${t.missed ? ` · missed ${t.missed}x` : ''}</small></span>
        ${t.status === 'open' ? `<button class="ch-task-x" data-task="${t.id}" data-do="missed" title="I didn't do it"><i class="fa-solid fa-xmark"></i></button>` : ''}
        <button class="ch-task-x" data-task="${t.id}" data-do="remove" title="Remove"><i class="fa-regular fa-trash-can"></i></button>
      </div>`).join('') : '<div class="ch-task-empty">No tasks yet. Add one below, or let the character give you some.</div>');
    pane.find('.ch-rule-list').html(b.rules.map((r, i) => `<div class="ch-rule"><i class="fa-solid fa-scroll"></i><span>${esc(r)}</span><button class="ch-task-x" data-rule="${i}" title="Remove"><i class="fa-regular fa-trash-can"></i></button></div>`).join(''));
}

function showStoryTab(tab) {
    $('#ch-story .ch-tab').each(function () { $(this).toggleClass('active', $(this).data('tab') === tab); });
    $('#ch-story .ch-tabpane').each(function () { this.hidden = $(this).data('pane') !== tab; });
    if (tab === 'tasks') renderTasks();
}

/** After each character reply: turn [Task: ...] lines into task cards, and clear the "since last reply" notes. */
function onReplyForTasks(id) {
    const c = ctx();
    const b = c.chatId ? board() : null;
    if (!b) return;
    const msg = c.chat[Number(id)];
    let changed = b.news.length > 0;
    b.news = [];
    if (msg && !msg.is_user && typeof msg.mes === 'string' && TASK_TAG.test(msg.mes)) {
        TASK_TAG.lastIndex = 0;
        const found = [...msg.mes.matchAll(TASK_TAG)];
        msg.mes = msg.mes.replace(TASK_TAG, (_, text, freq) => `📋 *New task${freq && freq.toLowerCase() !== 'once' ? ` (${freq.toLowerCase()})` : ''}: ${text.trim()}*`);
        if (Array.isArray(msg.swipes) && msg.swipe_id !== undefined) msg.swipes[msg.swipe_id] = msg.mes;
        for (const [, text, freq] of found) {
            const t = text.trim();
            if (b.tasks.some(x => x.status === 'open' && x.text.toLowerCase() === t.toLowerCase())) continue;
            const task = { id: Math.random().toString(36).slice(2, 9), text: t, freq: (freq || 'once').toLowerCase(), by: 'char', status: 'open', created: Date.now(), done: 0, missed: 0 };
            task.period = periodKey(task);
            b.tasks.push(task);
        }
        try { c.updateMessageBlock(Number(id), msg); } catch { /* not rendered yet */ }
        c.saveChat();
        toastr.info(found.map(f => f[1].trim()).join(' · '), found.length > 1 ? 'New tasks' : 'New task');
        changed = true;
    }
    if (changed) saveBoard();
}

/* ---------------- Manga Library ---------------- */

const API = '/api/plugins/manga-library';
const manga = { files: [], timer: null, available: true, jobs: [], loaded: false };

function showManga() {
    $('body').removeClass('ch-home-open').addClass('ch-manga-open');
    setActive('manga'); renderTop();
    const sel = $('#ch-manga .ch-m-target');
    const chat = currentChatTarget();
    const chars = [...ctx().characters].sort((a, b) => String(a.name).localeCompare(b.name));
    sel.html((chat ? `<option value="${esc(chat.value)}">This chat only - ${esc(chat.label)}</option>` : '')
        + `<option value="">All characters (every chat)</option>`
        + chars.map(c => `<option value="${esc(c.avatar)}">${esc(c.name)} only (all their one-to-one chats)</option>`).join(''));
    sel.val(chat ? chat.value : '');
    updateTargetHint();
    refreshJobs();
}

function currentChatTarget() {
    const c = ctx();
    const id = c.getCurrentChatId?.();
    if (!id) return null;
    if (c.groupId) {
        const g = c.groups.find(x => String(x.id) === String(c.groupId));
        return { value: `@chat:${id}`, label: `group "${g?.name || 'group'}" - every member can read it`, chatId: id };
    }
    const ch = c.characters[c.characterId];
    return { value: `@chat:${id}`, label: `your chat with ${ch?.name || 'this character'}`, chatId: id };
}

function updateTargetHint() {
    const v = String($('#ch-manga .ch-m-target').val() || '');
    $('#ch-manga .ch-m-target-hint').text(
        v.startsWith('@chat:') ? 'Only this conversation uses it. Add it to other chats later with one click - no re-reading.'
            : v ? 'Used in this character\'s one-to-one chats (not in group chats - use "This chat" for groups).'
                : 'Every character can use it, in every chat.');
}

function addToCurrentChat(job, quiet = false) {
    const c = ctx();
    if (!c.getCurrentChatId?.()) { toastr.info('Open a chat first, then press "Add to this chat".'); return false; }
    c.chatMetadata.attachments ??= [];
    if (!c.chatMetadata.attachments.some(a => a.url === job.output.url)) {
        c.chatMetadata.attachments.push({ url: job.output.url, size: job.output.size, name: job.output.name, created: Date.now() });
        c.saveMetadataDebounced();
        if (!quiet) toastr.success(`"${job.title}" added to this chat${c.groupId ? ' - every character in the group can use it' : ''}.`);
    } else if (!quiet) toastr.info('Already in this chat.');
    return true;
}

const inCurrentChat = (job) => (ctx().chatMetadata?.attachments || []).some(a => a.url === job.output?.url);

function bindManga() {
    const root = $('#ch-manga');
    const input = root.find('input[type=file]');
    const setFiles = (list) => {
        manga.files = [...list].filter(f => /\.(cbz|zip|pdf|jpe?g|png|webp|gif|bmp|txt|md|markdown)$/i.test(f.name));
        const files = [...manga.files];
        if (pasted) files.push(new File([pasted], 'written.txt', { type: 'text/plain' }));
        const total = files.reduce((n, f) => n + f.size, 0);
        root.find('.ch-drop-files').text(manga.files.length ? `${manga.files.length} file(s), ${(total / 1048576).toFixed(1)} MB` : '');
        if (manga.files.length && !root.find('.ch-m-title').val()) root.find('.ch-m-title').val(manga.files[0].name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' '));
    };
    input.on('change', function () { setFiles(this.files); });
    root.find('.ch-drop').on('dragover', (e) => { e.preventDefault(); $(e.currentTarget).addClass('over'); })
        .on('dragleave drop', (e) => { e.preventDefault(); $(e.currentTarget).removeClass('over'); })
        .on('drop', (e) => setFiles(e.originalEvent.dataTransfer.files))
        .on('keydown', (e) => { if (e.key === 'Enter') input.trigger('click'); });
    root.find('.ch-m-start').on('click', startManga);
    root.find('.ch-m-target').on('change', updateTargetHint);
    root.on('click', '[data-addchat]', function () {
        const job = manga.jobs.find(j => j.id === $(this).data('addchat'));
        if (job && addToCurrentChat(job)) refreshJobs();
    });
    root.on('click', '[data-memory]', function () { openMemoryEditor($(this).data('memory')); });
    root.on('click', '[data-job-act]', async function () {
        const act = $(this).data('job-act'), id = $(this).data('id');
        if (act === 'delete' && !confirm('Remove this from the list? The notes stay in your Data Bank.')) return;
        const job = manga.jobs.find(j => j.id === id);
        if (act === 'remember' && job?.memory?.status === 'done' && !confirm(job.memory.edited
            ? 'Rebuild the story memory from the manga notes? Your edits to it will be replaced.'
            : 'Rebuild the story memory from the manga notes?')) return;
        const res = await fetch(`${API}/${act}/${id}`, { method: 'POST', headers: ctx().getRequestHeaders() });
        if (!res.ok) toastr.error(await res.text(), 'Manga Library');
        refreshJobs();
    });
}

function uploadFile(id, file, onProgress, nameOverride) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${API}/upload/${id}?name=${encodeURIComponent(nameOverride || file.name)}`);
        const headers = ctx().getRequestHeaders();
        for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'content-type') xhr.setRequestHeader(k, v);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded);
        xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(xhr.responseText || `HTTP ${xhr.status}`)));
        xhr.onerror = () => reject(new Error('Upload failed'));
        xhr.send(file);
    });
}

/** Render each PDF page to a page image in the browser (longest side 896px, same as the server's shrink). */
async function pdfPages(file, onPage) {
    if (!('pdfjsLib' in window)) { await import('/lib/pdf.min.mjs'); await import('/lib/pdf.worker.min.mjs'); }
    const pdf = await window.pdfjsLib.getDocument(await file.arrayBuffer()).promise;
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d');
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const scale = 896 / Math.max(base.width, base.height);
        const vp = page.getViewport({ scale });
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
        page.cleanup();
        await onPage(blob, i, pdf.numPages);
    }
    await pdf.destroy();
}

async function startManga() {
    const root = $('#ch-manga');
    const pasted = root.find('.ch-m-text').val().trim();
    if (!manga.files.length && !pasted) return toastr.warning('Choose a manga or story file, or write some text first.');
    if (!manga.files.length && !root.find('.ch-m-title').val().trim()) return toastr.warning('Give it a title first.');
    const btn = root.find('.ch-m-start').prop('disabled', true);
    const status = root.find('.ch-m-upload');
    try {
        const ollamaUrl = ctx().textCompletionSettings?.server_urls?.ollama || 'http://127.0.0.1:11434';
        const res = await fetch(`${API}/create`, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({
            title: root.find('.ch-m-title').val() || manga.files[0]?.name || 'Untitled', model: root.find('.ch-m-model').val(), ollamaUrl,
            target: root.find('.ch-m-target').val() || null,
            targetLabel: root.find('.ch-m-target option:selected').text() }) });
        if (!res.ok) throw new Error(await res.text());
        const { id } = await res.json();
        const files = [...manga.files];
        if (pasted) files.push(new File([pasted], 'written.txt', { type: 'text/plain' }));
        const total = files.reduce((n, f) => n + f.size, 0);
        let sent = 0;
        for (const [fi, f] of files.entries()) {
            if (/\.pdf$/i.test(f.name)) {
                // page images named so the server keeps file order, then page order
                await pdfPages(f, async (blob, n, of) => {
                    status.html(`<div class="ch-bar"><i style="width:${Math.round(n / of * 100)}%"></i></div>Preparing ${esc(f.name)}: page ${n} of ${of}…`);
                    await uploadFile(id, blob, () => {}, `f${String(fi + 1).padStart(3, '0')}-p${String(n).padStart(5, '0')}.jpg`);
                });
            } else {
                await uploadFile(id, f, (loaded) => status.html(`<div class="ch-bar"><i style="width:${Math.round((sent + loaded) / total * 100)}%"></i></div>Uploading ${esc(f.name)}…`),
                    `f${String(fi + 1).padStart(3, '0')}-${f.name}`);
            }
            sent += f.size;
        }
        await fetch(`${API}/start/${id}`, { method: 'POST', headers: ctx().getRequestHeaders() });
        status.text(''); manga.files = []; root.find('.ch-drop-files').text(''); root.find('.ch-m-title').val(''); root.find('.ch-m-text').val(''); root.find('input[type=file]').val('');
        toastr.success('Added. Your PC is reading it now - you can keep chatting.');
        refreshJobs();
    } catch (e) {
        status.text('');
        toastr.error(String(e.message || e), 'Manga upload failed');
    } finally { btn.prop('disabled', false); }
}

function attachFinished(job) {
    if (String(job.target || '').startsWith('@chat:')) {
        if (ctx().getCurrentChatId?.() !== job.target.slice(6)) return false;     // added when that chat is opened
        addToCurrentChat(job, true);
        fetch(`${API}/attached/${job.id}`, { method: 'POST', headers: ctx().getRequestHeaders() });
        toastr.success(`"${job.title}" is ready and added to this chat.`, 'Manga Library');
        return true;
    }
    const ext = ctx().extensionSettings;
    const att = { url: job.output.url, size: job.output.size, name: job.output.name, created: job.finishedAt || Date.now() };
    if (job.target) {
        ext.character_attachments ??= {};
        ext.character_attachments[job.target] ??= [];
        if (!ext.character_attachments[job.target].some(a => a.url === att.url)) ext.character_attachments[job.target].push(att);
    } else {
        ext.attachments ??= [];
        if (!ext.attachments.some(a => a.url === att.url)) ext.attachments.push(att);
    }
    ctx().saveSettingsDebounced();
    fetch(`${API}/attached/${job.id}`, { method: 'POST', headers: ctx().getRequestHeaders() });
    const who = job.target ? (ctx().characters.find(c => c.avatar === job.target)?.name || 'the character') : 'all characters';
    toastr.success(`"${job.title}" is ready and added to the Data Bank for ${who}.`, 'Manga Library');
    return true;
}

function fmtEta(job) {
    if (job.status === 'queued') return job.position > 0 ? `Waiting (#${job.position + 1} in line)` : 'Starting…';
    if (job.status === 'summarising') {
        const sm = job.summary;
        if (!sm) return 'Writing the summary…';
        const part = sm.steps > 1 ? `part ${sm.step} of ${sm.steps}` : '';
        if (sm.phase === 'reading') return `Summary ${part ? part + ' - ' : ''}reading the page notes… (${sm.pct}% overall)`;
        const left = sm.tps ? Math.max(0, Math.round(((sm.max * 0.6 - sm.tokens) + (sm.steps - sm.step) * 900) / sm.tps / 60)) : null;
        return `Writing summary ${part ? part + ' - ' : ''}${sm.pct}%${left !== null ? ` · about ${left || '<1'} min left` : ''}`;
    }
    if (job.status !== 'running') return '';
    if (!job.secPerPage) return 'Reading first page…';
    const m = Math.ceil(job.secPerPage * (job.total - job.done) / 60);
    return m >= 60 ? `about ${Math.floor(m / 60)} h ${m % 60} min left` : `about ${m} min left`;
}

/* ---------------- Story memory ---------------- */
// A short "story memory" per manga (storyline, characters, roles & duties...) written once by the Manga Library.
// It is sent with every message of chats that have the manga attached, near the top of the prompt where it stays
// the same from message to message. The manga's notes file is then left out of the per-message Data Bank search.

const memoryCache = {};   // job id -> {updated, text}

function memoryLine(j) {
    const m = j.memory;
    if (!m) return '<div class="ch-mem ch-mem-none"><i class="fa-solid fa-brain"></i> No story memory yet</div>';
    if (m.status === 'queued') return '<div class="ch-mem"><i class="fa-solid fa-brain"></i> Story memory: waiting to be written…</div>';
    if (m.status === 'writing') {
        const left = m.tps ? Math.max(0, Math.round((1200 - (m.tokens || 0)) / m.tps / 60)) : null;
        return `<div class="ch-mem"><i class="fa-solid fa-brain"></i> Writing story memory ${m.pct || 0}%${left !== null ? ` · about ${left || '<1'} min left` : ''}</div><div class="ch-bar"><i style="width:${m.pct || 0}%"></i></div>`;
    }
    if (m.status === 'done') return `<div class="ch-mem ch-mem-ok"><i class="fa-solid fa-brain"></i> Story memory ready${m.edited ? ' (edited by you)' : ''} - characters keep this in mind</div>`;
    if (m.status === 'error') return `<div class="ch-mem ch-mem-err"><i class="fa-solid fa-triangle-exclamation"></i> Story memory failed: ${esc(m.error || '')}</div>`;
    return '<div class="ch-mem ch-mem-none"><i class="fa-solid fa-brain"></i> Story memory stopped</div>';
}

/** Data Bank files the AI can see in the current chat (including ones switched off). */
function currentAttachmentUrls() {
    const c = ctx();
    if (!c.chatId) return [];
    const ext = c.extensionSettings;
    const list = [...(ext.attachments || []), ...(c.chatMetadata?.attachments || [])];
    const ch = !c.groupId && c.characterId !== undefined ? c.characters[c.characterId] : null;
    if (ch) list.push(...(ext.character_attachments?.[ch.avatar] || []));
    return list.map(a => a.url);
}

async function memoryText(job) {
    const hit = memoryCache[job.id];
    if (hit && hit.updated === job.memory.updated) return hit.text;
    const res = await fetch(`${API}/memory/${job.id}`, { headers: ctx().getRequestHeaders() });
    if (!res.ok) return null;
    const { text } = await res.json();
    memoryCache[job.id] = { updated: job.memory.updated, text };
    return text;
}

let memorySyncing = Promise.resolve();
function syncStoryMemory() {
    memorySyncing = memorySyncing.then(doSyncStoryMemory).catch(e => console.warn('[companion-hub] story memory', e));
    return memorySyncing;
}

async function doSyncStoryMemory() {
    const c = ctx();
    const s = settings();
    const ext = c.extensionSettings;
    const ready = manga.jobs.filter(j => j.status === 'done' && j.output && j.memory?.status === 'done');
    s.memoryMuted ??= [];
    ext.disabled_attachments ??= [];
    let changed = false;
    // Notes files that have a memory are left out of the per-message search (for every chat); undo it if the memory goes away.
    for (const j of ready) {
        if (!s.memoryMuted.includes(j.output.url)) { s.memoryMuted.push(j.output.url); changed = true; }
        if (!ext.disabled_attachments.includes(j.output.url)) { ext.disabled_attachments.push(j.output.url); changed = true; }
    }
    if (manga.loaded) {
        for (const url of [...s.memoryMuted]) {
            if (ready.some(j => j.output.url === url)) continue;
            s.memoryMuted = s.memoryMuted.filter(u => u !== url);
            ext.disabled_attachments = ext.disabled_attachments.filter(u => u !== url);
            changed = true;
        }
    }
    if (changed) c.saveSettingsDebounced();

    const urls = currentAttachmentUrls();
    const mine = ready.filter(j => urls.includes(j.output.url)).sort((a, b) => a.id.localeCompare(b.id));
    const parts = [];
    for (const j of mine) { const t = await memoryText(j); if (t) parts.push(`### ${j.title}\n${t.trim()}`); }
    const text = parts.length && s.enabled
        ? '[Story memory - background knowledge for this roleplay. The characters remember these events and stay true to their personalities, ways of speaking, roles, rules and duties. Bring up earlier events naturally when they fit, in your own words; do not retell or quote this memory. When several stories or task lists are listed, combine them into one shared world: tasks, rules and duties apply to the characters they name (or to the current characters if none are named).]\n\n' + parts.join('\n\n')
        : '';
    // near the top of the prompt (after the main instructions), so it stays the same between messages
    ctx().setExtensionPrompt('companion_hub_story_memory', text, 0, 0, false, 0);
    $('#ch-story .ch-story-mem').html(mine.length
        ? `<i class="fa-solid fa-brain"></i> Remembering: ${mine.map(j => esc(j.title)).join(', ')}`
        : '');
}

async function openMemoryEditor(id) {
    const job = manga.jobs.find(j => j.id === id);
    if (!job) return;
    let text = '';
    try { text = await memoryText(job) || ''; } catch { /* ignore */ }
    $('#ch-memedit').remove();
    const box = $(`
      <div id="ch-memedit" role="dialog" aria-label="Story memory">
        <div class="ch-memedit-card">
          <div class="ch-menu-head">Story memory <button class="ch-menu-close" data-x title="Close"><i class="fa-solid fa-xmark"></i></button></div>
          <p class="ch-memedit-sub">${esc(job.title)} - the characters keep this in mind in every chat it is added to. Fix or add anything you like.</p>
          <textarea class="text_pole" spellcheck="true"></textarea>
          <div class="ch-memedit-foot"><span class="ch-memedit-count"></span>
            <button class="menu_button" data-x>Cancel</button>
            <button class="menu_button ch-save" data-save><i class="fa-solid fa-floppy-disk"></i> Save</button></div>
        </div>
      </div>`);
    const ta = box.find('textarea').val(text);
    const count = () => box.find('.ch-memedit-count').text(`about ${Math.round(ta.val().trim().split(/\s+/).filter(Boolean).length)} words`);
    ta.on('input', count); count();
    box.on('click', '[data-x]', () => box.remove());
    box.on('click', (e) => { if (e.target === box[0]) box.remove(); });
    box.on('click', '[data-save]', async () => {
        const res = await fetch(`${API}/memory/${id}`, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ text: ta.val() }) });
        if (!res.ok) return toastr.error(await res.text(), 'Story memory');
        const { memory } = await res.json();
        delete memoryCache[id];
        job.memory = memory;
        box.remove();
        toastr.success('Saved. Characters will use it from the next message.', 'Story memory');
        refreshJobs();
    });
    $('body').append(box);
    ta.trigger('focus');
}

async function refreshJobs() {
    clearTimeout(manga.timer);
    let jobs = [];
    try {
        const res = await fetch(`${API}/jobs`, { headers: ctx().getRequestHeaders() });
        if (res.status === 404) { manga.available = false; }
        else if (res.ok) { manga.available = true; jobs = await res.json(); manga.loaded = true; }
        else jobs = manga.jobs;
    } catch { /* offline */ }
    manga.jobs = jobs;
    for (const j of jobs) if (j.status === 'done' && !j.attached && j.output && attachFinished(j)) j.attached = true;
    const list = $('#ch-manga .ch-manga-jobs');
    if (!manga.available) list.html('<div class="ch-empty" style="display:block">The Manga Library server part isn\'t switched on yet (server plugins disabled).</div>');
    else if (!jobs.length) list.html('<div class="ch-empty" style="display:block">Nothing yet - add your first manga above.</div>');
    else list.html(jobs.map(j => {
        const pct = j.status === 'summarising' && j.summary ? j.summary.pct : (j.total ? Math.round(j.done / j.total * 100) : 0);
        const who = j.targetLabel || (j.target ? (ctx().characters.find(c => c.avatar === j.target)?.name || 'one character') : 'All characters');
        const pending = j.status === 'done' && !j.attached && String(j.target || '').startsWith('@chat:');
        const label = { uploading: 'Uploading', queued: 'Queued', running: 'Reading', summarising: 'Summarising', done: 'Ready', error: 'Error', cancelled: 'Cancelled' }[j.status] || j.status;
        const busy = ['queued', 'running', 'summarising'].includes(j.status);
        return `<div class="ch-job ch-job-${esc(j.status)}">
          <div class="ch-job-top"><b>${esc(j.title)}</b><span class="ch-badge">${esc(label)}</span></div>
          <div class="ch-job-sub">${esc(who)} · ${j.total ? `${j.done}/${j.total} pages` : ''}${fmtEta(j) ? ` · ${esc(fmtEta(j))}` : ''}${j.error ? ` · ${esc(j.error)}` : ''}</div>
          ${busy || j.status === 'cancelled' ? `<div class="ch-bar"><i style="width:${pct}%"></i></div>` : ''}
          ${j.status === 'done' ? memoryLine(j) : ''}
          <div class="ch-job-acts">
            ${j.status === 'done' ? `<a class="menu_button" href="/${esc(j.output.url)}" target="_blank" rel="noopener"><i class="fa-solid fa-file-lines"></i> View notes</a>` : ''}
            ${j.status === 'done' && ctx().getCurrentChatId?.() ? (inCurrentChat(j)
                ? '<span class="ch-ok"><i class="fa-solid fa-check"></i> In this chat</span>'
                : `<button class="menu_button" data-addchat="${esc(j.id)}"><i class="fa-solid fa-plus"></i> Add to this chat</button>`) : ''}
            ${pending ? '<span class="ch-wait"><i class="fa-regular fa-clock"></i> Added when you open that chat</span>' : ''}
            ${j.status === 'done' && j.attached && !String(j.target || '').startsWith('@chat:') ? '<span class="ch-ok"><i class="fa-solid fa-check"></i> In Data Bank</span>' : ''}
            ${j.status === 'done' && j.memory?.status === 'done' ? `<button class="menu_button" data-memory="${esc(j.id)}"><i class="fa-solid fa-brain"></i> Story memory</button>` : ''}
            ${j.status === 'done' && !['queued', 'writing'].includes(j.memory?.status) ? `<button class="menu_button" data-job-act="remember" data-id="${esc(j.id)}"><i class="fa-solid fa-rotate"></i> ${j.memory?.status === 'done' ? 'Rebuild memory' : 'Build memory'}</button>` : ''}
            ${j.status === 'done' && ['queued', 'writing'].includes(j.memory?.status) ? `<button class="menu_button" data-job-act="cancel" data-id="${esc(j.id)}">Stop memory</button>` : ''}
            ${busy ? `<button class="menu_button" data-job-act="cancel" data-id="${esc(j.id)}">Cancel</button>` : ''}
            ${['cancelled', 'error'].includes(j.status) ? `<button class="menu_button" data-job-act="start" data-id="${esc(j.id)}">Resume</button>` : ''}
            ${!busy ? `<button class="menu_button" data-job-act="delete" data-id="${esc(j.id)}">Remove</button>` : ''}
          </div></div>`;
    }).join(''));
    syncStoryMemory();
    const active = jobs.some(j => ['queued', 'running', 'summarising'].includes(j.status) || ['queued', 'writing'].includes(j.memory?.status));
    manga.timer = setTimeout(refreshJobs, $('body').hasClass('ch-manga-open') ? 4000 : (active ? 20000 : 120000));
}

/* ---------------- settings & lifecycle ---------------- */

function applyEnabled() {
    const s = settings();
    applyPacePrompt(); applyTaskPrompt();
    $('body').toggleClass('ch-enabled', s.enabled).toggleClass('ch-tidy-top', s.enabled && s.tidyTop).toggleClass('ch-collapsed', Boolean(s.collapsed)).toggleClass('ch-unified', s.enabled && s.unified !== false);
    if (!s.enabled) { $('body').removeClass('ch-home-open ch-has-portrait ch-menu-open ch-story-open ch-unified'); return; }
    renderPortrait();
    renderTop();
}

function addSettingsUi() {
    const s = settings();
    const html = $(`
      <div class="companion-hub-settings">
        <div class="inline-drawer">
          <div class="inline-drawer-toggle inline-drawer-header"><b>Companion Hub</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
          <div class="inline-drawer-content">
            <label class="checkbox_label"><input type="checkbox" id="ch_enabled"> Use the Companion Hub layout</label>
            <label class="checkbox_label"><input type="checkbox" id="ch_portrait"> Show character portrait beside the chat (wide screens)</label>
            <label class="checkbox_label"><input type="checkbox" id="ch_home_start"> Open the character gallery when the site loads</label>
            <label class="checkbox_label"><input type="checkbox" id="ch_tidy"> Tidy top bar (labelled Settings menu instead of icons)</label>
            <label class="checkbox_label"><input type="checkbox" id="ch_unified"> Match all panels to the Companion Hub colours</label>
            <label>Site name <input type="text" id="ch_site_name" class="text_pole" maxlength="40"></label>
            <small>Everything in the original interface still works; this only adds a home page, side bar and portrait. Command: <code>/hub</code></small>
          </div>
        </div>
      </div>`);
    $('#extensions_settings2').append(html);
    $('#ch_enabled').prop('checked', s.enabled).on('change', function () { s.enabled = this.checked; ctx().saveSettingsDebounced(); applyEnabled(); });
    $('#ch_portrait').prop('checked', s.portrait).on('change', function () { s.portrait = this.checked; ctx().saveSettingsDebounced(); renderPortrait(); });
    $('#ch_unified').prop('checked', s.unified !== false).on('change', function () { s.unified = this.checked; ctx().saveSettingsDebounced(); applyEnabled(); });
    $('#ch_tidy').prop('checked', s.tidyTop).on('change', function () { s.tidyTop = this.checked; ctx().saveSettingsDebounced(); applyEnabled(); });
    $('#ch_site_name').val(s.siteName).on('input', function () { s.siteName = this.value.trim(); ctx().saveSettingsDebounced(); renderTop(); applyBranding(); });
    $('#ch_home_start').prop('checked', s.openHomeOnStart).on('change', function () { s.openHomeOnStart = this.checked; ctx().saveSettingsDebounced(); });
}

function registerCommand() {
    const { SlashCommandParser, SlashCommand } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'hub', helpString: 'Open the Companion Hub character gallery.',
        callback: () => { if (settings().enabled) showHome(); return ''; },
    }));
}

function applyBranding() {
    // browser-tab icon
    let icon = document.querySelector('link[rel~="icon"]');
    if (!icon) { icon = document.createElement('link'); icon.rel = 'icon'; document.head.appendChild(icon); }
    icon.type = 'image/svg+xml'; icon.href = LOGO;
    document.title = settings().siteName || 'Mythweave';
}

jQuery(async () => {
    const { eventSource, eventTypes } = ctx();
    applyBranding();
    buildShell();
    addSettingsUi();
    registerCommand();
    applyEnabled();

    eventSource.on(eventTypes.CHAT_CHANGED, () => { pushNext = false; renderPace(); syncStoryMemory(); renderTasks(); });
    eventSource.on(eventTypes.MESSAGE_RECEIVED, (id) => { if (pushNext) { pushNext = false; renderPace(); } onReplyForTasks(id); });
    eventSource.on(eventTypes.CHAT_CHANGED, () => { renderPortrait(); if (ctx().chatId) hideHome(); else renderTop(); setTimeout(refreshJobs, 500); });
    if (eventTypes.ONLINE_STATUS_CHANGED) eventSource.on(eventTypes.ONLINE_STATUS_CHANGED, renderStatus);
    setInterval(renderStatus, 3000);
    for (const ev of [eventTypes.CHARACTER_EDITED, eventTypes.CHARACTER_DELETED, eventTypes.CHARACTER_PAGE_LOADED]) {
        if (ev) eventSource.on(ev, () => { if ($('body').hasClass('ch-home-open')) renderHome(); renderPortrait(); renderTop(); });
    }
    eventSource.on(eventTypes.APP_READY, () => {
        applyBranding(); setTimeout(applyBranding, 1500); renderPace(); enableChatMemory();
        applyEnabled();
        if (settings().enabled && settings().openHomeOnStart && !ctx().chatId) showHome();
        setTimeout(refreshJobs, 3000);
    });
});
