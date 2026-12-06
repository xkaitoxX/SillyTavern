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
const DEFAULTS = { enabled: true, portrait: true, openHomeOnStart: true, tidyTop: true, unified: true, siteName: 'Mythweave', mode: null };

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

/* Story modes: one click changes speed vs depth. DeepSeek model names apply only when DeepSeek is the provider. */
const MODES = {
    fast: {
        label: 'Fast', icon: 'fa-bolt', model: 'deepseek-flash', reasoning: false, maxTokens: 450, context: 16384, chatMemory: false,
        hint: 'Quick, shorter replies. Good for casual chat and fast back-and-forth.',
    },
    balanced: {
        label: 'Balanced', icon: 'fa-scale-balanced', model: 'deepseek-flash', reasoning: false, maxTokens: 800, context: 32768, chatMemory: true,
        hint: 'Normal replies with more story memory. Recommended for most roleplay.',
    },
    deep: {
        label: 'Deep', icon: 'fa-wand-magic-sparkles', model: 'deepseek-v4-pro', reasoning: true, maxTokens: 2500, context: 65536, chatMemory: true,
        hint: 'Smarter model that thinks before replying and remembers much more. Slower and about 4x the cost per message.',
    },
};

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
        <p class="ch-manga-intro">Add a manga and your PC reads it page by page in the background, then gives the notes to your characters
          (Data Bank). You can close this page while it works.</p>
        <div class="ch-manga-form">
          <label class="ch-drop" tabindex="0">
            <input type="file" multiple accept=".cbz,.zip,.pdf,application/pdf,image/*" hidden>
            <i class="fa-solid fa-cloud-arrow-up"></i>
            <b>Choose or drop files</b>
            <small>.cbz, .zip or .pdf volumes, or page images (several at once is fine)</small>
            <span class="ch-drop-files"></span>
          </label>
          <div class="ch-manga-fields">
            <label>Title <input type="text" class="text_pole ch-m-title" maxlength="100" placeholder="e.g. My Manga - Volume 1"></label>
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
        <div class="ch-manga-tip"><i class="fa-solid fa-lightbulb"></i> For characters to use the notes, turn on <b>Extensions → Vector Storage</b> and tick its option for files / Data Bank.</div>
        <div class="ch-section-label">Your manga</div>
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
        <button class="ch-story-btn" data-act="story" title="Story pace and reply speed"><i class="fa-solid fa-feather-pointed"></i><span class="ch-story-label">Story</span><i class="fa-solid fa-chevron-down ch-caret"></i></button>
        <button class="ch-status" data-act="connect" title="AI connection"><span class="ch-dot"></span><span class="ch-status-text"></span></button>
        <button class="ch-settings-btn" data-act="menu" title="Settings"><i class="fa-solid fa-gear"></i><span>Settings</span></button>
      </header>
      <div id="ch-story" role="dialog" aria-label="Story settings">
        <div class="ch-menu-head">Story pace <small>this chat</small><button class="ch-menu-close" data-act="story-close" title="Close"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="ch-pace-list">
          ${Object.entries(PACES).map(([k, p]) => `<button class="ch-pace" data-pace="${k}"><i class="fa-solid ${p.icon}"></i><span><b>${p.label}</b><small>${p.hint}</small></span></button>`).join('')}
        </div>
        <button class="ch-push" data-act="push"><i class="fa-solid fa-forward"></i><span><b>Move the story on</b><small>Next reply brings a new event or twist</small></span></button>
        <div class="ch-menu-head ch-sub">Reply speed <small>all chats</small></div>
        <div class="ch-modes" role="group" aria-label="Reply speed">
          ${Object.entries(MODES).map(([k, m]) => `<button class="ch-mode" data-mode="${k}" title="${m.hint}"><i class="fa-solid ${m.icon}"></i><span>${m.label}</span></button>`).join('')}
        </div>
        <p class="ch-mode-hint"></p>
      </div>
      <div id="ch-menu" role="menu" aria-label="Settings">
        <div class="ch-menu-head">Settings <button class="ch-menu-close" data-act="menu-close" title="Close"><i class="fa-solid fa-xmark"></i></button></div>
        ${menuHtml}
      </div>`);
    $('body').append(rail, home, manga, portrait, top);
    bindManga();
    $(document).on('click', '#ch-topbar [data-act], #ch-menu [data-act]', onAction);
    $(document).on('click', '#ch-story .ch-mode', function () { applyMode($(this).data('mode')); });
    $(document).on('click', '#ch-story .ch-pace', function () { setPace($(this).data('pace')); });
    $(document).on('click', '#ch-story [data-act]', onAction);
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
        case 'story': closeMenu(); renderModes(); $('body').toggleClass('ch-story-open'); break;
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

/* ---------------- Story modes ---------------- */

function renderModes() {
    const cur = settings().mode;
    $('#ch-story .ch-mode').each(function () { $(this).toggleClass('active', $(this).data('mode') === cur); });
    $('#ch-story .ch-mode-hint').text(MODES[cur]?.hint || 'Pick how quick and how thorough replies are.');
    renderPace();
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

async function applyMode(key, quiet = false) {
    const m = MODES[key];
    if (!m) return;
    const { oai_settings } = await import('/scripts/openai.js');
    const c = ctx();
    const changes = [];

    // model (DeepSeek only, and only if that model is offered)
    if (oai_settings.chat_completion_source === 'deepseek') {
        const sel = $('#model_deepseek_select');
        if (sel.find(`option[value="${m.model}"]`).length) {
            if (oai_settings.deepseek_model !== m.model) { sel.val(m.model).trigger('change'); changes.push(`model ${m.model}`); }
        } else if (!quiet) toastr.info(`Model ${m.model} isn't in your list right now - kept ${oai_settings.deepseek_model}.`);
    }
    // thinking before replying
    oai_settings.show_thoughts = m.reasoning;
    $('#openai_show_thoughts').prop('checked', m.reasoning);
    // memory window and reply length
    if (!oai_settings.max_context_unlocked) { oai_settings.max_context_unlocked = true; $('#oai_max_context_unlocked').prop('checked', true); }
    $('#openai_max_context').attr('max', Math.max(Number($('#openai_max_context').attr('max')) || 0, m.context));
    oai_settings.openai_max_context = m.context;
    $('#openai_max_context').val(m.context); $('#openai_max_context_counter').val(m.context);
    oai_settings.openai_max_tokens = m.maxTokens;
    $('#openai_max_tokens').val(m.maxTokens);
    // long-term chat memory search (runs on this PC; off in Fast mode for speed)
    const ext = c.extensionSettings;
    if (ext.vectors) { ext.vectors.enabled_chats = m.chatMemory; $('#vectors_enabled_chats').prop('checked', m.chatMemory); }
    // running story summary must use the main AI (the old 'extras' service is not running)
    if (ext.memory && ext.memory.source !== 'main') { ext.memory.source = 'main'; $('#summary_source').val('main').trigger('change'); changes.push('summaries on'); }

    settings().mode = key;
    c.saveSettingsDebounced();
    renderModes();
    if (!quiet) toastr.success(m.hint, `${m.label} mode`);
}

