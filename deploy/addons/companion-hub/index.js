/*
 * Companion Hub - a friendlier front page and layout for SillyTavern.
 *  - Home: gallery of character cards (portrait, name, tagline, tags) with search + filter chips
 *  - Side rail (bottom bar on phones): Home / Chat / Create / Characters / Settings
 *  - Portrait panel beside the chat on wide screens, with New chat / Edit
 * Purely additive: every original SillyTavern control stays where it was. Toggle in Extensions > Companion Hub
 * or with the /hub slash command.
 */
const MODULE = 'companion_hub';
const DEFAULTS = { enabled: true, portrait: true, openHomeOnStart: true, tidyTop: true, siteName: 'Companions' };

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
    return ext[MODULE];
};

const state = { query: '', filter: 'all' };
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
        <div class="ch-side-brand"><button class="ch-brand" data-act="home" title="Home"><i class="fa-solid fa-heart"></i><span class="ch-brand-name"></span></button>
          <button class="ch-collapse" data-act="collapse" title="Collapse sidebar"><i class="fa-solid fa-chevron-left"></i></button></div>
        <button class="ch-rail-btn" data-act="home" title="Home"><i class="fa-solid fa-house"></i><span>Home</span></button>
        <button class="ch-rail-btn" data-act="chat" title="Current chat"><i class="fa-solid fa-comment-dots"></i><span>Chat</span></button>
        <button class="ch-rail-btn" data-act="create" title="Create character"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Create</span></button>
        <button class="ch-rail-btn ch-desk" data-act="favs" title="Favourites"><i class="fa-solid fa-star"></i><span>Favourites</span></button>
        <button class="ch-rail-btn" data-act="characters" title="Character list"><i class="fa-solid fa-address-book"></i><span>List</span></button>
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
          <div class="ch-title">Your Companions</div>
          <button class="ch-new menu_button" data-act="create"><i class="fa-solid fa-plus"></i> New character</button>
        </header>
        <div class="ch-chips"></div>
        <div class="ch-section-label ch-recent-label">Continue chatting</div>
        <div class="ch-recent"></div>
        <div class="ch-section-label">All characters</div>
        <div class="ch-grid"></div>
        <div class="ch-empty">No characters match. <a href="#" data-act="create">Create one</a> or import a card.</div>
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
        <button class="ch-status" data-act="connect" title="AI connection"><span class="ch-dot"></span><span class="ch-status-text"></span></button>
        <button class="ch-settings-btn" data-act="menu" title="Settings"><i class="fa-solid fa-gear"></i><span>Settings</span></button>
      </header>
      <div id="ch-menu" role="menu" aria-label="Settings">
        <div class="ch-menu-head">Settings <button class="ch-menu-close" data-act="menu-close" title="Close"><i class="fa-solid fa-xmark"></i></button></div>
        ${menuHtml}
      </div>`);
    $('body').append(rail, home, portrait, top);
    $(document).on('click', '#ch-topbar [data-act], #ch-menu [data-act]', onAction);
    $(document).on('click', '#ch-menu .ch-menu-item', function () { openDrawer($(this).data('drawer')); });
    $(document).on('mousedown touchstart', (e) => {
        if ($('body').hasClass('ch-menu-open') && !$(e.target).closest('#ch-menu, .ch-settings-btn, #ch-rail [data-act=settings]').length) closeMenu();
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
    $('#ch-rail .ch-brand-name').text(settings().siteName || 'Companions');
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

function showHome() { renderHome(); $('body').addClass('ch-home-open'); $('#ch-home').scrollTop(0); setActive('home'); renderTop(); }
function hideHome() { $('body').removeClass('ch-home-open'); setActive('chat'); renderTop(); }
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
        case 'favs': state.filter = 'fav'; closeDrawers(); showHome(); setActive('favs'); break;
        case 'profile': openDrawer('persona-management-button'); setActive('profile'); break;
        case 'collapse': settings().collapsed = !settings().collapsed; ctx().saveSettingsDebounced(); applyEnabled(); break;
        case 'connect': openDrawer('sys-settings-button'); break;
        case 'newchat': await ctx().executeSlashCommandsWithOptions('/newchat'); break;
        case 'edit': openRightPanel('#rm_button_selected_ch'); break;
    }
}

/* ---------------- settings & lifecycle ---------------- */

function applyEnabled() {
    const s = settings();
    $('body').toggleClass('ch-enabled', s.enabled).toggleClass('ch-tidy-top', s.enabled && s.tidyTop).toggleClass('ch-collapsed', Boolean(s.collapsed));
    if (!s.enabled) { $('body').removeClass('ch-home-open ch-has-portrait ch-menu-open'); return; }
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
            <label>Site name <input type="text" id="ch_site_name" class="text_pole" maxlength="40"></label>
            <small>Everything in the original interface still works; this only adds a home page, side bar and portrait. Command: <code>/hub</code></small>
          </div>
        </div>
      </div>`);
    $('#extensions_settings2').append(html);
    $('#ch_enabled').prop('checked', s.enabled).on('change', function () { s.enabled = this.checked; ctx().saveSettingsDebounced(); applyEnabled(); });
    $('#ch_portrait').prop('checked', s.portrait).on('change', function () { s.portrait = this.checked; ctx().saveSettingsDebounced(); renderPortrait(); });
    $('#ch_tidy').prop('checked', s.tidyTop).on('change', function () { s.tidyTop = this.checked; ctx().saveSettingsDebounced(); applyEnabled(); });
    $('#ch_site_name').val(s.siteName).on('input', function () { s.siteName = this.value.trim(); ctx().saveSettingsDebounced(); renderTop(); });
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

jQuery(async () => {
    const { eventSource, eventTypes } = ctx();
    buildShell();
    addSettingsUi();
    registerCommand();
    applyEnabled();

    eventSource.on(eventTypes.CHAT_CHANGED, () => { renderPortrait(); if (ctx().chatId) hideHome(); else renderTop(); });
    if (eventTypes.ONLINE_STATUS_CHANGED) eventSource.on(eventTypes.ONLINE_STATUS_CHANGED, renderStatus);
    setInterval(renderStatus, 3000);
    for (const ev of [eventTypes.CHARACTER_EDITED, eventTypes.CHARACTER_DELETED, eventTypes.CHARACTER_PAGE_LOADED]) {
        if (ev) eventSource.on(ev, () => { if ($('body').hasClass('ch-home-open')) renderHome(); renderPortrait(); renderTop(); });
    }
    eventSource.on(eventTypes.APP_READY, () => {
        applyEnabled();
        if (settings().enabled && settings().openHomeOnStart && !ctx().chatId) showHome();
    });
});