/* ---------------- Manga Library ---------------- */

const API = '/api/plugins/manga-library';
const manga = { files: [], timer: null, available: true, jobs: [] };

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
        manga.files = [...list].filter(f => /\.(cbz|zip|pdf|jpe?g|png|webp|gif|bmp)$/i.test(f.name));
        const total = manga.files.reduce((n, f) => n + f.size, 0);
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
    root.on('click', '[data-job-act]', async function () {
        const act = $(this).data('job-act'), id = $(this).data('id');
        if (act === 'delete' && !confirm('Remove this from the list? The notes stay in your Data Bank.')) return;
        await fetch(`${API}/${act}/${id}`, { method: 'POST', headers: ctx().getRequestHeaders() });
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
    if (!manga.files.length) return toastr.warning('Choose a .cbz/.zip or some page images first.');
    const btn = root.find('.ch-m-start').prop('disabled', true);
    const status = root.find('.ch-m-upload');
    try {
        const ollamaUrl = ctx().textCompletionSettings?.server_urls?.ollama || 'http://127.0.0.1:11434';
        const res = await fetch(`${API}/create`, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({
            title: root.find('.ch-m-title').val() || manga.files[0].name, model: root.find('.ch-m-model').val(), ollamaUrl,
            target: root.find('.ch-m-target').val() || null,
            targetLabel: root.find('.ch-m-target option:selected').text() }) });
        if (!res.ok) throw new Error(await res.text());
        const { id } = await res.json();
        const total = manga.files.reduce((n, f) => n + f.size, 0);
        let sent = 0;
        for (const [fi, f] of manga.files.entries()) {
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
        status.text(''); manga.files = []; root.find('.ch-drop-files').text(''); root.find('.ch-m-title').val(''); root.find('input[type=file]').val('');
        toastr.success('Uploaded. Your PC is reading it now - you can keep chatting.');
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

async function refreshJobs() {
    clearTimeout(manga.timer);
    let jobs = [];
    try {
        const res = await fetch(`${API}/jobs`, { headers: ctx().getRequestHeaders() });
        if (res.status === 404) { manga.available = false; }
        else { manga.available = true; jobs = await res.json(); }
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
          <div class="ch-job-acts">
            ${j.status === 'done' ? `<a class="menu_button" href="/${esc(j.output.url)}" target="_blank" rel="noopener"><i class="fa-solid fa-file-lines"></i> View notes</a>` : ''}
            ${j.status === 'done' && ctx().getCurrentChatId?.() ? (inCurrentChat(j)
                ? '<span class="ch-ok"><i class="fa-solid fa-check"></i> In this chat</span>'
                : `<button class="menu_button" data-addchat="${esc(j.id)}"><i class="fa-solid fa-plus"></i> Add to this chat</button>`) : ''}
            ${pending ? '<span class="ch-wait"><i class="fa-regular fa-clock"></i> Added when you open that chat</span>' : ''}
            ${j.status === 'done' && j.attached && !String(j.target || '').startsWith('@chat:') ? '<span class="ch-ok"><i class="fa-solid fa-check"></i> In Data Bank</span>' : ''}
            ${busy ? `<button class="menu_button" data-job-act="cancel" data-id="${esc(j.id)}">Cancel</button>` : ''}
            ${['cancelled', 'error'].includes(j.status) ? `<button class="menu_button" data-job-act="start" data-id="${esc(j.id)}">Resume</button>` : ''}
            ${!busy ? `<button class="menu_button" data-job-act="delete" data-id="${esc(j.id)}">Remove</button>` : ''}
          </div></div>`;
    }).join(''));
    const active = jobs.some(j => ['queued', 'running', 'summarising'].includes(j.status));
    manga.timer = setTimeout(refreshJobs, $('body').hasClass('ch-manga-open') ? 4000 : (active ? 20000 : 120000));
}

/* ---------------- settings & lifecycle ---------------- */

function applyEnabled() {
    const s = settings();
    applyPacePrompt();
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

    eventSource.on(eventTypes.CHAT_CHANGED, () => { pushNext = false; renderPace(); });
    eventSource.on(eventTypes.MESSAGE_RECEIVED, () => { if (pushNext) { pushNext = false; renderPace(); } });
    eventSource.on(eventTypes.CHAT_CHANGED, () => { renderPortrait(); if (ctx().chatId) hideHome(); else renderTop(); setTimeout(refreshJobs, 500); });
    if (eventTypes.ONLINE_STATUS_CHANGED) eventSource.on(eventTypes.ONLINE_STATUS_CHANGED, renderStatus);
    setInterval(renderStatus, 3000);
    for (const ev of [eventTypes.CHARACTER_EDITED, eventTypes.CHARACTER_DELETED, eventTypes.CHARACTER_PAGE_LOADED]) {
        if (ev) eventSource.on(ev, () => { if ($('body').hasClass('ch-home-open')) renderHome(); renderPortrait(); renderTop(); });
    }
    eventSource.on(eventTypes.APP_READY, () => {
        applyBranding(); setTimeout(applyBranding, 1500); renderModes();
        applyEnabled();
        if (settings().enabled && settings().openHomeOnStart && !ctx().chatId) showHome();
        setTimeout(refreshJobs, 3000);
    });
});
