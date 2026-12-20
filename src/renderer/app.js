(() => {
  'use strict';

  // ===================== Tunables =====================
  const CHECK_HOLD_MS      = 450;  // a ticked task lingers this long (fill + strike-through) before leaving
  const UNCHECK_HOLD_MS    = 260;  // same, for un-ticking in Completed
  const COLLAPSE_MS        = 320;  // row height collapse when a task leaves a list
  const ENTER_MS           = 340;  // row grow-in when a task is added
  const FLIP_MS            = 260;  // rows sliding out of the way while dragging
  const PANEL_IN_MS        = 420;  // a new list panel appearing
  const PANEL_OUT_MS       = 380;  // a deleted list panel closing up
  const DROP_LEEWAY_PX     = 6;    // a list only opens a gap once the pointer is right over it
  const PANEL_GROW_MS      = 420;  // a list stretching down to make room for a dragged task
  const CLICK_MAX_MS       = 350;  // a press shorter than this (without moving) is a click
  const DRAG_THRESHOLD_PX  = 5;    // movement before a press becomes a drag, so plain clicks still work
  const AUTOSCROLL_EDGE_PX = 64;   // distance from an edge where dragging starts auto-scrolling
  const AUTOSCROLL_MAX_PX  = 18;   // max scroll per frame at the very edge
  const STAGGER_MS         = 22;   // per-row delay for the fade-in on first load
  const STAGGER_MAX_ROWS   = 14;   // rows after this appear together, so long lists don't crawl in
  const NARROW_QUERY       = '(max-width: 760px)'; // below this width, show the compact one-list view
  const PANEL_TEAR_PX      = 150;  // how far you pull a list before it pops off the board
  const TASK_TEAR_PX       = 110;  // same for a task
  const UNDO_LIMIT         = 10;   // how many actions Ctrl+Z remembers
  const ROW_GAP_PX         = 24;   // space between lists stacked in a column in a tall window
  const PANEL_GAP_PX       = 16;   // space between columns (the board's gap)
  const TAB_TEAR_PX        = 70;   // how far a note tab stretches before it pops free
  const BIN_HIT_PX         = 129;  // let go within this distance of the bin's centre to delete
  const BIN_REACH_PX       = 200;  // the lid starts lifting this far outside that
  const BIN_GROW           = .3;   // how much the bin swells when something is over it
  const PANEL_W_DEFAULT    = 360;  // list width (Settings), in px
  const NOTE_SIZES         = { title: 26, subtitle: 20, normal: 15 }; // Notepad text sizes (Settings), in px
  const PANEL_W_MIN        = 240;
  const PANEL_W_MAX        = 640;
  const ZOOM_MIN           = .75;  // Ctrl+scroll zoom range
  const ZOOM_MAX           = 1.5;
  const ZOOM_STEP          = .05;  // per notch of the wheel
  const BIN_BOTTOM_PX      = 26;   // bin's gap from the bottom of the window
  const SHRED_STRIP_MS     = 1000; // one paper strip feeding out and falling through the shredder
  const BIN_SLAM_MS        = 170;  // the lid falling shut once the item is gone
  const SWALLOW_MS         = 380;  // being sucked into the bin (plus a little more for bigger things)
  const RESTORE_GLOW_MS    = 1500; // soft red glow on something Ctrl+Z brought back from the bin
  const PANEL_BODY_GIVE    = .07;  // how much the whole list moves while you pull (0 = stuck, 1 = follows)
  const PANEL_STRETCH      = .35;  // how far the grabbed spot stretches toward the pointer
  const PANEL_SHIFT_MS     = 460;  // other lists gliding out of the way
  const PANEL_SPRING_K     = 170;  // springiness of a released list heading to its slot (higher = snappier)
  const PANEL_SPRING_C     = 15;   // its damping (lower = more overshoot)
  const JIGGLE_MS          = 480;  // squash-and-settle when a list lands
  const PAGE_SWEEP_MS      = 560;
  const TITLE_WIPE_MS      = 520;  // page title fade-wipe  // circular reveal when switching tabs
  const POP_MS             = 460;  // each card's jelly pop
  const WAVE_MS_PER_PX     = .32;  // cards further from the clicked tab pop a little later
  const EASE_OUT    = 'cubic-bezier(.22,1,.36,1)';
  const EASE_IN_OUT = 'cubic-bezier(.65,0,.35,1)';

  const SCHEMA_VERSION = 1;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ms = v => reducedMotion ? 1 : v;
  const wait = t => new Promise(r => setTimeout(r, t));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // ===================== Storage =====================
  // All persistence goes through this adapter. The desktop app saves to a JSON file
  // (see src/main/store.js); opened as a plain file in a browser, it uses localStorage.
  const desktop = window.plannerDesktop || null;
  const storage = desktop ? {
    load() { return desktop.load(); },
    save(data) { desktop.save(data).catch(e => console.warn('[Planner] save failed', e)); },
  } : {
    key: 'planner-data-v1',
    load() {
      try { return JSON.parse(localStorage.getItem(this.key) || 'null'); }
      catch (e) { console.warn('[Planner] load failed', e); return null; }
    },
    save(data) {
      try { localStorage.setItem(this.key, JSON.stringify(data)); }
      catch (e) { console.warn('[Planner] save failed', e); }
    },
  };

  // ===================== Data model =====================
  // Task fields due/reminder/subtasks are reserved for later features.
  function normalizeTask(t) {
    return {
      ...t,
      id: t.id || uid(),
      title: String(t.title || ''),
      done: !!t.done,
      createdAt: t.createdAt || Date.now(),
      completedAt: t.completedAt || null,
      due: t.due ?? null,
      reminder: t.reminder ?? null,
      subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
    };
  }
  function loadState(from) {
    const s = (from === undefined ? storage.load() : from) || {};
    const lists = Array.isArray(s.lists) ? s.lists : [{ id: uid(), name: 'Tasks', tasks: [] }];
    lists.forEach(l => { l.id = l.id || uid(); l.name = String(l.name || 'Untitled list'); l.kind = l.kind === 'reminder' ? 'reminder' : 'task'; l.tasks = (l.tasks || []).map(normalizeTask); });
    if (!lists.some(l => l.kind === 'reminder')) lists.push({ id: uid(), name: 'Reminders', kind: 'reminder', tasks: [] });
    const ui = s.ui || {};
    const notes = (Array.isArray(s.notes) ? s.notes : [{ title: 'Note 1', html: '' }])
      .map(n => ({ ...n, id: n.id || uid(), title: String(n.title || 'Note'), html: String(n.html || '') }));
    return {
      ...s,
      version: s.version || SCHEMA_VERSION,
      theme: s.theme || null,
      lists,
      activeListId: lists.some(l => l.id === s.activeListId) ? s.activeListId : (lists[0] ? lists[0].id : null),
      activeReminderListId: lists.some(l => l.id === s.activeReminderListId) ? s.activeReminderListId : null,
      notes,
      activeNoteId: notes.some(n => n.id === s.activeNoteId) ? s.activeNoteId : (notes[0] ? notes[0].id : null),
      ui: { ...ui, page: ['done', 'notes', 'reminders'].includes(ui.page) ? ui.page : 'tasks', zoom: clamp(+ui.zoom || 1, ZOOM_MIN, ZOOM_MAX),
        panelWidth: clamp(Math.round(+ui.panelWidth || PANEL_W_DEFAULT), PANEL_W_MIN, PANEL_W_MAX),
        noteSizes: Object.fromEntries(Object.entries(NOTE_SIZES).map(([k, d]) => [k, clamp(Math.round(+(ui.noteSizes || {})[k] || d), 8, 72)])) },
    };
  }

  const state = loadState();
  const save = () => { incoming = null; storage.save(state); schedulePrune(); scheduleAutoLists(); };
  let incoming = null; // changes from another computer, waiting for a quiet moment to show
  let autoTimer = 0;
  function scheduleAutoLists() { clearTimeout(autoTimer); autoTimer = setTimeout(() => autoLists(), 700); }
  function schedulePrune() { setTimeout(() => pics.prune(), 0); }
  const listById = id => state.lists.find(l => l.id === id);
  function taskLoc(id) {
    for (const list of state.lists) {
      const task = list.tasks.find(t => t.id === id);
      if (task) return { list, task };
    }
    return null;
  }

  // ===================== DOM =====================
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const shell = $('shell'), board = $('board'), doneWrap = $('doneWrap'), chips = $('chips');
  const navItems = [...document.querySelectorAll('.nav-item[data-page]')], navPill = $('navPill');
  const tabs = [...document.querySelectorAll('.tab')], tabIndicator = $('tabIndicator');
  const ICON_PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';

  const fmtDone = ts => 'Completed ' + new Date(ts).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  $('today').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  function taskEl(task) {
    const li = document.createElement('li');
    li.className = 'task' + (task.done ? ' is-done' : '');
    li.dataset.id = task.id;
    li.innerHTML =
      `<button class="check" type="button" aria-label="${task.done ? 'Mark as not completed' : 'Mark as completed'}">` +
        `<svg viewBox="0 0 24 24"><path d="M5.5 12.5l4 4 9-9.5"/></svg></button>` +
      `<div class="body"><span class="title"></span>${task.done ? '<span class="meta"></span>' : ''}</div>` +
      '';
    li.querySelector('.title').textContent = task.title;
    if (task.done) li.querySelector('.meta').textContent = fmtDone(task.completedAt);
    if (task.image) { li.classList.add('has-pic'); li.append(pics.el(task.image), pics.closeBtn()); }
    if (task.rem) { li.classList.add('reminder'); paintRem(li, task); }
    return li;
  }

  function panelEl(list) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.dataset.list = list.id;
    p.innerHTML =
      `<header class="panel-head"><h2 class="panel-name"></h2>` +
        (list.kind === 'reminder' ? `<button class="sort-btn" type="button" aria-label="Sort by time left" title="Sort by time left">${ICON_SORT}</button>` : '') + `</header>` +
      `<div class="panel-body"><ul class="list"></ul></div>` +
      `<form class="composer" autocomplete="off"><input type="text" maxlength="300" aria-label="${list.kind === 'reminder' ? 'New reminder' : 'New task'}"></form>`;
    p.querySelector('.panel-name').textContent = list.name;
    if (list.kind === 'reminder') { const w = document.createElement('div'); w.className = 'rem-wrap'; w.appendChild(remControls()); p.querySelector('.composer').appendChild(w); }
    fillPanel(p, list);
    return p;
  }
  const panelFor = id => board.querySelector(`.panel[data-list="${CSS.escape(id)}"]`);
  const ulFor = id => { const p = panelFor(id); return p && p.querySelector('.list'); };
  function fillPanel(panel, list) {
    panel.querySelector('.list').replaceChildren(...list.tasks.filter(t => !t.done).map(taskEl));
  }

  function addTile() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'add-panel';
    b.id = 'addPanel';
    b.setAttribute('aria-label', 'Add list');
    b.innerHTML = ICON_PLUS;
    return b;
  }

  // ===================== Rendering =====================
  function renderBoard(stagger) {
    const panels = boardLists().map(panelEl);
    board.replaceChildren(...panels, addTile());
    markCurrentPanel();
    renderChips();
    updateMeta();
    if (!stagger || reducedMotion) return;
    panels.forEach((p, i) => {
      p.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, delay: i * 50, easing: EASE_OUT, fill: 'backwards' });
      [...p.querySelectorAll('.task')].forEach((li, j) => li.animate(
        [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        { duration: 380, delay: i * 50 + Math.min(j, STAGGER_MAX_ROWS) * STAGGER_MS, easing: EASE_OUT, fill: 'backwards' }));
    });
  }

  function renderChips() {
    const items = boardLists().map(l => {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'chip' + (l.id === state.activeListId ? ' active' : '');
      c.dataset.list = l.id;
      c.textContent = l.name;
      return c;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'chip add';
    add.setAttribute('aria-label', 'New list');
    add.innerHTML = ICON_PLUS;
    chips.replaceChildren(...items, add);
  }

  function renderDone(animate = true) {
    const groups = state.lists
      .map(l => ({ list: l, done: l.tasks.filter(t => t.done).sort((a, b) => b.completedAt - a.completedAt) }))
      .filter(g => g.done.length)
      .map(({ list, done }) => {
        const g = document.createElement('section');
        g.className = 'done-group';
        g.dataset.list = list.id;
        g.innerHTML = '<h3 class="name"></h3><ul class="list"></ul>';
        g.querySelector('.name').textContent = list.name;
        g.querySelector('.list').append(...done.map(taskEl));
        return g;
      });
    doneWrap.replaceChildren(...groups);
    updateMeta();
    if (animate) groups.forEach((g, i) => g.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: ms(380), delay: ms(i * 40), easing: EASE_OUT, fill: 'backwards' }));
  }

  function updateMeta() {
    $('doneEmpty').classList.toggle('show', doneWrap.children.length === 0);
    board.querySelectorAll('.panel').forEach(p => p.classList.toggle('is-empty', p.querySelector('.list').children.length === 0));
  }

  // ===================== Animation helpers =====================
  function animateIn(li) {
    const cs = getComputedStyle(li);
    const full = { height: li.offsetHeight + 'px', paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginBottom: cs.marginBottom, opacity: 1, transform: 'none' };
    li.style.overflow = 'hidden';
    li.animate([{ height: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px', opacity: 0, transform: 'translateY(10px) scale(.97)' }, full],
      { duration: ms(ENTER_MS), easing: EASE_OUT }).finished.then(() => { li.style.overflow = ''; }, () => {});
  }
  function collapse(el, { slide = false, hidden = false } = {}) {
    const cs = getComputedStyle(el);
    el.style.overflow = 'hidden';
    return el.animate([
      { height: el.offsetHeight + 'px', paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginBottom: cs.marginBottom, opacity: hidden ? 0 : 1, transform: 'none' },
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px', opacity: 0, transform: slide ? 'translateX(-18px)' : 'scale(.97)' },
    ], { duration: ms(COLLAPSE_MS), easing: EASE_IN_OUT, fill: 'forwards' }).finished.catch(() => {});
  }
  // FLIP: note where elements are, change the layout, then glide each one from old to new spot.
  function flip(elements, mutate, duration = FLIP_MS, easing = EASE_OUT) {
    const first = new Map(elements.map(el => [el, el.getBoundingClientRect()]));
    const moved = [];
    elements.forEach(el => el.getAnimations().forEach(a => { if (a.id === 'flip') a.cancel(); }));
    mutate();
    elements.forEach(el => {
      if (!el.isConnected) return;
      const f = first.get(el), l = el.getBoundingClientRect();
      const dx = f.left - l.left, dy = f.top - l.top;
      if (!dx && !dy) return;
      moved.push(el);
      const a = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: ms(duration), easing });
      a.id = 'flip';
    });
    return moved;
  }

  // ===================== Task actions =====================
  function addTask(listId, title, image, rem) {
    const list = listById(listId);
    if (!list) return;
    const task = normalizeTask({ title });
    if (image) task.image = image;
    if (list.kind === 'reminder') task.rem = rem || blankRem();
    delete list.auto;
    list.tasks.push(task);
    save();
    const panel = panelFor(listId);
    const li = taskEl(task);
    panel.querySelector('.list').appendChild(li);
    const body = panel.querySelector('.panel-body');
    const bottom = body.scrollHeight - body.clientHeight;
    animateIn(li);
    body.scrollTo({ top: bottom, behavior: reducedMotion ? 'auto' : 'smooth' });
    updateMeta();
  }

  async function toggleTask(li) {
    if (li.classList.contains('leaving')) return;
    const loc = taskLoc(li.dataset.id);
    if (!loc) return;
    const { list, task } = loc;
    const completing = !task.done;
    if (completing && task.rem && task.rem.repeat && (task.rem.date || task.rem.time)) {
      rollRepeat(task);
      save();
      li.classList.add('checking');
      setTimeout(() => { li.classList.remove('checking'); paintRem(li, task); jiggle(li, 'y', .5); checkAlerts(); }, ms(650));
      return;
    }
    li.classList.add('leaving', completing ? 'checking' : 'unchecking');

    // Commit data first so closing the window mid-animation can't lose the change.
    task.done = completing;
    task.completedAt = completing ? Date.now() : null;
    if (!completing) list.tasks = list.tasks.filter(t => t !== task).concat(task); // restored tasks go to the end of their list
    save();
    updateMeta();

    await wait(ms(completing ? CHECK_HOLD_MS : UNCHECK_HOLD_MS));
    const group = li.closest('.done-group');
    if (group && group.querySelectorAll('.task:not(.leaving)').length === 0) await collapse(group);
    else await collapse(li);
    (group && !group.querySelector('.task:not(.leaving)') ? group : li).remove();
    if (!completing) {
      const ul = ulFor(list.id);
      if (ul) ul.append(taskEl(task));
    }
    updateMeta();
  }

  async function deleteTask(li) {
    if (li.classList.contains('leaving')) return;
    const loc = taskLoc(li.dataset.id);
    if (!loc) return;
    const { list, task } = loc;
    const index = list.tasks.indexOf(task);
    li.classList.add('leaving');
    list.tasks.splice(index, 1);
    save();
    updateMeta();
    const group = li.closest('.done-group');
    const lastInGroup = group && !group.querySelector('.task:not(.leaving)');
    await collapse(lastInGroup ? group : li, { slide: !lastInGroup });
    (lastInGroup ? group : li).remove();
    updateMeta();
  }

  // Inline editing for task titles and list names.
  function editText(el, { onCommit, onDone, onEmpty, at, keepIn }) {
    const original = el.textContent;
    el.classList.add('editing');
    try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
    el.focus();
    // Clicked on the words: cursor goes where you clicked. Otherwise select it all.
    let range = at && document.caretRangeFromPoint && document.caretRangeFromPoint(at.x, at.y);
    if (!range || !el.contains(range.startContainer)) { range = document.createRange(); range.selectNodeContents(el); if (at) range.collapse(false); }
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const onKey = e => {
      if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      else if (e.key === 'Escape') { el.textContent = original; el.blur(); }
    };
    el.addEventListener('keydown', onKey);
    // keepIn: editing carries on while focus moves to other controls inside it (a reminder's options).
    const onBlur = e => {
      if (keepIn && e.relatedTarget && keepIn.contains(e.relatedTarget)) {
        const out = ev => {
          if (ev.relatedTarget && keepIn.contains(ev.relatedTarget) && ev.relatedTarget !== el) return;
          keepIn.removeEventListener('focusout', out);
          if (ev.relatedTarget === el) el.addEventListener('blur', onBlur, { once: true });
          else finish();
        };
        keepIn.addEventListener('focusout', out);
        return;
      }
      finish();
    };
    el.addEventListener('blur', onBlur, { once: true });
    const finish = () => {
      el.removeEventListener('keydown', onKey);
      el.contentEditable = 'false';
      el.classList.remove('editing');
      el.scrollLeft = 0;
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      if (!text && onEmpty) { el.textContent = ''; if (original) onCommit(''); onEmpty(); }
      else if (!text) el.textContent = original;
      else { el.textContent = text; if (text !== original) onCommit(text); }
      if (onDone) onDone();
    };
  }

  function startTaskEdit(li, at) {
    if (li.classList.contains('leaving') || li.classList.contains('editing')) return;
    li.classList.add('editing');
    const title = li.querySelector('.title'), original = title.textContent;
    // A reminder opens its options (date, time, repeat, alert) underneath while it's edited.
    const remTask = (taskLoc(li.dataset.id) || {}).task;
    let opts = null;
    if (remTask && remTask.rem) {
      opts = remControls(remTask.rem);
      const from = li.offsetHeight;
      li.appendChild(opts);
      li.style.overflow = 'hidden';
      li.animate([{ height: from + 'px' }, { height: li.offsetHeight + 'px' }], { duration: ms(320), easing: EASE_OUT })
        .finished.then(() => { li.style.overflow = ''; }, () => {});
      opts.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(260), delay: ms(60), easing: EASE_OUT, fill: 'backwards' });
    }
    const closeOpts = () => {
      if (!opts) return;
      const loc = taskLoc(li.dataset.id);
      if (loc && loc.task.rem) { setRem(loc.task, opts.readRem()); save(); }
      const from = li.offsetHeight, o = opts;
      o.remove();
      if (loc) paintRem(li, loc.task);
      const to = li.offsetHeight;
      li.style.overflow = 'hidden';
      li.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: ms(300), easing: EASE_OUT })
        .finished.then(() => { li.style.overflow = ''; }, () => {});
      opts = null;
      checkAlerts();
    };
    // Delete with the cursor at the end of the words removes the picture, as if it were next on the line.
    const onDel = e => {
      // Backspace on an empty task with no picture removes the task (Ctrl+Z brings it back).
      if (e.key === 'Backspace' && !title.textContent.trim() && !li.classList.contains('has-pic')) {
        e.preventDefault();
        title.blur();
        return;
      }
      if (e.key !== 'Delete' || !li.classList.contains('has-pic')) return;
      const sel = getSelection();
      if (!sel.isCollapsed || !sel.rangeCount) return;
      const r = document.createRange(); r.selectNodeContents(title); r.setStart(sel.anchorNode, sel.anchorOffset);
      if (r.toString().length) return;
      e.preventDefault();
      pics.remove(li);
    };
    title.addEventListener('keydown', onDel);
    title.addEventListener('blur', () => title.removeEventListener('keydown', onDel), { once: true });
    editText(title, {
      at,
      onCommit(text) { const loc = taskLoc(li.dataset.id); if (loc) { loc.task.title = text; save(); } },
      keepIn: opts ? li : null,
      onDone() { li.classList.remove('editing'); closeOpts(); },
      // Left with no words and no picture: the task goes (Ctrl+Z brings it back, words and all).
      onEmpty() {
        const loc = taskLoc(li.dataset.id);
        if (!loc || loc.task.image) return;
        pushUndo({ kind: 'delete', listId: loc.list.id, index: loc.list.tasks.indexOf(loc.task), task: { ...loc.task, title: original } });
        deleteTask(li);
      },
    });
  }

  // ===================== List actions =====================
  function addList() {
    if (!BOARD_PAGES.includes(shell.dataset.page)) setPage('tasks');
    const list = { id: uid(), name: 'New list', kind: boardKind, tasks: [] };
    state.lists.push(list);
    state.activeListId = list.id;
    save();
    const panel = panelEl(list);
    const tile = $('addPanel');
    flip([tile], () => board.insertBefore(panel, tile));
    panel.animate([{ opacity: 0, transform: 'translateY(14px) scale(.96)' }, { opacity: 1, transform: 'none' }],
      { duration: ms(PANEL_IN_MS), easing: EASE_OUT });
    markCurrentPanel();
    renderChips();
    updateMeta();
    if (!shell.classList.contains('narrow')) board.scrollTo({ left: board.scrollWidth, behavior: reducedMotion ? 'auto' : 'smooth' });
    // Start naming it straight away. In the compact view the name lives in the chip row, so rename there.
    if (shell.classList.contains('narrow')) renameListInChip(list.id);
    else requestAnimationFrame(() => renameList(list.id));
  }

  function renameList(id) {
    const panel = panelFor(id);
    if (!panel) return;
    editText(panel.querySelector('.panel-name'), { onCommit: text => commitListName(id, text) });
  }
  function renameListInChip(id) {
    const chip = chips.querySelector(`.chip[data-list="${CSS.escape(id)}"]`);
    if (!chip) return;
    chip.scrollIntoView({ inline: 'nearest', behavior: 'smooth' });
    editText(chip, { onCommit: text => commitListName(id, text) });
  }
  function commitListName(id, text) {
    const list = listById(id);
    if (!list) return;
    list.name = text;
    delete list.auto;
    save();
    const p = panelFor(id);
    if (p) p.querySelector('.panel-name').textContent = text;
    const c = chips.querySelector(`.chip[data-list="${CSS.escape(id)}"]`);
    if (c) c.textContent = text;
  }

  async function deleteList(id) {
    const index = state.lists.findIndex(l => l.id === id);
    if (index < 0) return;
    const [list] = state.lists.splice(index, 1);
    pushUndo({ kind: 'deleteList', index, list, wasActive: state.activeListId === id });
    if (state.activeListId === id) {
      const next = state.lists[Math.min(index, state.lists.length - 1)];
      state.activeListId = next ? next.id : null;
    }
    save();

    const panel = panelFor(id);
    renderChips();
    if (panel && !shell.classList.contains('narrow')) {
      const w = panel.offsetWidth;
      const gap = parseFloat(getComputedStyle(board).columnGap) || 0;
      panel.style.overflow = 'hidden';
      const o = panel.classList.contains('panel-placeholder') ? 0 : 1; // a dragged-away list stays invisible
      await panel.animate([
        { opacity: o, transform: 'none', width: w + 'px', marginRight: '0px' },
        { opacity: 0, transform: 'scale(.94)', width: w + 'px', marginRight: '0px', offset: .45 },
        { opacity: 0, transform: 'scale(.94)', width: '0px', marginRight: -gap + 'px' },
      ], { duration: ms(PANEL_OUT_MS), easing: EASE_IN_OUT, fill: 'forwards' }).finished.catch(() => {});
    }
    if (panel) panel.remove();
    markCurrentPanel(true);
    updateMeta();
  }

  // "Converted tasks" / "Converted reminders" lists made automatically fold away once
  // they're empty (unless renamed or used). They come back if something returns to them.
  function autoLists() {
    if (pdrag || settling || landing || swallowing) { scheduleAutoLists(); return; }
    let rerender = false;
    for (const list of state.lists) {
      const open = list.tasks.some(t => !t.done);
      if (list.hidden && open) { delete list.hidden; rerender = rerender || list.kind === boardKind; }
      else if (list.auto && !list.hidden && !open) {
        list.hidden = true;
        if (state.activeListId === list.id) { const n = boardLists()[0]; state.activeListId = n ? n.id : null; }
        const panel = list.kind === boardKind && panelFor(list.id);
        if (panel) animatePanelOut(panel).then(() => { panel.remove(); renderChips(); markCurrentPanel(true); updateMeta(); });
      }
    }
    storage.save(state);
    if (rerender) renderBoard(false);
  }
  async function animatePanelOut(panel) {
    if (shell.classList.contains('narrow')) return;
    const w = panel.offsetWidth;
    const gap = parseFloat(getComputedStyle(board).columnGap) || 0;
    panel.style.overflow = 'hidden';
    await panel.animate([
      { opacity: 1, transform: 'none', width: w + 'px', marginRight: '0px' },
      { opacity: 0, transform: 'scale(.94)', width: w + 'px', marginRight: '0px', offset: .45 },
      { opacity: 0, transform: 'scale(.94)', width: '0px', marginRight: -gap + 'px' },
    ], { duration: ms(PANEL_OUT_MS), easing: EASE_IN_OUT, fill: 'forwards' }).finished.catch(() => {});
  }

  // ===================== Compact view: current list =====================
  function markCurrentPanel(animate) {
    let prevIndex = -1;
    board.querySelectorAll('.panel').forEach((p, i) => {
      if (p.classList.contains('current')) prevIndex = i;
      p.classList.toggle('current', p.dataset.list === state.activeListId);
    });
    if (!animate || !shell.classList.contains('narrow')) return;
    const cur = panelFor(state.activeListId);
    if (!cur) return;
    const newIndex = [...board.querySelectorAll('.panel')].indexOf(cur);
    const dir = newIndex >= prevIndex ? 1 : -1;
    cur.animate([{ opacity: 0, transform: `translateX(${24 * dir}px)` }, { opacity: 1, transform: 'none' }], { duration: ms(380), easing: EASE_OUT });
  }
  function setActiveList(id) {
    if (state.activeListId === id) return;
    state.activeListId = id;
    save();
    chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c.dataset.list === id));
    const chip = chips.querySelector('.chip.active');
    if (chip) chip.scrollIntoView({ inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
    markCurrentPanel(true);
  }

  // ===================== Pages and navigation =====================
  const PAGE_TITLES = { tasks: 'Tasks', notes: 'Notes', reminders: 'Reminders', done: 'Completed', settings: 'Settings' };
  // Tasks and Reminders share one board: it moves to whichever of the two is open and
  // shows that page's lists.
  const BOARD_PAGES = ['tasks', 'reminders'];
  let boardKind = state.ui.page === 'reminders' ? 'reminder' : 'task';
  function boardLists() { return state.lists.filter(l => l.kind === boardKind && !l.hidden); }
  // Put the shown lists in this order, leaving the other page's lists where they are.
  function reorderLists(order) {
    const slots = [], shown = [];
    state.lists.forEach((l, i) => { if (order.includes(l.id)) { slots.push(i); shown.push(l); } });
    shown.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    slots.forEach((i, k) => { state.lists[i] = shown[k]; });
  }
  function showBoardFor(page, prevPage) {
    const kind = page === 'reminders' ? 'reminder' : 'task';
    const host = document.querySelector(`.page[data-page="${page}"]`);
    if (kind === boardKind && board.parentNode === host) return;
    // Leave a still copy behind so the old page doesn't empty out while the new one sweeps in.
    if (prevPage && BOARD_PAGES.includes(prevPage) && board.parentNode) {
      const copy = board.cloneNode(true);
      copy.removeAttribute('id');
      copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      copy.classList.add('board-shadow');
      board.parentNode.appendChild(copy);
      setTimeout(() => copy.remove(), PAGE_SWEEP_MS + 80);
    }
    // Each page remembers its own current list (compact view).
    if (boardKind === 'task') state.ui.activeTaskListId = state.activeListId; else state.activeReminderListId = state.activeListId;
    boardKind = kind;
    const want = kind === 'task' ? state.ui.activeTaskListId : state.activeReminderListId;
    const lists = boardLists();
    state.activeListId = lists.some(l => l.id === want) ? want : (lists[0] ? lists[0].id : null);
    host.appendChild(board);
    renderBoard(false);
    readBoardPos();
  }
  function setPage(name, { instant = false, from = null } = {}) {
    const prev = shell.dataset.page;
    if (!instant && prev === name) return;
    if (instant) shell.classList.add('no-transition');
    if (BOARD_PAGES.includes(name)) showBoardFor(name, prev);
    shell.dataset.page = name;
    state.ui.page = name;
    navItems.forEach(b => b.classList.toggle('active', b.dataset.page === name));
    tabs.forEach(b => { const on = b.dataset.page === name; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    setTitle(PAGE_TITLES[name], !instant);
    if (name === 'done') renderDone(false);
    moveIndicators(instant);
    updateMeta();
    if (instant) { void shell.offsetWidth; shell.classList.remove('no-transition'); }
    else revealPage(document.querySelector(`.page[data-page="${prev}"]`), document.querySelector(`.page[data-page="${name}"]`), from);
  }

  // Page title: the new name fades in with a soft left-to-right wipe as the old one wipes away.
  function setTitle(text, animate) {
    const h1 = $('pageTitle');
    const old = h1.querySelector('.t:not(.wipe-out)');
    if (old && old.textContent === text) return;
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = text;
    h1.querySelectorAll('.wipe-out').forEach(el => el.remove());
    if (!animate || !old || reducedMotion) { h1.replaceChildren(t); return; }
    old.classList.add('wipe-out');
    t.classList.add('wipe-in');
    h1.appendChild(t);
    const opts = { duration: TITLE_WIPE_MS, easing: EASE_OUT, fill: 'forwards' };
    const frames = { maskPosition: ['100% 0', '0% 0'], WebkitMaskPosition: ['100% 0', '0% 0'] };
    old.animate(frames, opts).finished.then(() => old.remove(), () => {});
    t.animate(frames, opts).finished.then(() => t.classList.remove('wipe-in'), () => {});
  }

  // Page switch: the new page sweeps open in a circle from the tab that was clicked,
  // and its cards pop in with a small jelly bounce as the wave reaches them.
  let revealing = null;
  function revealPage(oldPage, page, from) {
    if (revealing) revealing.finish();
    if (reducedMotion) return;
    const r = (from || $('pageTitle')).getBoundingClientRect();
    const ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    const pr = page.getBoundingClientRect();
    const x = ox - pr.left, y = oy - pr.top;
    const radius = Math.hypot(Math.max(Math.abs(x), Math.abs(pr.width - x)), Math.max(Math.abs(y), Math.abs(pr.height - y)));
    if (oldPage) oldPage.classList.add('leaving');
    revealing = page.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: PAGE_SWEEP_MS, easing: EASE_OUT });
    revealing.finished.catch(() => {}).then(() => { if (oldPage) oldPage.classList.remove('leaving'); revealing = null; });
    const cards = [...page.querySelectorAll('.panel, .add-panel, .done-group, .setting, .empty.show, .note-sheet, .note-tabs')].filter(el => el.offsetParent);
    cards.forEach(el => {
      const c = el.getBoundingClientRect();
      const d = Math.hypot(c.left + c.width / 2 - ox, c.top + Math.min(c.height, 120) / 2 - oy);
      el.animate([
        { transform: 'scale(.86)', opacity: 0 },
        { transform: 'scale(1.035, 1.025)', opacity: 1, offset: .5 },
        { transform: 'scale(.99, .995)', offset: .75 },
        { transform: 'none', opacity: 1 },
      ], { duration: POP_MS, delay: Math.min(d * WAVE_MS_PER_PX, 320), easing: 'cubic-bezier(.33,.9,.45,1)', fill: 'backwards' });
    });
  }
  function moveIndicators(instant) {
    liquid.moveTo(navItems.find(b => b.classList.contains('active')), instant);
    const t = tabs.find(b => b.classList.contains('active'));
    if (t && t.offsetWidth) {
      const inset = 12;
      if (instant) tabIndicator.classList.add('no-transition');
      tabIndicator.style.width = (t.offsetWidth - inset * 2) + 'px';
      tabIndicator.style.transform = `translateX(${t.offsetLeft + inset}px)`;
      if (instant) { void tabIndicator.offsetWidth; tabIndicator.classList.remove('no-transition'); }
    }
  }

  // Compact view: below NARROW_QUERY width. The toggle resizes the desktop window;
  // in a browser (preview) it switches the layout without resizing.
  const narrowMq = matchMedia(NARROW_QUERY);
  let forceCompact = false;
  let winAnim = null; // the desktop window is gliding between compact and full
  function applyWidth() {
    if (winAnim) return;
    shell.classList.toggle('narrow', narrowMq.matches || forceCompact);
    moveIndicators(true);
  }
  $('sizeBtn').addEventListener('click', () => {
    const toCompact = !shell.classList.contains('narrow');
    if (desktop) desktop.setCompact(toCompact);
    else { forceCompact = toCompact; applyWidth(); }
  });
  narrowMq.addEventListener('change', applyWidth);
  addEventListener('resize', () => { if (!winAnim) moveIndicators(true); });
  // Compact/full in the app: lay out at the final width once, then let the window edge
  // slide over it. Nothing re-flows while the window moves.
  if (desktop && desktop.onWindowResize) desktop.onWindowResize((phase, info) => {
    if (phase === 'start') {
      const z = state.ui.zoom || 1;
      const w = Math.round(innerWidth + (info.to - info.from) / z);
      winAnim = info;
      root.style.overflow = 'hidden';
      document.body.style.width = w + 'px';
      shell.classList.toggle('narrow', info.compact);
      moveIndicators(true);
      return;
    }
    winAnim = null;
    document.body.style.width = '';
    root.style.overflow = '';
    applyWidth();
    relayout();
  });

  // Tall window (taller than wide): lists wrap into rows instead of scrolling sideways.
  // When a resize moves lists to another row (or back), they glide to their new spots.
  const boardPos = new Map();
  function readBoardPos() {
    boardPos.clear();
    board.querySelectorAll('.panel, .add-panel').forEach(el => boardPos.set(el, { x: el.offsetLeft, y: el.offsetTop }));
  }
  // In a tall window the lists stack in columns, each one tucked up under the list above it
  // (the + tile too), so there are no big empty gaps. Lists keep their order: each next one
  // goes into whichever column is shortest.
  const masonryOn = () => shell.classList.contains('tall') && !shell.classList.contains('narrow');
  let masonryKey = '';
  const masonryCol = new WeakMap();
  function masonry() {
    const items = [...board.children].filter(el => el.matches('.panel, .add-panel'));
    if (!masonryOn()) {
      if (board.classList.contains('masonry')) {
        board.classList.remove('masonry');
        masonryKey = '';
        items.forEach(el => { el.style.left = el.style.top = ''; });
      }
      return;
    }
    board.classList.add('masonry');
    const cs = getComputedStyle(board), padL = parseFloat(cs.paddingLeft), padT = parseFloat(cs.paddingTop);
    const w = state.ui.panelWidth, inner = board.clientWidth - padL - parseFloat(cs.paddingRight);
    const n = Math.max(1, Math.floor((inner + PANEL_GAP_PX) / (w + PANEL_GAP_PX)));
    const cols = new Array(n).fill(0);
    // Columns are only re-dealt when the lists, their order or the number of columns change.
    // A list growing or shrinking (typing, dragging a task across) just slides the ones under it,
    // so nothing hops to another column mid-drag.
    const key = n + '|' + items.map(el => el.dataset.list || el.id).join(',');
    const keep = key === masonryKey;
    masonryKey = key;
    // A list you've placed stays in its column (while the window has that many); others go
    // into whichever column is shortest, left to right.
    const placed = el => {
      const dragging = (pdrag && pdrag.el === el) || (settling && settling.el === el);
      const c = dragging && el._col != null ? el._col : (listById(el.dataset.list) || {}).col;
      return Number.isInteger(c) && c >= 0 && c < n ? c : null;
    };
    items.forEach(el => {
      const fixed = el.classList.contains('panel') ? placed(el) : null;
      const c = fixed != null ? fixed : keep && masonryCol.has(el) ? masonryCol.get(el) : cols.indexOf(Math.min(...cols));
      masonryCol.set(el, c);
      el.style.left = padL + c * (w + PANEL_GAP_PX) + 'px';
      el.style.top = padT + cols[c] + 'px';
      cols[c] += el.offsetHeight + ROW_GAP_PX;
    });
    board.style.setProperty('--masonry-h', padT + Math.max(...cols) + 'px');
    masonryGeom = { padL, w, n };
  }
  let masonryGeom = null;
  // Each shown list's column as laid out now, and putting columns back (Ctrl+Z).
  const listCols = () => Object.fromEntries(boardLists().map(l => [l.id, l.col ?? null]));
  function setListCols(cols) {
    Object.entries(cols).forEach(([id, c]) => { const l = listById(id); if (l) { if (c == null) delete l.col; else l.col = c; } });
  }
  // Lay out again and let anything that jumped (to another column, or up into a gap) glide there.
  function pack() {
    masonry();
    if (pdrag && pdrag.kind === 'panel') { readBoardPos(); return; } // the dragged list's slot moves with flip()
    board.querySelectorAll('.panel, .add-panel').forEach(el => {
      const old = boardPos.get(el);
      if (!old) return;
      const dx = old.x - el.offsetLeft, dy = old.y - el.offsetTop;
      if (Math.hypot(dx, dy) < 24) return;
      el.getAnimations().forEach(a => { if (a.id === 'relayout') a.cancel(); });
      const a = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: ms(PANEL_SHIFT_MS + 140), easing: BOUNCE, composite: 'add' });
      a.id = 'relayout';
    });
    readBoardPos();
  }
  let packRaf = 0;
  const schedulePack = () => { if (!packRaf) packRaf = requestAnimationFrame(() => { packRaf = 0; if (!winAnim) pack(); }); };
  const panelSizes = new ResizeObserver(() => { if (masonryOn()) schedulePack(); });
  let layoutRaf = 0;
  function relayout() {
    layoutRaf = 0;
    if (winAnim) return;
    shell.classList.toggle('tall', innerHeight > innerWidth);
    masonry();
    if (pdrag || settling || shell.classList.contains('narrow')) { readBoardPos(); return; }
    board.querySelectorAll('.panel, .add-panel').forEach(el => {
      const old = boardPos.get(el);
      if (!old) return;
      const dx = old.x - el.offsetLeft, dy = old.y - el.offsetTop;
      if (Math.hypot(dx, dy) < 24) return;   // only real jumps (a new row), not the gentle drift of resizing
      el.getAnimations().forEach(a => { if (a.id === 'relayout') a.cancel(); });
      const a = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: ms(PANEL_SHIFT_MS + 140), easing: BOUNCE, composite: 'add' });
      a.id = 'relayout';
    });
    readBoardPos();
  }
  addEventListener('resize', () => { if (!layoutRaf) layoutRaf = requestAnimationFrame(relayout); });
  let posRaf = 0;
  new MutationObserver(() => {
    panelSizes.disconnect();
    board.querySelectorAll(':scope > .panel, :scope > .add-panel').forEach(el => panelSizes.observe(el));
    if (!posRaf) posRaf = requestAnimationFrame(() => { posRaf = 0; if (masonryOn() && !winAnim) pack(); else readBoardPos(); });
  }).observe(board, { childList: true, subtree: true });

  // ===================== Events =====================
  navItems.forEach(b => b.addEventListener('click', () => { setPage(b.dataset.page, { from: b }); save(); }));
  tabs.forEach(b => b.addEventListener('click', () => { setPage(b.dataset.page, { from: b }); save(); }));

  chips.addEventListener('click', e => {
    const c = e.target.closest('.chip');
    if (!c || c.classList.contains('editing')) return;
    if (c.classList.contains('add')) addList();
    else setActiveList(c.dataset.list);
  });
  chips.addEventListener('dblclick', e => {
    const c = e.target.closest('.chip:not(.add)');
    if (c) renameListInChip(c.dataset.list);
  });

  board.addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target.closest('.composer');
    const input = form.querySelector(':scope > input');
    const title = input.value.replace(/\s+/g, ' ').trim();
    if (!title) return;
    input.value = '';
    form.classList.remove('has-text');
    const opts = form.querySelector('.rem-opts');
    const rem = opts ? opts.readRem() : null;
    if (opts) opts.reset();
    addTask(form.closest('.panel').dataset.list, title, null, rem);
    checkAlerts();
  });
  board.addEventListener('input', e => {
    const form = e.target.closest('.composer');
    if (form && e.target.matches('.composer > input')) form.classList.toggle('has-text', e.target.value.trim().length > 0);
  });
  board.addEventListener('click', e => {
    if (e.target.closest('#addPanel')) { addList(); return; }
    const sortBtn = e.target.closest('.sort-btn');
    if (sortBtn) { sortList(sortBtn.closest('.panel').dataset.list); return; }
    const name = e.target.closest('.panel-name');
    if (name) { if (!name.classList.contains('editing')) renameList(name.closest('.panel').dataset.list); return; }
    const li = e.target.closest('.task');
    if (!li) return;
    if (e.target.closest('.pic-x')) pics.remove(li);
    else if (e.target.closest('.check')) toggleTask(li);
    else if (quickClick && e.target.closest('.pic')) pics.open(e.target.closest('.pic'));
    else if (quickClick && !li.classList.contains('editing')) startTaskEdit(li, { x: e.clientX, y: e.clientY }); // a plain click edits the title
  });
  board.addEventListener('dblclick', e => {
    const li = e.target.closest('.task');
    if (li && !e.target.closest('button, .pic')) startTaskEdit(li);
  });
  doneWrap.addEventListener('click', e => {
    const li = e.target.closest('.task');
    if (!li) return;
    if (e.target.closest('.check')) toggleTask(li);
    else if (e.target.closest('.del')) deleteTask(li);
    else if (e.target.closest('.pic')) pics.open(e.target.closest('.pic'));
  });

  // ---- Theme ----
  $('themeBtn').addEventListener('click', () => {
    const btn = $('themeBtn');
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    state.theme = next;
    save();
    const apply = () => { root.dataset.theme = next; };
    if (!document.startViewTransition || reducedMotion) { apply(); return; }
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 600, easing: EASE_OUT, pseudoElement: '::view-transition-new(root)' });
    });
  });

  // ===================== Drag & drop (lists and tasks) =====================
  // Lists and tasks are dragged the same way. Press and pull: a copy (drawn above
  // everything) warps from the point you grabbed, like cloth stuck to a wall, while the
  // rest barely moves. Pull far enough and it pops free and follows the pointer; the
  // others glide aside with a little bounce. Let go and it springs into its slot, its
  // shadow fading as it arrives, and jiggles on impact. Let go before it pops and it
  // springs back home. Ctrl+Z undoes the last move.
  let pdrag = null;       // the drag in progress
  let quickClick = false; // the last press was a plain click (short, no movement)
  let settling = null;    // a released item springing into its slot
  let landing = false;    // true while something is settling (blocks Ctrl+Z)
  let swallowing = false; // the bin is taking something (blocks new drags)
  const NOT_PANEL_GRAB = '.task, .panel-name, .composer, button, input';
  const warpMap = $('warpMap'), warpFilter = $('warp');
  const KIND = {
    panel: { tear: PANEL_TEAR_PX, radius: 110, placeholder: 'panel-placeholder' },
    task:  { tear: TASK_TEAR_PX,  radius: 60,  placeholder: 'placeholder' },
    note:  { tear: TAB_TEAR_PX,   radius: 44,  placeholder: 'tab-placeholder' },
    doneTask:  { tear: TASK_TEAR_PX,  radius: 60,  placeholder: 'placeholder' },       // Completed page: shredder only
    doneGroup: { tear: PANEL_TEAR_PX, radius: 110, placeholder: 'panel-placeholder' },
  };

  // Displacement field: a soft round "bump" centred near the grab point. Each pixel
  // inside it is drawn from a spot shifted back along the pull, so that area stretches.
  // The bump is one fixed image, made once; each frame only moves it and sets how far
  // it shifts things in x and in y, and the filter only covers the item plus a margin.
  // (Rebuilding the image every frame is what made pulling a list stutter.)
  const warpDx = $('warpDx'), warpDy = $('warpDy');
  const WARP_BUMP = (() => {
    const stops = [[0, 1], [.3, .82], [.6, .42], [.85, .1], [1, 0]]
      .map(([o, w]) => { const v = Math.round(128 + 127 * w); return `<stop offset="${o}" stop-color="rgb(${v},${v},128)"/>`; }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><defs><radialGradient id="g">${stops}</radialGradient></defs>` +
      `<rect width="256" height="256" fill="rgb(128,128,128)"/><circle cx="128" cy="128" r="128" fill="url(#g)"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  })();
  warpMap.setAttribute('href', WARP_BUMP);
  warpMap.setAttributeNS('http://www.w3.org/1999/xlink', 'href', WARP_BUMP);
  const setAttrs = (el, o) => { for (const k in o) el.setAttribute(k, o[k]); };
  function setWarp(el, gx, gy, wx, wy, baseRadius) {
    const mag = Math.hypot(wx, wy);
    if (mag < .4) { if (el.style.filter) el.style.filter = ''; return; }
    const W = el.offsetWidth, H = el.offsetHeight;
    const R = baseRadius + mag * 1.7;                    // wider than the pull, so the cloth never folds
    const cx = gx + wx * .55, cy = gy + wy * .55;
    const m = Math.ceil(mag * 1.4 + 12);                 // room for the stretch past the edges
    setAttrs(warpFilter, { x: -m, y: -m, width: W + 2 * m, height: H + 2 * m });
    setAttrs(warpMap, { x: (cx - R).toFixed(1), y: (cy - R).toFixed(1), width: (2 * R).toFixed(1), height: (2 * R).toFixed(1) });
    // map value v in 0..1: shift = scale * (v - .5); the bump's peak is v = 1, so scale = 2 * peak shift.
    warpDx.setAttribute('scale', (-2.5 * wx).toFixed(2));
    warpDy.setAttribute('scale', (-2.5 * wy).toFixed(2));
    if (el.style.filter !== 'url("#warp")' && el.style.filter !== 'url(#warp)') el.style.filter = 'url(#warp)';
  }

  // The picture's ✕ doesn't end text editing.
  board.addEventListener('pointerdown', e => { if (e.target.closest('.pic-x')) e.preventDefault(); }, true);
  board.addEventListener('pointerdown', e => {
    if (e.button !== 0 || swallowing || pdrag) return;
    const li = e.target.closest('.task');
    if (li) {
      if (e.target.closest('button') || li.classList.contains('leaving') || li.classList.contains('editing')) return;
      if (regrab(e, li)) return;
      pdrag = { kind: 'task', el: li };
    } else {
      // An empty add-a-task box also counts as empty space: dragging from it moves the list
      // (a plain click still puts the cursor in it).
      const emptyBox = e.target.matches('.composer > input') && !e.target.value.trim();
      if (shell.classList.contains('narrow') || (!emptyBox && e.target.closest(NOT_PANEL_GRAB))) return;
      const panel = e.target.closest('.panel');
      if (!panel) return;
      if (!emptyBox) e.preventDefault();
      if (regrab(e, panel)) return;
      pdrag = { kind: 'panel', el: panel };
    }
    Object.assign(pdrag, { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, phase: 'press', t0: performance.now() });
  });
  // Completed page: tasks and whole groups can be pulled out and shredded.
  doneWrap.addEventListener('pointerdown', e => {
    if (e.button !== 0 || swallowing || pdrag || e.target.closest('button')) return;
    const g = e.target.closest('.done-group');
    if (!g) return;
    const li = e.target.closest('.task');
    e.preventDefault();
    if (regrab(e, li || g)) return;
    pdrag = { kind: li ? 'doneTask' : 'doneGroup', el: li || g, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, phase: 'press', t0: performance.now() };
  });
  // Pressing while something is still springing into place: if it's that same item, pick it
  // straight back up mid-flight; anything else, the settling item lands at once.
  function regrab(e, el) {
    const d = settling;
    if (!d) return false;
    if (d.el !== el) { settleDone(d); return false; }
    settling = null;
    landing = false;
    Object.assign(d, {
      pointerId: e.pointerId, x: e.clientX, y: e.clientY, phase: 'free', dropped: false, impacted: false,
      gx: clamp(e.clientX - d.px, 0, d.w), gy: clamp(e.clientY - d.py, 0, d.h), t0: performance.now(),
    });
    d.ghost.style.setProperty('--lift-o', '1');
    pdrag = d;
    document.body.classList.add('is-dragging');
    bin.show(d.kind.startsWith('done') ? 'shred' : 'bin');
    return true;
  }
  // Swap the floating copy for the real item in the same frame, with no fade on the real
  // one, so there's nothing to see.
  function settleDone(d) {
    cancelAnimationFrame(d.raf);
    d.ghost.getAnimations().forEach(a => a.cancel());
    d.el.style.transition = getComputedStyle(d.el).transition.replace(/opacity [^,]*/, 'opacity 0s');
    d.el.classList.remove(KIND[d.kind].placeholder);
    d.el.offsetWidth;
    d.ghost.remove();
    requestAnimationFrame(() => { d.el.style.transition = ''; });
    if (settling === d) settling = null;
    if (d.dropped) commitMove(d); else landing = false;
  }
  addEventListener('pointermove', e => {
    if (!pdrag || e.pointerId !== pdrag.pointerId) return;
    pdrag.x = e.clientX; pdrag.y = e.clientY;
    if (pdrag.phase === 'press' && Math.hypot(pdrag.x - pdrag.sx, pdrag.y - pdrag.sy) > DRAG_THRESHOLD_PX) lift();
    if (pdrag.phase !== 'press') e.preventDefault();
  });
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

  function lift() {
    const d = pdrag;
    if (d.el.contains(document.activeElement)) document.activeElement.blur();
    getSelection().removeAllRanges();
    const r = d.el.getBoundingClientRect();
    const ghost = d.el.cloneNode(true);
    ghost.classList.add('panel-ghost');
    ghost.style.left = ghost.style.top = ''; // a list placed by masonry() carries its spot inline
    ghost.style.width = r.width + 'px';
    ghost.style.height = r.height + 'px';
    ghost.style.transform = `translate(${r.left}px, ${r.top}px)`;
    // Keep its look where page-specific styles don't reach the copy.
    const cs = getComputedStyle(d.el);
    ghost.style.backgroundColor = cs.backgroundColor;
    ghost.style.boxShadow = cs.boxShadow;
    document.body.appendChild(ghost);
    d.el.classList.add(KIND[d.kind].placeholder);
    document.body.classList.add('is-dragging');
    Object.assign(d, {
      phase: 'tension', ghost, w: r.width, h: r.height, ox: r.left, oy: r.top,
      gx: d.sx - r.left, gy: d.sy - r.top,   // grab point inside the item
      px: r.left, py: r.top, vx: 0,          // position
      wx: 0, wy: 0, wvx: 0, wvy: 0,          // warp (stretch at the grab point) and its velocity
      home: d.kind === 'task' ? { ul: d.el.parentNode, index: [...d.el.parentNode.children].indexOf(d.el) } : null,
      beforeCols: d.kind === 'panel' ? listCols() : null,
      beforeLayout: d.kind === 'panel' ? [...board.querySelectorAll('.panel')].map(p => masonryCol.get(p)).join() : null,
      before: d.kind === 'panel' ? listOrder() : d.kind === 'note' ? noteOrder() : d.kind === 'task' ? taskOrder() : null,
    });
    d.raf = requestAnimationFrame(frame);
  }

  function frame() {
    const d = pdrag || settling;
    if (!d) return;
    const dt = 1 / 60;
    const tear = KIND[d.kind].tear;
    if (d.phase === 'tension') {
      const dx = d.x - d.sx, dy = d.y - d.sy, dist = Math.hypot(dx, dy);
      if (dist >= tear) {
        d.phase = 'free';
        bin.show(d.kind.startsWith('done') ? 'shred' : 'bin');
        // Pop: the stretched spot snaps back with a wobble as it comes free.
        d.ghost.animate([{ scale: '1' }, { scale: '1.045 1.035', offset: .4 }, { scale: '1.02' }],
          { duration: ms(380), easing: 'cubic-bezier(.33,.9,.45,1)', fill: 'forwards' });
      } else {
        // Resistance: the body barely moves; the grabbed spot stretches, less and less.
        const t = dist / tear;
        const body = PANEL_BODY_GIVE * (1 - t * .3);
        const stretch = PANEL_STRETCH * (1 - t * .25);
        const tx = d.ox + dx * body, ty = d.oy + dy * body;
        d.px += (tx - d.px) * .5; d.py += (ty - d.py) * .5;
        d.wx += (dx * stretch - d.wx) * .5; d.wy += (dy * stretch - d.wy) * .5;
      }
    }
    if (d.phase === 'free') {
      const tx = d.x - d.gx, ty = d.y - d.gy;
      const nx = d.px + (tx - d.px) * .3, ny = d.py + (ty - d.py) * .3;
      d.vx = d.vx * .7 + (nx - d.px) * .3;
      d.px = nx; d.py = ny;
      springWarp(d, dt);
      autoScroll(d);
      // Over the bin: hold the slot where it is.
      const toNav = d.kind === 'task' && convert.track(d.x, d.y);
      if (!bin.track(d.x, d.y) && !toNav) { if (d.kind === 'panel') shiftPanels(d); else if (d.kind === 'note') shiftNoteTab(d); else if (d.kind === 'task') shiftTask(d); }
    }
    if (d.phase === 'return') {
      // Spring into the slot (home, or the new gap): soft, slightly bouncy, warp relaxing with it.
      d.pvx += ((d.ox - d.px) * PANEL_SPRING_K - d.pvx * PANEL_SPRING_C) * dt;
      d.pvy += ((d.oy - d.py) * PANEL_SPRING_K - d.pvy * PANEL_SPRING_C) * dt;
      d.px += d.pvx * dt; d.py += d.pvy * dt;
      d.vx *= .85;
      springWarp(d, dt);
      const dist = Math.hypot(d.ox - d.px, d.oy - d.py);
      // The lift shadow fades as it arrives.
      d.ghost.style.setProperty('--lift-o', clamp(dist / 90, 0, 1).toFixed(3));
      if (!d.impacted && dist < 6) {
        d.impacted = true;
        jiggle(d.ghost, Math.abs(d.pvx) >= Math.abs(d.pvy) ? 'x' : 'y');
      }
      if (dist < .3 && (d.hold || 0) < .01 && Math.hypot(d.pvx, d.pvy) < 4 && Math.hypot(d.wx, d.wy) < .4 && !d.ghost.getAnimations().length) {
        settleDone(d);
        return;
      }
    } else {
      d.ghost.style.setProperty('--lift-o', d.phase === 'tension' ? clamp(Math.hypot(d.x - d.sx, d.y - d.sy) / tear, 0, 1).toFixed(3) : '1');
    }
    // Over the bin, the part nearest it gets tugged towards the centre: suction.
    const over = d.phase === 'free' && bin.isOver(d.x, d.y);
    d.hold = (d.hold || 0) + ((over ? 1 : 0) - (d.hold || 0)) * .14;
    const e = d.hold * d.hold * (3 - 2 * d.hold);
    const rot = clamp(d.vx * .25, -2.5, 2.5) * (1 - e);
    d.ghost.style.transformOrigin = `${d.gx}px ${d.gy}px`;
    d.ghost.style.transform = `translate(${d.px}px, ${d.py}px) rotate(${rot}deg)`;
    let tx = 0, ty = 0;
    if (e > .001) {
      const c = bin.centre();
      const vx = c.x - (d.px + d.w / 2), vy = c.y - (d.py + d.h / 2), m = Math.hypot(vx, vy) || 1;
      const tug = e * (14 + 4 * Math.sin(performance.now() / 85));
      tx = vx / m * tug; ty = vy / m * tug;
    }
    setWarp(d.ghost, d.gx, d.gy, d.wx * (1 - e) + tx, d.wy * (1 - e) + ty, KIND[d.kind].radius);
    d.raf = requestAnimationFrame(frame);
  }
  function springWarp(d, dt) {
    d.wvx += (-d.wx * 320 - d.wvx * 9) * dt; d.wvy += (-d.wy * 320 - d.wvy * 9) * dt;
    d.wx += d.wvx * dt; d.wy += d.wvy * dt;
  }

  function autoScroll(d) {
    const edge = (pos, lo, hi) => {
      if (pos < lo + AUTOSCROLL_EDGE_PX) return -AUTOSCROLL_MAX_PX * clamp(1 - (pos - lo) / AUTOSCROLL_EDGE_PX, 0, 1);
      if (pos > hi - AUTOSCROLL_EDGE_PX) return AUTOSCROLL_MAX_PX * clamp(1 - (hi - pos) / AUTOSCROLL_EDGE_PX, 0, 1);
      return 0;
    };
    if (d.kind !== 'panel' && d.kind !== 'task') return;
    if (!shell.classList.contains('narrow')) {
      const br = board.getBoundingClientRect();
      if (shell.classList.contains('tall')) board.scrollTop += edge(d.y, br.top, br.bottom);
      else board.scrollLeft += edge(d.x, br.left, br.right);
    }
    if (d.kind === 'task') {
      const body = d.el.closest('.panel')?.querySelector('.panel-body');
      if (body) {
        const r = body.getBoundingClientRect();
        if (d.x >= r.left && d.x <= r.right) body.scrollTop += edge(d.y, r.top, r.bottom);
      }
    }
  }

  const BOUNCE = 'cubic-bezier(.34,1.3,.6,1)';
  // Lists: the slot follows the pointer. Once it's past the middle of another list, that
  // list slides over. Layout positions are used so gliding lists don't flicker.
  function shiftPanels(d) {
    const br = board.getBoundingClientRect();
    const x = d.x - br.left + board.scrollLeft, y = d.y - br.top + board.scrollTop;
    const others = [...board.querySelectorAll('.panel')].filter(p => p !== d.el);
    if (board.classList.contains('masonry') && masonryGeom) {
      // Columns: the list goes into the column under the pointer, above the first list there
      // whose middle is below the pointer (or at the bottom). It stays where you put it.
      const { padL, w, n } = masonryGeom;
      const c = clamp(Math.floor((x - padL + PANEL_GAP_PX / 2) / (w + PANEL_GAP_PX)), 0, n - 1);
      const inCol = others.filter(p => masonryCol.get(p) === c);
      let before = inCol.find(p => y < p.offsetTop + p.offsetHeight / 2);
      if (!before) before = inCol.length ? inCol[inCol.length - 1].nextElementSibling : d.el.nextElementSibling;
      if (before === d.el) before = d.el.nextElementSibling;
      if (d.el._col === c && (d.el.nextElementSibling === before || before === d.el)) return;
      if (d.el._col == null && masonryCol.get(d.el) === c && d.el.nextElementSibling === before) { d.el._col = c; return; }
      const moved = flip([...board.querySelectorAll('.panel, .add-panel')].filter(p => p !== d.el),
        () => { d.el._col = c; if (before !== d.el) board.insertBefore(d.el, before); masonry(); }, PANEL_SHIFT_MS, BOUNCE);
      moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x'), ms(PANEL_SHIFT_MS * .45)));
      return;
    }
    // In a tall window the lists wrap into rows: find the row under the pointer first.
    const pos = p => ({ p, left: p.offsetLeft - board.offsetLeft, top: p.offsetTop - board.offsetTop, w: p.offsetWidth });
    const all = others.map(pos);
    const tops = [...new Set(all.map(o => o.top))].sort((a, b) => a - b);
    const rowTop = tops.filter(t => t - ROW_GAP_PX / 2 <= y).pop() ?? tops[0];
    const row = all.filter(o => o.top === rowTop);
    const hit = row.find(o => x < o.left + o.w / 2);
    const nextRow = all.find(o => o.top > rowTop);
    const before = hit ? hit.p : (nextRow ? nextRow.p : $('addPanel'));
    if (d.el.nextElementSibling === before) return;
    const moved = flip([...board.querySelectorAll('.panel, .add-panel')].filter(p => p !== d.el),
      () => board.insertBefore(d.el, before), PANEL_SHIFT_MS, BOUNCE);
    moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x'), ms(PANEL_SHIFT_MS * .45)));
  }

  // Tasks: the slot follows the pointer, within a list or across to another.
  // The list under the pointer (with a little leeway round its edge), or none. In a tall
  // window lists sit in rows, so this checks both directions.
  function panelAt(x, y) {
    if (shell.classList.contains('narrow')) return panelFor(state.activeListId);
    for (const p of board.querySelectorAll('.panel:not(.panel-placeholder)')) {
      const r = p.getBoundingClientRect();
      if (x >= r.left - DROP_LEEWAY_PX && x <= r.right + DROP_LEEWAY_PX && y >= r.top - DROP_LEEWAY_PX && y <= r.bottom + DROP_LEEWAY_PX) return p;
    }
    return null;
  }
  function shiftTask(d) {
    const li = d.el;
    const panel = panelAt(d.x, d.y);
    // Not over any list: the gap goes back where the task came from, so letting go returns it there.
    if (!panel) { goHome(d); return; }
    const ul = panel.querySelector('.list');
    const body = panel.querySelector('.panel-body');
    const y = d.y - body.getBoundingClientRect().top + body.scrollTop;
    const items = [...ul.children].filter(el => el !== li && !el.classList.contains('leaving'));
    const before = items.find(el => y < el.offsetTop + el.offsetHeight / 2) || null;
    if (li.parentNode === ul && (li.nextElementSibling === before || (!before && !li.nextElementSibling))) return;
    const oldPanel = li.closest('.panel');
    const affected = [...new Set([oldPanel, panel])].flatMap(p => [...p.querySelectorAll('.task'), p.querySelector('.composer')]);
    const moved = growPanels([oldPanel, panel], () => flip(affected.filter(el => el !== li), () => {
      ul.insertBefore(li, before);
      updateMeta();
    }, FLIP_MS + 80, BOUNCE));
    moved.filter(el => el.classList.contains('task')).forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'y', .5), ms(FLIP_MS * .45)));
  }

  function goHome(d) {
    const li = d.el, h = d.home;
    if (!h || !h.ul.isConnected) return;
    const items = [...h.ul.children].filter(el => el !== li && !el.classList.contains('leaving'));
    const before = items[h.index] || null;
    if (li.parentNode === h.ul && (li.nextElementSibling === before || (!before && !li.nextElementSibling))) return;
    const oldPanel = li.closest('.panel'), homePanel = h.ul.closest('.panel');
    const affected = [...new Set([oldPanel, homePanel])].flatMap(p => [...p.querySelectorAll('.task'), p.querySelector('.composer')]);
    growPanels([oldPanel, homePanel], () => flip(affected.filter(el => el !== li), () => { h.ul.insertBefore(li, before); updateMeta(); }, FLIP_MS + 80, BOUNCE));
  }
  // Lists gaining or losing a gap stretch (or shrink) smoothly instead of jumping.
  function growPanels(panels, mutate) {
    panels = [...new Set(panels)].filter(Boolean);
    const before = panels.map(p => { p.getAnimations().forEach(a => { if (a.id === 'grow') a.cancel(); }); return p.offsetHeight; });
    const out = mutate();
    panels.forEach((p, i) => {
      const h = p.offsetHeight;
      if (Math.abs(h - before[i]) < 1) return;
      p.style.overflow = 'hidden';
      p.classList.add('growing');
      const a = p.animate([{ height: before[i] + 'px' }, { height: h + 'px' }], { duration: ms(PANEL_GROW_MS), easing: EASE_OUT });
      a.id = 'grow';
      a.finished.then(() => { p.style.overflow = ''; p.classList.remove('growing'); }, () => {});
    });
    return out;
  }

  function release(e) {
    if (!pdrag || e.pointerId !== pdrag.pointerId) return;
    const d = pdrag;
    pdrag = null;
    document.body.classList.remove('is-dragging');
    // A short press that never moved counts as a click (a long hold doesn't).
    quickClick = d.phase === 'press' && performance.now() - (d.t0 || 0) < CLICK_MAX_MS;
    if (d.phase === 'press') return;
    if (d.kind === 'note') { noteTabs.dataset.dragged = '1'; setTimeout(() => delete noteTabs.dataset.dragged, 0); }
    if (d.kind === 'task' && d.phase === 'free' && convert.isOver(d.x, d.y)) { bin.hide(); convert.drop(d); return; }
    convert.reset();
    if (d.phase === 'free' && bin.isOver(d.x, d.y)) { swallow(d); return; }
    bin.hide();
    // Either way it springs into its slot: home if it never popped (or never moved),
    // otherwise the gap it was dropped in.
    const r = d.el.getBoundingClientRect();
    if (d.phase === 'free') {
      d.dropped = true;
      landing = true;
      d.ghost.getAnimations().forEach(a => a.cancel()); // drop the pop's enlarged scale…
      d.ghost.animate([{ scale: '1.02' }, { scale: '1' }], { duration: ms(260), easing: EASE_OUT }); // …gently
    }
    Object.assign(d, { phase: 'return', ox: r.left, oy: r.top, pvx: d.vx * 40, pvy: 0, impacted: false });
    settling = d;
  }

  // Save the new order, and remember the old one for Ctrl+Z.
  function commitMove(d) {
    if (d.kind.startsWith('done')) { landing = false; return; } // Completed items don't reorder
    if (d.kind === 'note') {
      const order = noteOrder();
      state.notes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      save();
      if (order.join() !== d.before.join()) pushUndo({ kind: 'note', order: d.before });
    } else if (d.kind === 'panel') {
      const order = [...board.querySelectorAll('.panel')].map(p => p.dataset.list);
      reorderLists(order);
      // Dropped in columns: every list keeps the column it's in now, so the layout stays as arranged.
      let colsChanged = false;
      if (d.el._col != null) {
        board.querySelectorAll('.panel').forEach(p => { const l = listById(p.dataset.list); if (l && masonryCol.has(p)) l.col = masonryCol.get(p); });
        delete d.el._col;
        colsChanged = [...board.querySelectorAll('.panel')].map(p => masonryCol.get(p)).join() !== d.beforeLayout;
      }
      save();
      renderChips();
      if (order.join() !== d.before.join() || colsChanged) pushUndo({ kind: 'panel', order: d.before, cols: d.beforeCols });
    } else {
      // Dropped into a "Converted" list: it's now a list you're using, so it stays.
      const into = d.el.closest('.panel');
      if (into && d.home && d.home.ul.closest('.panel') !== into) { const l = listById(into.dataset.list); if (l) delete l.auto; }
      syncOrder(state.lists.map(l => l.id));
      const after = taskOrder();
      if (JSON.stringify(after) !== JSON.stringify(d.before)) pushUndo({ kind: 'task', order: d.before, task: d.el.dataset.id });
      updateMeta();
    }
    landing = false;
  }

  const listOrder = () => [...board.querySelectorAll('.panel')].map(p => p.dataset.list);
  const taskOrder = () => Object.fromEntries([...board.querySelectorAll('.panel')]
    .map(p => [p.dataset.list, [...p.querySelectorAll('.list > .task')].map(li => li.dataset.id)]));

  // Rebuild each list's order from what's on screen.
  function syncOrder(listIds) {
    const all = new Map();
    state.lists.forEach(l => l.tasks.forEach(t => all.set(t.id, t)));
    listIds.forEach(id => {
      const list = listById(id), ul = ulFor(id);
      if (!list || !ul) return;
      const open = [...ul.querySelectorAll('.task')].map(li => all.get(li.dataset.id)).filter(t => t && !t.done);
      list.tasks = open.concat(list.tasks.filter(t => t.done));
    });
    save();
  }

  // ===================== Undo (Ctrl+Z) for moves =====================
  const undoStack = [];
  function pushUndo(entry) {
    undoStack.push(entry);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
    e.preventDefault();
    if (pdrag || settling || landing) return;
    const entry = undoStack.pop();
    if (entry) undoMove(entry);
  });

  function undoMove(entry) {
    if (entry.kind === 'delete') { restoreTask(entry); return; }
    if (entry.kind === 'image') { pics.restore(entry); return; }
    if (entry.kind === 'convert') { convert.undo(entry); return; }
    if (entry.kind === 'deleteList') { restoreList(entry); return; }
    if (entry.kind === 'deleteNote') { notes.restore(entry); return; }
    if (entry.kind === 'deleteDone') { restoreDone(entry); return; }
    if (entry.kind === 'note') { notes.reorder(entry.order); return; }
    if (entry.kind === 'panel') {
      const tile = $('addPanel');
      const moved = flip([...board.querySelectorAll('.panel, .add-panel')], () => {
        entry.order.forEach(id => { const p = panelFor(id); if (p) board.insertBefore(p, tile); });
        if (entry.cols) setListCols(entry.cols);
        masonry();
      }, PANEL_SHIFT_MS, BOUNCE);
      moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x'), ms(PANEL_SHIFT_MS * .45)));
      const order = listOrder();
      reorderLists(order);
      save();
      renderChips();
      return;
    }
    const ids = Object.keys(entry.order).filter(id => panelFor(id));
    const affected = ids.flatMap(id => { const p = panelFor(id); return [...p.querySelectorAll('.task'), p.querySelector('.composer')]; });
    const moved = flip(affected, () => {
      ids.forEach(id => {
        const ul = ulFor(id);
        entry.order[id].forEach(tid => {
          const li = board.querySelector(`.task[data-id="${CSS.escape(tid)}"]`);
          if (li && !li.classList.contains('leaving')) ul.appendChild(li);
        });
      });
      updateMeta();
    }, FLIP_MS + 160, BOUNCE);
    moved.filter(el => el.classList.contains('task'))
      .forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'y', el.dataset.id === entry.task ? 1 : .5), ms(FLIP_MS * .55)));
    syncOrder(ids);
    // In the compact view, show the list the task went back to.
    const home = ids.find(id => entry.order[id].includes(entry.task));
    if (home && shell.classList.contains('narrow')) setActiveList(home);
  }

  // ===================== Bin (drag a task onto it to delete) =====================
  // When a task pops free, a round bin springs up at the bottom centre. As the task
  // nears it, the lid lifts and the bin swells a touch. Drop on it and it's swallowed.
  const bin = (() => {
    const zone = $('binZone'), btn = $('bin');
    let lid = btn.querySelector('.can .lid'), icon = btn.querySelector('.can');
    let shown = false, open = 0, shred = false, gen = 0;
    // Bin: the lid tips open. Shredder: the paper strips feed out.
    const lidAt = o => shred ? 'none'
      : `translate(${-1.2 * o}px, ${-2.6 * o}px) rotate(${-32 * o}deg)`;
    // The button floats above dragged items (they pass under it, into the bin); the fade
    // behind it stays below them.
    document.body.appendChild(btn);
    const place = () => {
      const z = zone.getBoundingClientRect();
      btn.style.left = (z.left + z.width / 2 - btn.offsetWidth / 2) + 'px';
      btn.style.top = (z.bottom - BIN_BOTTOM_PX - btn.offsetHeight) + 'px';
    };
    addEventListener('resize', place);
    const centre = () => { const r = btn.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    function setOpen(o) {
      open = o;
      lid.style.transform = lidAt(o);
      btn.style.scale = String(1 + BIN_GROW * o);
      btn.classList.toggle('hot', o > .98);
    }
    return {
      show(mode = 'bin') {
        if (shown) return;
        shown = true;
        gen++;
        shred = mode === 'shred';
        btn.classList.toggle('shred', shred);
        icon = btn.querySelector(shred ? '.shredder' : '.can');
        lid = icon.querySelector('.lid');
        place();
        setOpen(0);
        zone.classList.add('show');
        btn.getAnimations().forEach(a => a.cancel());
        btn.animate([{ transform: 'translateY(30px) scale(0)' }, { transform: 'translateY(-4px) scale(1.12)', offset: .55 },
          { transform: 'scale(.96)', offset: .8 }, { transform: 'none' }],
          { duration: ms(520), easing: 'cubic-bezier(.33,.9,.45,1)', fill: 'forwards' });
      },
      hide(delay = 0) {
        if (!shown) return;
        shown = false;
        if (!delay) zone.classList.remove('show');
        btn.animate([{ transform: 'none' }, { transform: 'translateY(20px) scale(0)' }],
          { duration: ms(260), delay: ms(delay), easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' })
          .finished.then(() => setOpen(0), () => {});
        if (delay) setTimeout(() => zone.classList.remove('show'), delay);
      },
      isOver(x, y) { const c = centre(); return shown && Math.hypot(x - c.x, y - c.y) < BIN_HIT_PX; },
      // Lid and size follow how close the pointer is. Returns true when over the bin.
      track(x, y) {
        if (!shown) return false;
        const c = centre(), dist = Math.hypot(x - c.x, y - c.y);
        const o = dist < BIN_HIT_PX ? 1 : clamp(1 - (dist - BIN_HIT_PX) / BIN_REACH_PX, 0, 1) * .7;
        setOpen(open + (o - open) * .35);
        return dist < BIN_HIT_PX;
      },
      centre,
      radius: () => btn.getBoundingClientRect().width / 2,
      get shredding() { return shred; },
      // Shredder at work: its strips (normally just peeking out under the slot) feed out in
      // turn, then drop all the way down through the button, cut off by its round edge.
      shredStart() {
        if (!shred) return;
        lid.querySelectorAll('path').forEach((el, i) => el.animate([
          { transform: 'translateY(0px) scaleY(1)', easing: 'cubic-bezier(.3,0,.4,1)' },
          { transform: 'translateY(0px) scaleY(4.2)', offset: .35, easing: 'cubic-bezier(.5,0,.9,.5)' },
          { transform: 'translateY(34px) scaleY(4.2)' },
        ], { duration: ms(SHRED_STRIP_MS), delay: ms(i * SHRED_STRIP_MS * .18), iterations: Infinity, id: 'shred' }));
      },
      // Let each strip finish falling, then new ones peek back out. Resolves when done.
      shredStop() {
        const anims = [...lid.querySelectorAll('path')].flatMap(el => el.getAnimations().filter(a => a.id === 'shred'));
        anims.forEach(a => a.effect.updateTiming({ iterations: (a.effect.getComputedTiming().currentIteration || 0) + 1 }));
        return Promise.all(anims.map(a => a.finished.catch(() => {}))).then(() => {
          lid.querySelectorAll('path').forEach(el => el.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: ms(240), easing: EASE_OUT }));
        });
      },
      get gen() { return gen; },
      get open() { return shown ? open : 0; },
      // A last swell as it draws something in.
      inhale() {
        btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }],
          { duration: ms(SWALLOW_MS), easing: 'ease-in-out', composite: 'add' });
      },
      // The lid slams shut (speeding up as it falls); on impact the bin wobbles, the lid
      // bounces once, the button pulses and the red fades back. Resolves on impact.
      close() {
        return new Promise(done => {
          const from = open, t0 = performance.now(), fall = ms(BIN_SLAM_MS);
          const step = now => {
            const t = clamp((now - t0) / fall, 0, 1);
            lid.style.transform = lidAt(from * (1 - t * t * t));
            if (t < 1) { requestAnimationFrame(step); return; }
            const size = parseFloat(btn.style.scale) || 1;
            open = 0;
            lid.style.transform = lidAt(0);
            btn.style.scale = '1';
            btn.classList.remove('hot');
            lid.animate([{ transform: lidAt(0) }, { transform: lidAt(.16), offset: .35 }, { transform: lidAt(0), offset: .7 }, { transform: lidAt(.03), offset: .85 }, { transform: lidAt(0) }],
              { duration: ms(340), easing: 'ease-out' });
            icon.animate([{ rotate: '0deg' }, { rotate: '-9deg', offset: .18 }, { rotate: '7deg', offset: .42 }, { rotate: '-3.5deg', offset: .66 }, { rotate: '1.2deg', offset: .84 }, { rotate: '0deg' }],
              { duration: ms(520), easing: 'ease-out' });
            btn.animate([{ transform: `scale(${size})` }, { transform: `scale(${size * 1.1}, ${size * .9})`, offset: .14 },
              { transform: 'scale(.94, 1.06)', offset: .4 }, { transform: 'scale(1.03, .98)', offset: .65 }, { transform: 'scale(1)' }],
              { duration: ms(520), easing: 'ease-out', composite: 'add' });
            done();
          };
          requestAnimationFrame(step);
        });
      },
    };
  })();

  // Sucked into the bin, from wherever it was let go. The bin's centre pulls everything
  // straight in; the nearer a part is, the faster it goes, so the far side chases the near
  // side in, stretched long and thin (spaghettified). It fades out at the button's edge.
  // The item is cut into small tiles; each is moved and stretched along its own line to
  // the centre: radius r becomes sqrt(r² − K), with K growing over time.
  function swallow(d) {
    landing = true;
    swallowing = true;
    cancelAnimationFrame(d.raf);
    d.ghost.getAnimations().forEach(a => a.cancel());
    bin.inhale();
    const c = bin.centre(), R = bin.radius();
    const W = d.w, H = d.h, X = d.px, Y = d.py;
    const T = clamp(Math.round(Math.sqrt(W * H / 120)), 12, 40);   // tile size: ~120 tiles at most
    const cols = Math.ceil(W / T), rows = Math.ceil(H / T);
    d.ghost.style.filter = '';
    d.ghost.style.setProperty('--lift-o', '0');
    d.ghost.style.transform = 'none';
    d.ghost.style.transformOrigin = '0 0';
    const tiles = [];
    let rmax = 0;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x0 = i * T, y0 = j * T, x1 = Math.min(W, x0 + T), y1 = Math.min(H, y0 + T);
      const el = d.ghost.cloneNode(true);
      el.style.clipPath = `inset(${y0 - .6}px ${W - x1 - .6}px ${H - y1 - .6}px ${x0 - .6}px)`;
      const lx = (x0 + x1) / 2, ly = (y0 + y1) / 2;
      const sx = X + lx - c.x, sy = Y + ly - c.y;
      const r0 = Math.hypot(sx, sy), th = Math.atan2(sy, sx);
      rmax = Math.max(rmax, r0 + T);
      document.body.appendChild(el);
      tiles.push({ el, lx, ly, r0, th, cos: Math.cos(th), sin: Math.sin(th), deg: th * 180 / Math.PI });
    }
    d.ghost.remove();
    const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const t0 = performance.now(), dur = ms(SWALLOW_MS + Math.min(rmax, 600) * .5);
    bin.shredStart();
    const step = now => {
      const t = clamp((now - t0) / dur, 0, 1);
      const K = rmax * rmax * Math.pow(t, 1.9);          // gentle start, then a hard pull
      for (const p of tiles) {
        const r2 = p.r0 * p.r0 - K;
        const r = r2 > 0 ? Math.sqrt(r2) : 0;
        const a = smooth(R - 6, R + 10, r);              // fades as it crosses the button's edge
        if (a < .01) { if (p.el.style.visibility !== 'hidden') p.el.style.visibility = 'hidden'; continue; }
        const along = Math.min(p.r0 / Math.max(r, .001), 7); // stretched towards the centre…
        const across = Math.max(r / Math.max(p.r0, .001), .05); // …and squeezed thin across it
        const nx = c.x + p.cos * r, ny = c.y + p.sin * r;
        p.el.style.transform = `translate(${nx}px, ${ny}px) rotate(${p.deg}deg) scale(${along}, ${across}) ` +
          `rotate(${-p.deg}deg) translate(${-p.lx}px, ${-p.ly}px)`;
        p.el.style.opacity = a.toFixed(3);
      }
      if (t < 1) { requestAnimationFrame(step); return; }
      tiles.forEach(p => p.el.remove());
      landing = false;
      swallowing = false;
      // The shredder finishes shredding first; the bin shuts straight away.
      const g = bin.gen;
      const finish = () => { if (bin.gen === g) bin.close().then(() => { if (bin.gen === g) bin.hide(560); }); };
      if (bin.shredding) bin.shredStop().then(finish); else finish();
    };
    step(performance.now());
    requestAnimationFrame(step);

    if (d.kind === 'panel') deleteList(d.el.dataset.list);
    else if (d.kind === 'note') deleteNote(d.el.dataset.id);
    else if (d.kind.startsWith('done')) shredDone(d);
    else {
      const { list, task } = taskLoc(d.el.dataset.id) || {};
      if (list && task) {
        const index = list.tasks.indexOf(task);
        list.tasks.splice(index, 1);
        save();
        pushUndo({ kind: 'delete', listId: list.id, index, task });
      }
      const placeholder = d.el;
      collapse(placeholder, { hidden: true }).then(() => { placeholder.remove(); updateMeta(); });
    }
  }

  // Completed tasks (one, or a whole group) going into the shredder.
  function shredDone(d) {
    const ids = d.kind === 'doneTask' ? [d.el.dataset.id] : [...d.el.querySelectorAll('.task')].map(li => li.dataset.id);
    const items = ids.map(id => { const loc = taskLoc(id); return loc && { listId: loc.list.id, task: loc.task, index: loc.list.tasks.indexOf(loc.task) }; }).filter(Boolean);
    items.forEach(({ listId, task }) => { const l = listById(listId); l.tasks.splice(l.tasks.indexOf(task), 1); });
    save();
    pushUndo({ kind: 'deleteDone', items });
    const group = d.el.closest('.done-group');
    const whole = d.kind === 'doneGroup' || !group.querySelector('.task:not(.placeholder)');
    const gone = whole ? group : d.el;
    collapse(gone, { hidden: gone === d.el }).then(() => { gone.remove(); updateMeta(); });
  }
  function restoreDone({ items }) {
    [...items].sort((a, b) => a.index - b.index).forEach(({ listId, task, index }) => {
      const l = listById(listId);
      if (l) l.tasks.splice(Math.min(index, l.tasks.length), 0, task);
    });
    save();
    renderDone(false);
    items.forEach(({ task }) => { const li = doneWrap.querySelector(`.task[data-id="${CSS.escape(task.id)}"]`); if (li) glowRestored(li); });
  }

  // Something Ctrl+Z brought back from the bin glows the bin's red for a moment.
  function glowRestored(el) {
    const base = getComputedStyle(el).backgroundColor;
    const red = getComputedStyle(root).getPropertyValue('--danger').trim();
    const tint = `color-mix(in srgb, ${red} 24%, ${base})`;
    el.animate([{ backgroundColor: tint }, { backgroundColor: tint, offset: .3 }, { backgroundColor: base }],
      { duration: ms(RESTORE_GLOW_MS), easing: 'ease-in-out' });
  }

  // Ctrl+Z after deleting a list: it grows back into its old place.
  function restoreList({ index, list, wasActive }) {
    index = Math.min(index, state.lists.length);
    state.lists.splice(index, 0, list);
    if (wasActive || !state.activeListId) state.activeListId = list.id;
    save();
    const panel = panelEl(list);
    const after = [...board.querySelectorAll('.panel')][index] || $('addPanel');
    const narrow = shell.classList.contains('narrow');
    const moved = flip([...board.querySelectorAll('.panel, .add-panel')],
      () => board.insertBefore(panel, after), PANEL_SHIFT_MS, BOUNCE);
    if (!narrow) moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x', .5), ms(PANEL_SHIFT_MS * .45)));
    panel.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'scale(1.03)', offset: .6 }, { opacity: 1, transform: 'none' }],
      { duration: ms(PANEL_IN_MS + 80), easing: EASE_OUT });
    renderChips();
    markCurrentPanel(true);
    glowRestored(panel);
    if (narrow) setActiveList(list.id);
    else panel.scrollIntoView({ inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
    updateMeta();
  }

  // Ctrl+Z after a delete: the task grows back into its old spot.
  function restoreTask({ listId, index, task }) {
    const list = listById(listId);
    if (!list) return;
    list.tasks.splice(Math.min(index, list.tasks.length), 0, task);
    save();
    const ul = ulFor(listId);
    if (!ul) return;
    if (shell.classList.contains('narrow')) setActiveList(listId);
    const pos = list.tasks.slice(0, index).filter(t => !t.done).length;
    const li = taskEl(task);
    ul.insertBefore(li, ul.children[pos] || null);
    animateIn(li);
    glowRestored(li);
    setTimeout(() => li.isConnected && jiggle(li, 'y', .6), ms(ENTER_MS * .8));
    updateMeta();
  }

  // A quick squash-and-settle, along the direction something arrived from.
  function jiggle(el, axis = 'x', strength = 1) {
    const s = (a, b) => `${1 + a * strength} ${1 + b * strength}`;
    const k = axis === 'x' ? [s(.035, -.03), s(-.015, .015), s(.006, -.005)] : [s(-.03, .035), s(.015, -.015), s(-.005, .006)];
    el.animate([{ scale: '1' }, { scale: k[0], offset: .22 }, { scale: k[1], offset: .5 }, { scale: k[2], offset: .76 }, { scale: '1' }],
      { duration: ms(JIGGLE_MS), easing: 'ease-out', composite: 'add' });
  }

  // ===================== Liquid sidebar =====================
  // The sidebar's right edge bulges around the selected tab. Moving between tabs, the
  // bulge flows along the edge on a spring: it stretches while moving and wobbles to rest.
  const liquid = (() => {
    const sidebar = $('sidebar'), fill = $('sidebarFill'), edge = $('sidebarEdge');
    const BULGE = 10, SPREAD = 46; // sidebar 58px + bulge 10px: icon sits 12px from each side
    let y = null, v = 0, target = 0, amp = BULGE, ampV = 0, raf = 0, navTop = 0;
    function draw() {
      const W = sidebar.offsetWidth, H = sidebar.offsetHeight;
      const s = SPREAD + Math.min(Math.abs(v) * .05, 34);      // longer while moving
      const a = Math.max(0, amp);
      const e = `M${W},0 L${W},${y - s} C${W},${y - s * .45} ${W + a},${y - s * .55} ${W + a},${y} ` +
                `C${W + a},${y + s * .55} ${W},${y + s * .45} ${W},${y + s} L${W},${H}`;
      edge.setAttribute('d', e);
      fill.setAttribute('d', `M0,0 L${W},0 ` + e.slice(e.indexOf('L')) + ` L0,${H} Z`);
      navPill.style.transform = `translateY(${y - navTop - 22}px) scale(${1 - Math.min(Math.abs(v) * .00012, .08)}, ${1 + Math.min(Math.abs(v) * .0004, .22)})`;
    }
    function step() {
      const dt = 1 / 60;
      // Position spring (slightly under-damped for a liquid settle).
      v += ((target - y) * 210 - v * 20) * dt;
      y += v * dt;
      // The bulge flattens a little while moving, then wobbles back.
      ampV += ((BULGE - Math.min(Math.abs(v) * .012, 6) - amp) * 260 - ampV * 14) * dt;
      amp += ampV * dt;
      draw();
      if (Math.abs(target - y) < .1 && Math.abs(v) < .5 && Math.abs(BULGE - amp) < .05 && Math.abs(ampV) < .5) { y = target; v = 0; amp = BULGE; draw(); raf = 0; return; }
      raf = requestAnimationFrame(step);
    }
    return {
      moveTo(item, instant) {
        if (!item || !item.offsetParent) return;
        navTop = item.closest('.nav').offsetTop;
        target = item.offsetTop + item.offsetHeight / 2 + navTop;
        if (y === null || instant || reducedMotion) { y = target; v = 0; amp = BULGE; draw(); return; }
        ampV -= 40; // a little squash as it leaves
        if (!raf) raf = requestAnimationFrame(step);
      },
    };
  })();

  // ===================== Reminders =====================
  // Reminders are tasks with a `rem` record: { date: 'YYYY-MM-DD'|null, time: 'HH:MM'|'all'|null,
  // repeat: 'daily'|'weekly'|'monthly'|null, alert: minutes before|null, ack: due time already seen }.
  // They live in lists of kind 'reminder' and use the same board, drag, bin and undo as tasks.
  const ICON_REPEAT = '<svg viewBox="0 0 24 24"><path d="M4.5 11.5a7.5 7.5 0 0 1 13-5l2 2"/><path d="M19.5 4v4.5H15"/><path d="M19.5 12.5a7.5 7.5 0 0 1-13 5l-2-2"/><path d="M4.5 20v-4.5H9"/></svg>';
  const ICON_BELL = '<svg viewBox="0 0 24 24"><path d="M6.2 16.5v-5.3a5.8 5.8 0 0 1 11.6 0v5.3l1.7 1.8h-15z"/><path d="M10 20.6a2.1 2.1 0 0 0 4 0"/></svg>';
  const ICON_SORT = '<svg viewBox="0 0 24 24"><circle cx="9.5" cy="12" r="6"/><path d="M9.5 9.2V12l1.8 1.2"/><path d="M19 6v12M16.6 15.6L19 18l2.4-2.4"/></svg>';
  const REPEATS = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
  const ALERTS = [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour']];
  const pad2 = n => String(n).padStart(2, '0');
  const isoDay = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const blankRem = () => ({ date: null, time: null, repeat: null, alert: null });
  function dueAt(rem) {
    if (!rem) return null;
    if (!rem.date) {
      // Time only, repeating daily: today's time (tomorrow's once today's is ticked off).
      if (!rem.time || rem.repeat !== 'daily') return null;
      const day = new Date(); day.setHours(0, 0, 0, 0);
      if (rem.doneDay && rem.doneDay >= isoDay(day)) day.setDate(day.getDate() + 1);
      return dueAt({ ...rem, date: isoDay(day) });
    }
    const [y, m, d] = rem.date.split('-').map(Number);
    const [hh, mm] = rem.time && rem.time !== 'all' ? rem.time.split(':').map(Number) : [0, 0];
    return new Date(y, m - 1, d, hh, mm).getTime();
  }
  const isAlerting = t => !!(t && t.rem && !t.done && t.rem.alert != null && dueAt(t.rem) != null &&
    Date.now() >= dueAt(t.rem) - t.rem.alert * 60000 && t.rem.ack !== dueAt(t.rem));
  function dayLabel(iso) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const [y, m, d] = iso.split('-').map(Number);
    const day = new Date(y, m - 1, d);
    const diff = Math.round((day - today) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    return day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(day.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
  }
  // The line under a reminder's words: when, and small repeat / alert marks.
  function paintRem(li, task) {
    if (!li || !task.rem) return;
    let meta = li.querySelector('.rem-meta');
    if (!meta) { meta = document.createElement('span'); meta.className = 'rem-meta'; li.querySelector('.body').appendChild(meta); }
    const r = task.rem, bits = [];
    if (r.date) bits.push(esc(dayLabel(r.date)) + (r.time === 'all' ? ', all day' : r.time ? ', ' + r.time : ''));
    else if (r.time) bits.push(r.time === 'all' ? 'All day' : r.time);
    if (r.repeat) bits.push(ICON_REPEAT);
    if (r.alert != null) bits.push(ICON_BELL);
    meta.innerHTML = bits.join('');
    li.classList.toggle('alerting', isAlerting(task));
  }
  // Our own pop-up pickers (calendar, lists of choices), styled like the panels.
  // They float above everything and never take focus, so editing carries on.
  const picker = (() => {
    let pop = null, anchor = null, onClose = null;
    function close() {
      if (!pop) return;
      const p = pop, a = anchor;
      pop = null; anchor = null;
      a.classList.remove('picking');
      p.classList.remove('open');
      setTimeout(() => p.remove(), 220);
      if (onClose) { const f = onClose; onClose = null; f(); }
    }
    function place(p, a) {
      const r = a.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
      let left = clamp(r.left, 8, innerWidth - w - 8), top = r.bottom + 6;
      if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
      p.style.left = left + 'px'; p.style.top = top + 'px';
      p.style.transformOrigin = `${r.left + r.width / 2 - left}px ${top > r.top ? 0 : h}px`;
    }
    function open(a, build, closed) {
      if (anchor === a) { close(); return; }
      close();
      pop = document.createElement('div');
      pop.className = 'picker';
      pop.addEventListener('pointerdown', e => e.preventDefault()); // keep the cursor where it was
      build(pop);
      document.body.appendChild(pop);
      anchor = a; onClose = closed || null;
      a.classList.add('picking');
      place(pop, a);
      requestAnimationFrame(() => pop && pop.classList.add('open'));
      return pop;
    }
    addEventListener('pointerdown', e => { if (pop && !pop.contains(e.target) && !anchor.contains(e.target)) close(); }, true);
    addEventListener('keydown', e => { if (pop && e.key === 'Escape') { e.stopPropagation(); close(); } }, true);
    addEventListener('resize', close);
    addEventListener('blur', close);
    document.addEventListener('focusout', e => { if (pop && anchor && e.target === anchor && !e.relatedTarget) setTimeout(() => { if (pop && !anchor.matches(':focus-within') && !document.hasFocus()) close(); }, 0); }, true);
    document.addEventListener('scroll', e => { if (pop && !pop.contains(e.target)) close(); }, true);
    // A list of choices; the chosen one is marked.
    function menu(a, items, value, pick, near) {
      open(a, p => {
        p.classList.add('menu');
        for (const [v, label] of items) {
          const b = document.createElement('button');
          b.type = 'button'; b.textContent = label; b.className = v === value ? 'sel' : '';
          b.addEventListener('click', () => { pick(v); close(); });
          p.appendChild(b);
        }
        requestAnimationFrame(() => { const sel = p.querySelector('.sel:not(:first-child)') || (near != null && [...p.children].find(x => x.textContent === near)); if (sel) p.scrollTop = sel.offsetTop - p.clientHeight / 2 + sel.offsetHeight / 2; });
      });
    }
    // A month calendar. Picking the chosen day again clears it.
    function calendar(a, value, pick) {
      const today = isoDay(new Date());
      let view = value ? new Date(value + 'T00:00') : new Date();
      view = new Date(view.getFullYear(), view.getMonth(), 1);
      open(a, p => {
        p.classList.add('cal');
        const draw = (dir) => {
          const y = view.getFullYear(), m = view.getMonth();
          const first = (new Date(y, m, 1).getDay() + 6) % 7; // Monday first
          const days = new Date(y, m + 1, 0).getDate();
          let cells = '';
          for (let i = 0; i < first; i++) cells += '<span></span>';
          for (let d = 1; d <= days; d++) {
            const iso = `${y}-${pad2(m + 1)}-${pad2(d)}`;
            cells += `<button type="button" data-day="${iso}" class="${iso === value ? 'sel' : ''}${iso === today ? ' today' : ''}">${d}</button>`;
          }
          p.innerHTML =
            `<div class="cal-head"><button type="button" class="cal-nav" data-step="-1"><svg viewBox="0 0 24 24"><path d="M14.5 6.5L9 12l5.5 5.5"/></svg></button>` +
            `<span>${view.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span>` +
            `<button type="button" class="cal-nav" data-step="1"><svg viewBox="0 0 24 24"><path d="M9.5 6.5L15 12l-5.5 5.5"/></svg></button></div>` +
            `<div class="cal-week">${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(d => `<span>${d}</span>`).join('')}</div>` +
            `<div class="cal-days">${cells}</div>` +
            (value ? `<div class="cal-foot"><button type="button" class="cal-clear">Clear</button></div>` : '');
          if (dir) p.querySelector('.cal-days').animate([{ opacity: 0, transform: `translateX(${dir * 12}px)` }, { opacity: 1, transform: 'none' }], { duration: ms(240), easing: EASE_OUT });
        };
        p.addEventListener('click', e => {
          const nav = e.target.closest('.cal-nav');
          if (nav) { view = new Date(view.getFullYear(), view.getMonth() + +nav.dataset.step, 1); draw(+nav.dataset.step); return; }
          if (e.target.closest('.cal-clear')) { pick(null); close(); return; }
          const day = e.target.closest('[data-day]');
          if (day) { pick(day.dataset.day === value ? null : day.dataset.day); close(); }
        });
        draw(0);
      });
    }
    return { menu, calendar, close };
  })();

  // Date · time · repeat (and how often) · alert (and how long before).
  function remControls(rem) {
    let v = { ...blankRem(), ...(rem || {}) };
    let every = v.repeat || 'daily', before = v.alert != null ? v.alert : 15;
    const row = document.createElement('div');
    row.className = 'rem-opts';
    row.innerHTML =
      `<button type="button" class="rem-pill rem-date"></button>` +
      `<button type="button" class="rem-pill rem-time"></button>` +
      `<button type="button" class="rem-tog rem-repeat" aria-label="Repeat">${ICON_REPEAT}</button>` +
      `<button type="button" class="rem-pill rem-every"></button>` +
      `<button type="button" class="rem-tog rem-alert" aria-label="Alert">${ICON_BELL}</button>` +
      `<button type="button" class="rem-pill rem-before"></button>`;
    const $r = c => row.querySelector(c);
    const TIMES = [['', 'No time'], ['all', 'All day']];
    for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m += 15) TIMES.push([`${pad2(h)}:${pad2(m)}`, `${pad2(h)}:${pad2(m)}`]);
    const paint = () => {
      // Repeat needs a date or a time; how often needs a date (a time alone repeats daily).
      // An alert needs a time (or All day).
      if (!v.date && !v.time) v.repeat = null;
      if (!v.date && v.time) v.repeat = 'daily'; // a time alone always repeats daily
      if (!v.date && v.repeat) { v.repeat = 'daily'; every = 'daily'; }
      if (!v.time) v.alert = null;
      row.classList.toggle('can-repeat', !!(v.date || v.time));
      row.classList.toggle('can-every', !!v.date);
      row.classList.toggle('can-alert', !!v.time);
      $r('.rem-date').textContent = v.date ? dayLabel(v.date) : 'Date';
      $r('.rem-date').classList.toggle('set', !!v.date);
      $r('.rem-time').textContent = v.time === 'all' ? 'All day' : v.time || 'Time';
      $r('.rem-time').classList.toggle('set', !!v.time);
      $r('.rem-every').textContent = REPEATS.find(r => r[0] === every)[1];
      $r('.rem-before').textContent = ALERTS.find(a => a[0] === before)[1];
      row.classList.toggle('repeat-on', !!v.repeat);
      row.classList.toggle('alert-on', v.alert != null);
      $r('.rem-repeat').classList.toggle('on', !!v.repeat);
      $r('.rem-alert').classList.toggle('on', v.alert != null);
    };
    row.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('rem-date')) picker.calendar(b, v.date, d => {
        // Time first, then a date: it's a one-off now, so repeat switches off.
        if (d && !v.date && v.time) v.repeat = null;
        v.date = d; paint();
      });
      else if (b.classList.contains('rem-time')) {
        const items = TIMES.some(t => t[0] === v.time) || !v.time ? TIMES : [...TIMES, [v.time, v.time]];
        picker.menu(b, items, v.time || '', t => { v.time = t || null; paint(); }, `${pad2(new Date().getHours())}:00`);
      }
      else if (b.classList.contains('rem-every')) picker.menu(b, REPEATS, every, r => { every = r; v.repeat = r; paint(); });
      else if (b.classList.contains('rem-before')) picker.menu(b, ALERTS, before, a => { before = a; v.alert = a; paint(); });
      else if (b.classList.contains('rem-repeat')) {
        picker.close();
        if (!v.date && v.time) { // can't be turned off: a time alone must repeat
          // Played on top of the button's own style, so it eases back to blue without replaying its pop-in.
          const red = 'var(--danger)', tint = 'color-mix(in srgb, var(--danger) 14%, transparent)';
          if (b._deny) b._deny.cancel();
          b._deny = b.animate([
            { color: red, background: tint, transform: 'none', offset: 0 },
            { color: red, background: tint, transform: 'translateX(-3px) rotate(-7deg)', offset: .12 },
            { color: red, background: tint, transform: 'translateX(3px) rotate(6deg)', offset: .26 },
            { color: red, background: tint, transform: 'translateX(-2px) rotate(-4deg)', offset: .4 },
            { color: red, background: tint, transform: 'translateX(1px) rotate(2deg)', offset: .54 },
            { color: red, background: tint, transform: 'none', offset: .64 }
          ], { duration: 700, easing: 'ease-out' });
          return;
        }
        v.repeat = v.repeat ? null : every; paint();
      }
      else if (b.classList.contains('rem-alert')) {
        v.alert = v.alert != null ? null : before; picker.close(); paint();
        // Just the bell swings, as if it's ringing.
        b.firstElementChild.animate([
          { transform: 'rotate(0)' }, { transform: 'rotate(16deg)', offset: .15 }, { transform: 'rotate(-13deg)', offset: .32 },
          { transform: 'rotate(9deg)', offset: .5 }, { transform: 'rotate(-5deg)', offset: .68 }, { transform: 'rotate(2deg)', offset: .84 },
          { transform: 'rotate(0)' }
        ], { duration: 650, easing: 'ease-out' });
      }
    });
    paint();
    row.readRem = () => {
      const r = { date: v.date || null, time: v.time || null, repeat: v.repeat || null, alert: v.alert != null ? v.alert : null };
      if (!r.date && r.time && !r.repeat) r.date = isoDay(new Date()); // a one-off time with no date means today
      if (v.doneDay && !r.date) r.doneDay = v.doneDay;
      return r;
    };
    row.reset = () => { v = blankRem(); picker.close(); paint(); };
    return row;
  }
  // Keep `ack` only while it still matches the same due time.
  function setRem(task, r) {
    const old = task.rem || {};
    task.rem = { ...r };
    if (old.ack != null && old.ack === dueAt(task.rem)) task.rem.ack = old.ack;
  }
  // A repeating reminder that's ticked off moves on to its next time instead of leaving.
  function rollRepeat(task) {
    const r = task.rem;
    if (!r.date) { r.doneDay = isoDay(new Date()); delete r.ack; return; }
    const [y, m, d] = r.date.split('-').map(Number);
    let day = new Date(y, m - 1, d);
    const step = () => {
      if (r.repeat === 'daily') day.setDate(day.getDate() + 1);
      else if (r.repeat === 'weekly') day.setDate(day.getDate() + 7);
      else { const want = day.getDate(); day = new Date(day.getFullYear(), day.getMonth() + 1, 1); day.setDate(Math.min(want, new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate())); }
    };
    do step(); while (dueAt({ ...r, date: isoDay(day) }) <= Date.now());
    r.date = isoDay(day);
    delete r.ack;
  }
  // Red dots: on each reminder whose alert time has come, and on the Reminders icon.
  function checkAlerts() {
    let any = false;
    state.lists.forEach(l => l.tasks.forEach(t => {
      const on = isAlerting(t);
      if (on) any = true;
      const li = board.querySelector(`.task[data-id="${CSS.escape(t.id)}"]`);
      if (li && li.classList.contains('alerting') !== on) li.classList.toggle('alerting', on);
    }));
    document.querySelectorAll('.nav-item[data-page="reminders"], .tab[data-page="reminders"]').forEach(b => b.classList.toggle('alerting', any));
  }
  setInterval(checkAlerts, 15000);
  // A reminder's red dot can be popped: it swells as the mouse nears it, and a click pops it away.
  const DOT_REACH = 20;
  const dotHit = (li, x, y) => {
    const r = li.getBoundingClientRect(); // the dot sits 7px in from the top right corner, 8px wide
    return Math.hypot(x - (r.right - 11), y - (r.top + 11)) <= DOT_REACH;
  };
  // Burst a popped dot into a few tiny droplets that fly out and fall away.
  function splat(x, y) {
    if (reducedMotion) return;
    const n = 9, colour = getComputedStyle(document.documentElement).getPropertyValue('--danger');
    for (let i = 0; i < n; i++) {
      const d = document.createElement('div'), size = 2 + Math.random() * 2.2;
      const ang = (i / n) * Math.PI * 2 + (Math.random() - .5) * .6, dist = 9 + Math.random() * 9;
      const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
      d.style.cssText = `position:fixed;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;border-radius:50%;background:${colour};pointer-events:none;z-index:200`;
      document.body.appendChild(d);
      d.animate([
        { transform: 'translate(0,0) scale(1.4)', opacity: 1 },
        { transform: `translate(${dx * .8}px,${dy * .8}px) scale(1)`, opacity: 1, offset: .45 },
        { transform: `translate(${dx}px,${dy + 5}px) scale(.4)`, opacity: 0 }
      ], { duration: 340 + Math.random() * 80, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.then(() => d.remove(), () => d.remove());
    }
  }
  let dotNear = null;
  addEventListener('pointermove', e => {
    let hit = null;
    if (!pdrag) for (const li of board.querySelectorAll('.task.alerting:not(.dot-pop)')) if (dotHit(li, e.clientX, e.clientY)) { hit = li; break; }
    if (hit === dotNear) return;
    if (dotNear) dotNear.classList.remove('dot-near');
    dotNear = hit;
    if (hit) hit.classList.add('dot-near');
  }, { passive: true });
  board.addEventListener('pointerdown', e => {
    const li = e.target.closest && e.target.closest('.task.alerting:not(.dot-pop)');
    if (!li || e.button !== 0 || !dotHit(li, e.clientX, e.clientY)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
    const loc = taskLoc(li.dataset.id);
    if (!loc || !loc.task.rem) return;
    loc.task.rem.ack = dueAt(loc.task.rem);
    save();
    li.classList.remove('dot-near'); if (dotNear === li) dotNear = null;
    li.classList.add('dot-pop');
    const r = li.getBoundingClientRect();
    setTimeout(() => splat(r.right - 11, r.top + 11), ms(80));
    setTimeout(() => { li.classList.remove('dot-pop'); checkAlerts(); }, ms(120));
  }, true);
  // Sort a list's reminders by time left (no date last).
  function sortList(listId) {
    const list = listById(listId), ul = ulFor(listId);
    if (!list || !ul) return;
    const before = [...ul.children].map(li => li.dataset.id);
    const open = list.tasks.filter(t => !t.done);
    const key = t => dueAt(t.rem) ?? Infinity;
    const sorted = [...open].sort((a, b) => key(a) - key(b));
    if (sorted.every((t, i) => t === open[i])) { ul.querySelectorAll('.task').forEach(li => jiggle(li, 'y', .3)); return; }
    const lis = [...ul.children];
    flip(lis, () => sorted.forEach(t => { const li = ul.querySelector(`.task[data-id="${CSS.escape(t.id)}"]`); if (li) ul.appendChild(li); }), FLIP_MS + 120, BOUNCE);
    syncOrder([listId]);
    pushUndo({ order: { [listId]: before }, task: null });
  }

  // ---- Moving a task to Reminders (or back) by dropping it on the sidebar icon.
  const convert = (() => {
    let near = null;
    const targetPage = () => boardKind === 'task' ? 'reminders' : 'tasks';
    const item = () => document.querySelector(`.nav-item[data-page="${targetPage()}"]`);
    const centre = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    function track(x, y) {
      const it = item();
      if (!it || shell.classList.contains('narrow')) return false;
      const c = centre(it), dist = Math.hypot(x - c.x, y - c.y);
      const k = clamp(1 - (dist - 30) / 170, 0, 1);
      const over = dist < 46;
      if (it !== near) { reset(); near = it; }
      it.classList.toggle('drop-near', k > 0);
      shell.classList.toggle('nav-drop', k > 0);
      it.classList.toggle('drop-over', over);
      it.firstElementChild.style.transform = k > 0 ? `scale(${(1 + k * .55).toFixed(3)})` : '';
      return over;
    }
    function reset() {
      if (!near) return;
      near.classList.remove('drop-near', 'drop-over');
      shell.classList.remove('nav-drop');
      near.firstElementChild.style.transform = '';
      near = null;
    }
    const isOver = (x, y) => { const it = item(); return !!it && !shell.classList.contains('narrow') && Math.hypot(x - centre(it).x, y - centre(it).y) < 46; };
    // The dragged copy shrinks into the icon; the icon gives a little bounce.
    function drop(d) {
      const it = item(), toKind = boardKind === 'task' ? 'reminder' : 'task';
      landing = true;
      cancelAnimationFrame(d.raf);
      reset();
      const c = centre(it);
      d.ghost.getAnimations().forEach(a => a.cancel());
      d.ghost.style.filter = '';
      const cx = d.px + d.w / 2, cy = d.py + d.h / 2;
      d.ghost.animate([
        { transform: `translate(${d.px}px, ${d.py}px) scale(1)`, opacity: 1 },
        { transform: `translate(${d.px + (c.x - cx)}px, ${d.py + (c.y - cy)}px) scale(.08)`, opacity: 0 },
      ], { duration: ms(420), easing: 'cubic-bezier(.55,0,.75,.4)', fill: 'forwards' }).finished.then(() => {
        d.ghost.remove();
        landing = false;
        it.firstElementChild.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(.92)', offset: .5 }, { transform: 'scale(1)' }], { duration: ms(420), easing: EASE_OUT });
      }, () => { d.ghost.remove(); landing = false; });
      const loc = taskLoc(d.el.dataset.id);
      if (loc) {
        const { list, task } = loc, index = list.tasks.indexOf(task);
        const name = toKind === 'reminder' ? 'Converted tasks' : 'Converted reminders';
        let target = state.lists.find(l => l.kind === toKind && l.name === name && (l.auto || !l.hidden)), created = false;
        if (!target) { target = { id: uid(), name, kind: toKind, tasks: [], auto: true }; state.lists.push(target); created = true; }
        delete target.hidden;
        const oldRem = task.rem;
        list.tasks.splice(index, 1);
        if (toKind === 'reminder') task.rem = blankRem(); else delete task.rem;
        target.tasks.push(task);
        save();
        pushUndo({ kind: 'convert', taskId: task.id, fromListId: list.id, index, rem: oldRem, toListId: target.id, created });
      }
      const placeholder = d.el;
      collapse(placeholder, { hidden: true }).then(() => { placeholder.remove(); updateMeta(); });
      checkAlerts();
    }
    function undo(entry) {
      const to = listById(entry.toListId), from = listById(entry.fromListId);
      const task = to && to.tasks.find(t => t.id === entry.taskId);
      if (!task || !from) return;
      to.tasks.splice(to.tasks.indexOf(task), 1);
      if (entry.created && !to.tasks.length) state.lists.splice(state.lists.indexOf(to), 1);
      if (entry.rem) task.rem = entry.rem; else delete task.rem;
      from.tasks.splice(Math.min(entry.index, from.tasks.length), 0, task);
      save();
      renderBoard(false);
      const li = board.querySelector(`.task[data-id="${CSS.escape(task.id)}"]`);
      if (li) { animateIn(li); glowRestored(li); }
      checkAlerts();
    }
    return { track, reset, isOver, drop, undo };
  })();

  // ===================== Task pictures =====================
  // Paste a picture (Ctrl+V, under 2MB) while editing or hovering a task and it shows
  // under the task's text, cropped to the task's width. Click it to enlarge; click again
  // (or anywhere) to put it back. The desktop app keeps pictures as files next to the
  // data file (src/main/images.js); the browser preview keeps them in IndexedDB.
  const pics = (() => {
    const MAX = 2 * 1024 * 1024, THUMB_W = 900, THUMB_RATIO = .7;
    const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
    const urls = new Map();
    const fileName = (img, thumb) => thumb && img.thumb ? `${img.id}.thumb.webp` : `${img.id}.${img.ext}`;
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('planner-images', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const idb = (mode, fn) => db().then(d => new Promise((res, rej) => {
      const tx = d.transaction('files', mode), req = fn(tx.objectStore('files'));
      tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error);
    }));

    // Point an <img> at a stored picture (the smaller copy when `thumb`).
    function show(el, img, thumb) {
      const n = fileName(img, thumb);
      if (desktop) { el.src = 'planner-img://img/' + n; return; }
      if (urls.has(n)) { el.src = urls.get(n); return; }
      idb('readonly', s => s.get(n)).then(blob => {
        if (!blob) return;
        if (!urls.has(n)) urls.set(n, URL.createObjectURL(blob));
        el.src = urls.get(n);
      }).catch(() => {});
    }
    const imageFrom = data => {
      for (const item of (data && data.items) || []) if (item.kind === 'file' && TYPES[item.type]) return item.getAsFile();
      return null;
    };

    // Store a pasted file. Big pictures also get a small copy (the middle band the task shows).
    async function add(file) {
      const ext = TYPES[file.type];
      if (!ext || file.size > MAX) return null;
      const bmp = await createImageBitmap(file).catch(() => null);
      if (!bmp) return null;
      const id = uid().replace(/[^a-z0-9]/g, '');
      const meta = { id, ext, w: bmp.width, h: bmp.height, thumb: false };
      let thumb = null;
      if (ext !== 'gif' && (bmp.width > THUMB_W || file.size > 200 * 1024)) {
        const w = Math.min(THUMB_W, bmp.width), scale = w / bmp.width;
        const h = Math.min(Math.round(bmp.height * scale), Math.round(w * THUMB_RATIO));
        const sh = h / scale, sy = (bmp.height - sh) / 2;
        const c = new OffscreenCanvas(w, h);
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(bmp, 0, sy, bmp.width, sh, 0, 0, w, h);
        thumb = await c.convertToBlob({ type: 'image/webp', quality: .88 }).catch(() => null);
        meta.thumb = !!thumb;
      }
      bmp.close();
      try {
        if (desktop) {
          await desktop.saveImage(id, ext, new Uint8Array(await file.arrayBuffer()), thumb ? new Uint8Array(await thumb.arrayBuffer()) : null);
        } else {
          urls.set(fileName(meta, false), URL.createObjectURL(file));
          if (thumb) urls.set(fileName(meta, true), URL.createObjectURL(thumb));
          await idb('readwrite', s => { s.put(file, fileName(meta, false)); if (thumb) s.put(thumb, fileName(meta, true)); });
        }
      } catch (e) { console.warn('[Planner] picture not saved', e); return null; }
      return meta;
    }

    // Pictures no task uses (and Ctrl+Z can't bring back) are deleted.
    function keepIds() {
      const ids = new Set(), seen = new Set();
      const walk = (v, depth) => {
        if (!v || typeof v !== 'object' || depth > 6 || seen.has(v) || v instanceof Node) return;
        seen.add(v);
        if (v.image && typeof v.image.id === 'string') ids.add(v.image.id);
        for (const k in v) walk(v[k], depth + 1);
      };
      state.lists.forEach(l => l.tasks.forEach(t => t.image && ids.add(t.image.id)));
      walk(undoStack, 0);
      return [...ids];
    }
    let pruneTimer = 0;
    function prune() {
      clearTimeout(pruneTimer);
      pruneTimer = setTimeout(async () => {
        const keep = new Set(keepIds());
        try {
          if (desktop) { if (desktop.pruneImages) await desktop.pruneImages([...keep]); return; }
          const names = await idb('readonly', s => s.getAllKeys());
          const gone = (names || []).filter(n => !keep.has(n.split('.')[0]));
          if (gone.length) await idb('readwrite', s => gone.forEach(n => { s.delete(n); if (urls.has(n)) { URL.revokeObjectURL(urls.get(n)); urls.delete(n); } }));
        } catch (e) { console.warn('[Planner] picture clean-up failed', e); }
      }, 4000);
    }

    // The picture strip on a task row.
    function el(img) {
      const p = document.createElement('img');
      p.className = 'pic';
      p.alt = '';
      p.draggable = false;
      p.decoding = 'async';
      show(p, img, true);
      return p;
    }

    // Paste onto the task being edited, or the one under the pointer.
    document.addEventListener('paste', async e => {
      const file = imageFrom(e.clipboardData);
      if (!file) return;
      const a = document.activeElement;
      if (a && a.closest && a.closest('.note-editor')) return;
      // In a list's new-task box: a new task with the picture (and any words typed so far).
      const form = a && a.closest && a.closest('.composer');
      if (form) {
        e.preventDefault();
        if (file.size > MAX) { jiggle(form, 'x'); return; }
        const meta = await add(file);
        if (!meta) return;
        const input = form.querySelector('input');
        const title = input.value.replace(/\s+/g, ' ').trim();
        input.value = '';
        form.classList.remove('has-text');
        addTask(form.closest('.panel').dataset.list, title, meta);
        return;
      }
      const li = (a && a.closest && a.closest('.task')) || document.querySelector('.task:hover');
      if (!li || li.classList.contains('leaving') || !taskLoc(li.dataset.id)) return;
      e.preventDefault();
      if (file.size > MAX) { jiggle(li, 'x'); return; }
      const meta = await add(file);
      const loc = taskLoc(li.dataset.id);
      if (!meta || !loc) return;
      loc.task.image = meta;
      save();
      if (li.isConnected) attach(li, meta);
    }, true);

    // Grow the row smoothly to make room, then fade the picture in.
    async function attach(li, meta) {
      const pic = el(meta);
      try { await pic.decode(); } catch (e) {}
      const from = li.offsetHeight;
      li.querySelector('.pic')?.remove();
      li.querySelector('.pic-x')?.remove();
      li.classList.add('has-pic');
      li.append(pic, closeBtn());
      const to = li.offsetHeight;
      li.style.overflow = 'hidden';
      li.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: ms(420), easing: EASE_OUT })
        .finished.then(() => { li.style.overflow = ''; }, () => {});
      pic.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: ms(420), delay: ms(80), easing: EASE_OUT, fill: 'backwards' });
    }

    // ---- Enlarged view: the picture lifts out of its task into the middle of the window.
    let view = null;
    const MARGIN = 56;
    function bigRect(meta) {
      const W = innerWidth - MARGIN * 2, H = innerHeight - MARGIN * 2;
      const s = Math.min(W / meta.w, H / meta.h, 2);
      const w = meta.w * s, h = meta.h * s;
      return { left: (innerWidth - w) / 2, top: (innerHeight - h) / 2, width: w, height: h };
    }
    const frame = (r, radius) => ({ left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', borderRadius: radius });
    async function open(pic) {
      if (view) return;
      const li = pic.closest('.task'), loc = li && taskLoc(li.dataset.id);
      if (!loc || !loc.task.image) return;
      const meta = loc.task.image;
      const box = document.createElement('div');
      box.className = 'pic-view';
      const img = document.createElement('img');
      img.alt = ''; img.draggable = false;
      img.src = pic.currentSrc || pic.src;   // the small copy shows at once…
      box.appendChild(img);
      const r = pic.getBoundingClientRect(), radius = getComputedStyle(pic).borderRadius;
      Object.assign(box.style, frame(r, radius));
      document.body.appendChild(box);
      view = { box, pic, meta, radius };
      pic.style.visibility = 'hidden';
      const full = new Image();             // …then the full picture swaps in
      full.onload = () => { if (view && view.box === box) img.src = full.src; };
      show(full, meta, false);
      view.anim = box.animate([{ ...frame(r, radius), boxShadow: '0 0 0 rgba(0,0,0,0)' }, { ...frame(bigRect(meta), '16px'), boxShadow: '0 24px 70px rgba(0,0,0,.22)' }],
        { duration: ms(520), easing: EASE_OUT, fill: 'forwards' });
    }
    function close() {
      if (!view) return;
      const { box, pic, radius } = view;
      view = null;
      const cur = box.getBoundingClientRect();
      box.getAnimations().forEach(a => a.cancel());
      Object.assign(box.style, frame(cur, getComputedStyle(box).borderRadius));
      box.classList.add('closing');
      const home = pic.isConnected && pic.getBoundingClientRect();
      const done = () => { box.remove(); pic.style.visibility = ''; };
      if (!home || !home.width) {
        box.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: ms(220), fill: 'forwards' }).finished.then(done, done);
        return;
      }
      box.animate([{ ...frame(cur, '16px'), boxShadow: '0 24px 70px rgba(0,0,0,.22)' }, { ...frame(home, radius), boxShadow: '0 0 0 rgba(0,0,0,0)' }],
        { duration: ms(440), easing: EASE_OUT, fill: 'forwards' }).finished.then(done, done);
    }
    // While enlarged, the first click anywhere only puts it back.
    addEventListener('pointerdown', e => {
      if (!view || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      close();
      addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
    }, true);
    addEventListener('keydown', e => { if (view && e.key === 'Escape') { e.stopPropagation(); close(); } }, true);
    addEventListener('resize', () => { if (view && view.anim) { const r = bigRect(view.meta); Object.assign(view.box.style, frame(r, '16px')); view.anim.cancel(); view.box.style.boxShadow = '0 24px 70px rgba(0,0,0,.22)'; } });

    const closeBtn = () => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pic-x'; b.setAttribute('aria-label', 'Remove picture'); b.tabIndex = -1;
      b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 8l8 8M16 8l-8 8"/></svg>';
      return b;
    };
    // Take the picture off a task (Ctrl+Z puts it back): the row shrinks smoothly.
    function remove(li) {
      const loc = taskLoc(li.dataset.id), pic = li.querySelector('.pic');
      if (!loc || !loc.task.image || !pic) return;
      pushUndo({ kind: 'image', task: loc.task.id, image: loc.task.image });
      delete loc.task.image;
      save();
      const from = li.offsetHeight;
      const ghost = pic.cloneNode(true), r = pic.getBoundingClientRect(), lr = li.getBoundingClientRect();
      li.querySelector('.pic-x')?.remove();
      pic.remove();
      li.classList.remove('has-pic');
      const to = li.offsetHeight;
      Object.assign(ghost.style, { position: 'absolute', left: r.left - lr.left + 'px', top: r.top - lr.top + 'px', width: r.width + 'px', height: r.height + 'px', margin: 0, pointerEvents: 'none' });
      li.appendChild(ghost);
      li.style.overflow = 'hidden';
      ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94)' }], { duration: ms(260), easing: EASE_OUT, fill: 'forwards' });
      li.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: ms(380), easing: EASE_IN_OUT })
        .finished.then(() => { ghost.remove(); li.style.overflow = ''; }, () => { ghost.remove(); li.style.overflow = ''; });
    }
    function restore(entry) {
      const loc = taskLoc(entry.task);
      if (!loc) return;
      loc.task.image = entry.image;
      save();
      const li = document.querySelector(`.task[data-id="${CSS.escape(entry.task)}"]:not(.panel-ghost)`);
      if (li) attach(li, entry.image);
    }
    return { el, closeBtn, open, prune, remove, restore, isOpen: () => !!view };
  })();

  // ===================== Notes =====================
  // Rounded page tabs over a simple editor (bold, italics, bullet points). Click a tab to
  // open it, click the open tab's name to rename it, + adds a page. Tabs drag like lists:
  // pull, pop, slide into place; drop one on the bin to delete it (Ctrl+Z brings it back).
  const noteTabs = $('noteTabs'), noteAdd = $('noteAdd'), noteSheet = $('noteSheet');
  const noteEditor = $('noteEditor'), noteTools = $('noteTools');
  const noteById = id => state.notes.find(n => n.id === id);
  const noteTab = id => noteTabs.querySelector(`.note-tab[data-id="${CSS.escape(id)}"]`);
  const noteOrder = () => [...noteTabs.querySelectorAll('.note-tab')].map(t => t.dataset.id);
  let noteSaveTimer = 0;

  function noteTabEl(note) {
    const t = document.createElement('div');
    t.className = 'note-tab' + (note.id === state.activeNoteId ? ' active' : '');
    t.dataset.id = note.id;
    t.innerHTML = '<span class="name"></span>';
    t.querySelector('.name').textContent = note.title;
    return t;
  }
  function flushNote() {
    if (!noteSaveTimer) return;
    clearTimeout(noteSaveTimer);
    noteSaveTimer = 0;
    save();
  }
  function showNote(animate) {
    emoji.close();
    const note = noteById(state.activeNoteId);
    noteSheet.classList.toggle('empty', !note);
    noteTabs.querySelectorAll('.note-tab').forEach(t => t.classList.toggle('active', t.dataset.id === state.activeNoteId));
    closePops();
    hlMode = false; hlArmed = false;
    noteEditor.innerHTML = note ? note.html : '';
    applyBaseSize();
    if (animate && note) noteEditor.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
      { duration: ms(260), easing: EASE_OUT });
    updateTools();
  }
  function openNote(id) {
    if (id === state.activeNoteId) return;
    flushNote();
    state.activeNoteId = id;
    save();
    showNote(true);
    noteTab(id)?.scrollIntoView({ inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
  }
  function renameNote(id) {
    const tab = noteTab(id);
    if (!tab) return;
    editText(tab.querySelector('.name'), { onCommit: text => { const n = noteById(id); if (n) { n.title = text; save(); } } });
  }
  function addNote() {
    flushNote();
    const used = new Set(state.notes.map(n => n.title));
    let i = state.notes.length + 1;
    while (used.has('Note ' + i)) i++;
    const note = { id: uid(), title: 'Note ' + i, html: '' };
    state.notes.push(note);
    state.activeNoteId = note.id;
    save();
    const tab = noteTabEl(note);
    flip([noteAdd], () => noteTabs.insertBefore(tab, noteAdd));
    growTab(tab);
    showNote(true);
    tab.scrollIntoView({ inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
    requestAnimationFrame(() => renameNote(note.id));
  }
  function growTab(tab) {
    tab.animate([{ opacity: 0, transform: 'translateY(10px) scale(.9)' }, { opacity: 1, transform: 'translateY(-1px) scale(1.03)', offset: .6 }, { opacity: 1, transform: 'none' }],
      { duration: ms(PANEL_IN_MS), easing: EASE_OUT });
  }
  // Lets a tab's space close up (or open) smoothly; the tabs beside it glide over.
  function squeezeTab(tab, closing) {
    const w = tab.offsetWidth, cs = getComputedStyle(tab);
    const open = { width: w + 'px', paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight, marginRight: '0px' };
    const shut = { width: '0px', paddingLeft: '0px', paddingRight: '0px', marginRight: '-4px' };
    tab.style.overflow = 'hidden';
    return tab.animate(closing ? [{ ...open, opacity: 0 }, { ...shut, opacity: 0 }] : [{ ...shut, opacity: 0 }, { ...open, opacity: 0, offset: .4 }, { ...open, opacity: 1 }],
      { duration: ms(closing ? PANEL_OUT_MS : PANEL_IN_MS + 80), easing: EASE_IN_OUT }).finished.catch(() => {})
      .then(() => { tab.style.overflow = ''; });
  }
  function deleteNote(id) {
    flushNote();
    const index = state.notes.findIndex(n => n.id === id);
    if (index < 0) return;
    const [note] = state.notes.splice(index, 1);
    const wasActive = state.activeNoteId === id;
    pushUndo({ kind: 'deleteNote', index, note, wasActive });
    if (wasActive) {
      const next = state.notes[Math.min(index, state.notes.length - 1)];
      state.activeNoteId = next ? next.id : null;
    }
    save();
    const tab = noteTab(id);
    if (tab) squeezeTab(tab, true).then(() => tab.remove());
    if (wasActive) showNote(true);
  }
  function restoreNote({ index, note, wasActive }) {
    flushNote();
    index = Math.min(index, state.notes.length);
    state.notes.splice(index, 0, note);
    if (wasActive || !state.activeNoteId) state.activeNoteId = note.id;
    save();
    const tab = noteTabEl(note);
    noteTabs.insertBefore(tab, noteTabs.querySelectorAll('.note-tab')[index] || noteAdd);
    squeezeTab(tab, false);
    showNote(wasActive);
    glowRestored(tab);
    tab.scrollIntoView({ inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
  }
  function reorderNotes(order) {
    const moved = flip([...noteTabs.children], () => order.forEach(id => { const t = noteTab(id); if (t) noteTabs.insertBefore(t, noteAdd); }), PANEL_SHIFT_MS, BOUNCE);
    moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x', .6), ms(PANEL_SHIFT_MS * .45)));
    const now = noteOrder();
    state.notes.sort((a, b) => now.indexOf(a.id) - now.indexOf(b.id));
    save();
  }
  // While a tab is being dragged, the gap follows the pointer along the row.
  function shiftNoteTab(d) {
    const others = [...noteTabs.querySelectorAll('.note-tab')].filter(t => t !== d.el);
    const before = others.find(t => { const r = t.getBoundingClientRect(); return d.x < r.left + r.width / 2; }) || noteAdd;
    if (d.el.nextElementSibling === before) return;
    const moved = flip([...noteTabs.children].filter(t => t !== d.el), () => noteTabs.insertBefore(d.el, before), PANEL_SHIFT_MS, BOUNCE);
    moved.forEach(el => setTimeout(() => el.isConnected && jiggle(el, 'x', .6), ms(PANEL_SHIFT_MS * .45)));
  }
  function renderNotes() {
    noteTabs.querySelectorAll('.note-tab').forEach(t => t.remove());
    state.notes.forEach(n => noteTabs.insertBefore(noteTabEl(n), noteAdd));
    showNote(false);
  }

  // ---- Toolbar: [Type] B I [size] | emoji highlight code | bullets link
  const typePop = $('typePop'), linkPop = $('linkPop'), linkInput = $('linkInput'), sizeInput = $('noteSize');
  const SIZE_MIN = 8, SIZE_MAX = 48;
  const normalSize = () => state.ui.noteSizes.normal;
  let savedRange = null;
  const inEditor = n => !!n && noteEditor.contains(n);
  const selRange = () => { const s = getSelection(); return s.rangeCount && inEditor(s.anchorNode) ? s.getRangeAt(0) : null; };
  const upTo = (node, sel) => { const el = node && (node.nodeType === 1 ? node : node.parentElement); const hit = el && el.closest(sel); return hit && noteEditor.contains(hit) && hit !== noteEditor ? hit : null; };
  const caretEl = () => { const r = selRange(); return r ? upTo(r.startContainer, '*') : null; };
  function restoreRange() {
    noteEditor.focus();
    if (!savedRange) return;
    const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange);
  }
  function noteChanged() { noteEditor.dispatchEvent(new Event('input')); updateTools(); }
  function applyBaseSize() {
    const note = noteById(state.activeNoteId);
    if (note && note.fontSize) noteEditor.style.setProperty('--note-size', note.fontSize + 'px');
    else noteEditor.style.removeProperty('--note-size');
  }
  const sizeHere = () => Math.round(parseFloat(getComputedStyle(caretEl() || noteEditor).fontSize));

  // Formatting buttons light up for whatever is under the cursor.
  function updateTools() {
    const r = selRange(), at = r && r.startContainer;
    noteTools.querySelectorAll('button[data-cmd]').forEach(b => {
      const c = b.dataset.cmd;
      let on = false;
      if (at) {
        if (c === 'type') on = !!upTo(at, 'h1,h2');
        else if (c === 'highlight') on = highlightOn();
        else if (c === 'code') on = !!upTo(at, 'pre');
        else if (c === 'link') on = !!upTo(at, 'a');
        else if (['bold', 'italic', 'insertUnorderedList'].includes(c) && !upTo(at, 'pre')) try { on = document.queryCommandState(c); } catch (e) {}
      }
      b.classList.toggle('on', on);
    });
    if (document.activeElement !== sizeInput) sizeInput.value = state.activeNoteId ? sizeHere() : '';
  }

  // Small popovers (text style, link) sit under their button.
  const pops = [typePop, linkPop];
  function openPop(pop, btn) {
    closePops(); emoji.close();
    pop.style.left = Math.max(10, btn.offsetLeft - 6) + 'px';
    pop.style.top = btn.offsetTop + btn.offsetHeight + 8 + 'px';
    pop.classList.add('open');
  }
  function closePops() { pops.forEach(p => p.classList.remove('open')); }
  addEventListener('pointerdown', e => {
    if (pops.some(p => p.classList.contains('open')) && !e.target.closest('.tool-pop, [data-cmd="type"], [data-cmd="link"]')) closePops();
  }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && pops.some(p => p.classList.contains('open'))) { closePops(); restoreRange(); } });
  typePop.addEventListener('pointerdown', e => e.preventDefault());
  typePop.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    restoreRange();
    setBlock(b.dataset.block.toLowerCase());
    closePops();
  });

  // Text size: with text selected it sizes that text; otherwise the whole page.
  function setSize(px) {
    px = clamp(Math.round(px), SIZE_MIN, SIZE_MAX);
    const note = noteById(state.activeNoteId);
    if (!note) return;
    restoreRange();
    const r = selRange();
    if (r && !r.collapsed) {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
      const base = parseFloat(getComputedStyle(noteEditor).getPropertyValue('--note-size')) || normalSize(), made = [];
      noteEditor.querySelectorAll('font[size="7"]').forEach(f => {
        const span = document.createElement('span');
        span.style.fontSize = `calc(var(--note-size) * ${+(px / base).toFixed(4)})`;
        while (f.firstChild) span.appendChild(f.firstChild);
        f.replaceWith(span);
        span.querySelectorAll('span[style*="font-size"]').forEach(s => s.style.removeProperty('font-size'));
        made.push(span);
      });
      if (made.length) { const l = made[made.length - 1], nr = document.createRange(); nr.setStart(made[0], 0); nr.setEnd(l, l.childNodes.length); getSelection().removeAllRanges(); getSelection().addRange(nr); }
    } else {
      note.fontSize = px === normalSize() ? undefined : px;
      if (!note.fontSize) delete note.fontSize;
      applyBaseSize();
    }
    savedRange = selRange() || savedRange;
    noteChanged();
    sizeInput.value = px;
  }
  sizeInput.addEventListener('focus', () => { savedRange = savedRange; sizeInput.select(); });
  sizeInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); const v = parseInt(sizeInput.value, 10); if (v) setSize(v); else updateTools(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setSize((parseInt(sizeInput.value, 10) || normalSize()) + (e.key === 'ArrowUp' ? 1 : -1)); sizeInput.focus(); }
    else if (e.key === 'Escape') restoreRange();
  });
  sizeInput.addEventListener('blur', () => setTimeout(updateTools));

  // Highlight: wraps the selection in a soft marker (Palette > Highlight). Again to remove it.
  const HILITE_TAG = 'rgb(1, 2, 3)';
  // Highlight works like a pen you pick up or put down:
  //  - Text selected: the button highlights it (or clears it if it's all highlighted already),
  //    then the pen goes down, so typing carries on plain.
  //  - Nothing selected: the button picks the pen up / puts it down for what you type next,
  //    wherever you click to type.
  //  - Moving the cursor yourself: the pen is up only when there's highlight on both sides.
  const caretKey = () => { const r = selRange(); return r ? [r.startContainer, r.startOffset] : null; };
  const sameCaret = (a, b) => !!(a && b && a[0] === b[0] && a[1] === b[1]);
  let hlMode = false, hlArmed = false, ownAt = null, applyingHL = false;
  const markOwn = () => { ownAt = caretKey(); };
  // Is every character of the selection already highlighted?
  function fullyMarked(r) {
    const walk = document.createTreeWalker(noteEditor, NodeFilter.SHOW_TEXT);
    let n, any = false;
    while ((n = walk.nextNode())) {
      if (!r.intersectsNode(n)) continue;
      const from = n === r.startContainer ? r.startOffset : 0, to = n === r.endContainer ? r.endOffset : n.length;
      if (to <= from || !n.data.slice(from, to).trim()) continue;
      any = true;
      if (!upTo(n, 'mark')) return false;
    }
    return any;
  }
  // Take the highlight off just the part of a marker inside the range.
  function unmarkPart(m, r) {
    const inner = document.createRange(); inner.selectNodeContents(m);
    if (r.compareBoundaryPoints(Range.START_TO_START, inner) > 0) inner.setStart(r.startContainer, r.startOffset);
    if (r.compareBoundaryPoints(Range.END_TO_END, inner) < 0) inner.setEnd(r.endContainer, r.endOffset);
    const after = document.createRange(); after.selectNodeContents(m); after.setStart(inner.endContainer, inner.endOffset);
    const tail = after.extractContents();
    const mid = inner.extractContents();
    const midNodes = [...mid.childNodes];
    m.after(mid);
    if (tail.textContent) { const m2 = document.createElement('mark'); m2.appendChild(tail); (midNodes[midNodes.length - 1] || m).after(m2); }
    if (!m.textContent) m.remove();
    return midNodes;
  }
  function tidyMarks() {
    noteEditor.querySelectorAll('mark mark').forEach(m => m.replaceWith(...m.childNodes));
    noteEditor.querySelectorAll('mark').forEach(m => {
      if (!m.textContent) { m.remove(); return; }
      let nx = m.nextSibling;
      while (nx && nx.nodeName === 'MARK') { while (nx.firstChild) m.appendChild(nx.firstChild); const d = nx; nx = nx.nextSibling; d.remove(); }
    });
    noteEditor.normalize();
  }
  function toggleHighlight() {
    const r = selRange();
    if (!r) return;
    if (r.collapsed) {
      hlMode = !hlMode;
      hlArmed = true;
      updateTools();
      return;
    }
    const sv = saveSel();
    if (fullyMarked(r)) {
      [...noteEditor.querySelectorAll('mark')].filter(m => r.intersectsNode(m)).forEach(m => unmarkPart(m, r));
    } else {
      applyingHL = true;
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('hiliteColor', false, HILITE_TAG);
      document.execCommand('styleWithCSS', false, false);
      applyingHL = false;
      noteEditor.querySelectorAll('[style*="background-color"]').forEach(x => {
        if (x.style.backgroundColor !== HILITE_TAG) return;
        x.style.removeProperty('background-color');
        const m = document.createElement('mark');
        while (x.firstChild) m.appendChild(x.firstChild);
        if (!x.getAttribute('style')) x.replaceWith(m); else x.appendChild(m);
      });
    }
    tidyMarks();
    hlMode = false; hlArmed = false;
    restoreSel({ start: sv.end, end: sv.end });   // cursor to the end, pen down
    markOwn();
    noteChanged();
  }
  // Is the character at position i (counted like saveSel) highlighted?
  function markedAt(i) {
    if (i < 0) return false;
    const walk = document.createTreeWalker(noteEditor, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walk.nextNode())) { if (i < n.length) return !!upTo(n, 'mark'); i -= n.length; }
    return false;
  }
  // Highlight on both sides of the cursor.
  function insideMark() {
    const sv = saveSel();
    return !!sv && sv.start === sv.end && markedAt(sv.start - 1) && markedAt(sv.start);
  }
  function highlightOn() {
    const r = selRange();
    if (!r) return false;
    return r.collapsed ? hlMode : fullyMarked(r);
  }
  // The cursor moved: by typing (keep the pen as it is), or by you (pen follows the text).
  function caretMoved() {
    if (sameCaret(ownAt, caretKey())) return;
    ownAt = null;
    if (hlArmed) return;
    const r = selRange();
    if (r && r.collapsed) hlMode = insideMark();
  }
  // Typed words go in or out of the highlight to match the pen.
  noteEditor.addEventListener('beforeinput', e => {
    if (e.inputType !== 'insertText' || !e.data || e.isComposing) return;
    const r = selRange();
    if (!r || !r.collapsed || upTo(r.startContainer, 'pre')) return;
    hlArmed = false;
    const inMark = upTo(r.startContainer, 'mark');
    if (hlMode === !!inMark) return;
    e.preventDefault();
    // A space we place ourselves is a hard space, or the browser would hide it (and then
    // slip the cursor back inside the highlight).
    const t = document.createTextNode(e.data.replace(/ /g, '\u00A0'));
    if (hlMode) { const m = document.createElement('mark'); m.appendChild(t); r.insertNode(m); }
    else { r.insertNode(t); const tr = document.createRange(); tr.selectNode(t); unmarkPart(inMark, tr); }
    const nr = document.createRange(); nr.setStart(t, t.length); nr.collapse(true);
    getSelection().removeAllRanges(); getSelection().addRange(nr);
    const sv = saveSel();
    tidyMarks();
    restoreSel(sv);
    noteChanged();
  });
  noteEditor.addEventListener('input', e => {
    if (applyingHL) return;
    // Deleting a highlight leaves the browser wanting to colour the next words (its own
    // copy of the old style). Re-placing the cursor makes it forget, and any copy that
    // slipped through is turned back into a proper highlight or plain text.
    const stray = [...noteEditor.querySelectorAll('span[style*="background-color"], font[style*="background-color"]')];
    if (stray.length) {
      const sv = saveSel();
      stray.forEach(x => {
        x.style.removeProperty('background-color');
        const keep = x.getAttribute('style');
        if (hlMode) { const m = document.createElement('mark'); while (x.firstChild) m.appendChild(x.firstChild); if (keep) x.appendChild(m); else x.replaceWith(m); }
        else if (!keep) x.replaceWith(...x.childNodes);
      });
      tidyMarks();
      restoreSel(sv);
    } else if (e.inputType && e.inputType.startsWith('delete')) {
      const r = selRange();
      if (r) { const c = r.cloneRange(); getSelection().removeAllRanges(); getSelection().addRange(c); }
    }
    markOwn();
  });

  // Code: turns the line(s) into a code block. Lightly coloured as you type
  // (HTML when it starts with "<", otherwise C# / JavaScript).
  // Selection as character positions, so it survives lines being rebuilt.
  function saveSel() {
    const r = selRange();
    if (!r) return null;
    const at = (node, off) => { const x = document.createRange(); x.selectNodeContents(noteEditor); x.setEnd(node, off); return x.toString().length; };
    return { start: at(r.startContainer, r.startOffset), end: at(r.endContainer, r.endOffset) };
  }
  function pointAt(pos) {
    const walk = document.createTreeWalker(noteEditor, NodeFilter.SHOW_TEXT);
    let n, last = null;
    while ((n = walk.nextNode())) { if (pos <= n.length) return [n, pos]; pos -= n.length; last = n; }
    return last ? [last, last.length] : [noteEditor, noteEditor.childNodes.length];
  }
  function restoreSel(sv) {
    if (!sv) return;
    const r = document.createRange();
    r.setStart(...pointAt(sv.start)); r.setEnd(...pointAt(sv.end));
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }
  // The top-level lines the selection touches. Loose text at the top level gets its own line first.
  function selectedBlocks() {
    if (!noteEditor.firstChild) { const d = document.createElement('div'); d.appendChild(document.createElement('br')); noteEditor.appendChild(d); const r = document.createRange(); r.setStart(d, 0); getSelection().removeAllRanges(); getSelection().addRange(r); }
    const sv = saveSel();
    let run = [], moved = false;
    const flush = () => { if (!run.length) return; const d = document.createElement('div'); run[0].before(d); run.forEach(n => d.appendChild(n)); run = []; moved = true; };
    for (const n of [...noteEditor.childNodes]) {
      const inline = n.nodeType === 3 || (n.nodeType === 1 && !/^(DIV|P|H1|H2|H3|PRE|UL|OL|BLOCKQUOTE)$/.test(n.nodeName));
      if (!inline) { flush(); continue; }
      run.push(n);
      if (n.nodeName === 'BR') flush();
    }
    flush();
    if (moved) restoreSel(sv);
    const r = selRange();
    if (!r) return [];
    return [...noteEditor.children].filter(b => r.intersectsNode(b));
  }
  // Title / Subtitle / Normal: swaps the line's style (never stacks), and clears sizes set by hand.
  function setBlock(tag) {
    const blocks = selectedBlocks();
    const sv = saveSel();
    for (const b of blocks) {
      if (/^(UL|OL|PRE)$/.test(b.tagName)) continue;
      const nb = document.createElement(tag);
      while (b.firstChild) nb.appendChild(b.firstChild);
      nb.querySelectorAll('h1, h2, h3').forEach(h => h.replaceWith(...h.childNodes));
      nb.querySelectorAll('[style*="font-size"]').forEach(x => { x.style.removeProperty('font-size'); if (!x.getAttribute('style')) x.removeAttribute('style'); });
      nb.querySelectorAll('span:not([class]):not([style])').forEach(x => x.replaceWith(...x.childNodes));
      if (!nb.firstChild) nb.appendChild(document.createElement('br'));
      b.replaceWith(nb);
    }
    restoreSel(sv);
    noteChanged();
  }
  // A line's words, with its line breaks.
  function blockText(el) {
    let out = '';
    const walk = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeName === 'BR') out += '\n';
        else if (c.nodeType === 1) {
          const blk = /^(DIV|P|LI|H1|H2|H3)$/.test(c.nodeName);
          if (blk && out && !out.endsWith('\n')) out += '\n';
          walk(c);
          if (blk && !out.endsWith('\n')) out += '\n';
        }
      }
    };
    walk(el);
    return out.replace(/\n$/, '');
  }
  const preText = pre => pre.textContent.replace(/\n$/, '');
  function toggleCode() {
    const r = selRange();
    if (!r) return;
    const pre = upTo(r.startContainer, 'pre');
    if (pre) {
      const lines = preText(pre).split('\n');
      const frag = document.createDocumentFragment();
      for (const l of lines) { const d = document.createElement('div'); if (l) d.textContent = l; else d.appendChild(document.createElement('br')); frag.appendChild(d); }
      const firstLine = frag.firstChild;
      pre.replaceWith(frag);
      const nr = document.createRange(); nr.selectNodeContents(firstLine); nr.collapse(false);
      getSelection().removeAllRanges(); getSelection().addRange(nr);
    } else {
      // Every selected line goes into one block, one line each.
      const blocks = selectedBlocks();
      if (!blocks.length) return;
      const text = blocks.map(b => b.tagName === 'PRE' ? preText(b) : blockText(b)).join('\n');
      const p = document.createElement('pre');
      p.textContent = text;
      blocks[0].replaceWith(p);
      blocks.slice(1).forEach(b => b.remove());
      const nr = document.createRange(); nr.selectNodeContents(p); nr.collapse(false);
      getSelection().removeAllRanges(); getSelection().addRange(nr);
      colourCode(p);
    }
    noteChanged();
  }

  const KEYWORDS = new Set(('abstract as async await base bool break byte case catch char class const continue decimal default delegate delete do double ' +
    'else enum event explicit export extends false finally fixed float for foreach from function get if implicit import in int interface internal is let ' +
    'lock long namespace new null object of operator out override params private protected public readonly ref return sbyte sealed set short sizeof ' +
    'static string struct super switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while yield undefined').split(' '));
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const tok = (cls, s) => `<span class="${cls}">${esc(s)}</span>`;
  function codeHtml(text) {
    if (/^\s*</.test(text)) {
      return text.replace(/(<!--[\s\S]*?(?:-->|$))|(<\/?[\w-]+)((?:[^>"']|"[^"]*"?|'[^']*'?)*)(>?)|([^<]+|<)/g, (m, com, open, attrs, close, rest) => {
        if (com) return tok('c', com);
        if (rest !== undefined) return esc(rest);
        const a = attrs.replace(/("[^"]*"?|'[^']*'?)|([\w:-]+)|([^"'\w:-]+)/g, (x, str, name, other) =>
          str ? tok('s', str) : name ? tok('a', name) : esc(other));
        return tok('t', open) + a + (close ? tok('t', close) : '');
      });
    }
    return text.replace(/(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d[\d_]*(?:\.\d+)?[fFdDmMlLuU]?\b|\b0x[\da-fA-F]+\b)|([A-Za-z_$][\w$]*)|([\s\S])/g,
      (m, com, str, num, word, other) => com ? tok('c', com) : str ? tok('s', str) : num ? tok('n', num) : word ? (KEYWORDS.has(word) ? tok('k', word) : esc(word)) : esc(other));
  }
  // Rebuild a code block's colours, keeping the cursor where it was.
  function colourCode(pre) {
    const text = pre.textContent;
    const r = selRange();
    let caret = -1;
    if (r && pre.contains(r.startContainer)) { const pr = document.createRange(); pr.selectNodeContents(pre); pr.setEnd(r.startContainer, r.startOffset); caret = pr.toString().length; }
    pre.innerHTML = codeHtml(text) + (text.endsWith('\n') || !text ? '<br>' : '');
    pre.dataset.lines = text.split('\n').map((_, i) => i + 1).join('\n');
    if (caret < 0) return;
    const walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    let n, left = caret, nr = document.createRange();
    nr.setStart(pre, 0);
    while ((n = walk.nextNode())) { if (left <= n.length) { nr.setStart(n, left); break; } left -= n.length; }
    nr.collapse(true);
    getSelection().removeAllRanges(); getSelection().addRange(nr);
  }
  function insertInCode(s) {
    const r = selRange(), pre = r && upTo(r.startContainer, 'pre');
    if (!pre) return;
    r.deleteContents();
    const t = document.createTextNode(s);
    r.insertNode(t);
    const nr = document.createRange(); nr.setStartAfter(t); nr.collapse(true);
    getSelection().removeAllRanges(); getSelection().addRange(nr);
    pre.normalize();
    colourCode(pre);
    noteChanged();
  }
  noteEditor.addEventListener('keydown', e => {
    const r = selRange(), pre = r && upTo(r.startContainer, 'pre');
    if (!pre) {
      // Tab stays in the note: in a bullet list it nests the item (Shift+Tab brings it back),
      // anywhere else it indents at the caret.
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (r && upTo(r.startContainer, 'li')) {
        document.execCommand(e.shiftKey ? 'outdent' : 'indent');
        noteChanged();
      } else if (!e.shiftKey) document.execCommand('insertText', false, '\u00a0\u00a0\u00a0\u00a0');
      return;
    }
    if (e.key === 'Tab') { e.preventDefault(); insertInCode('    '); }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const pr = document.createRange(); pr.selectNodeContents(pre); pr.setEnd(r.startContainer, r.startOffset);
      const before = pr.toString(), text = pre.textContent;
      // Enter on an empty last line leaves the code block.
      if (r.collapsed && before.endsWith('\n') && !text.slice(before.length).trim()) {
        pre.textContent = text.replace(/\n+$/, '');
        colourCode(pre);
        const d = document.createElement('div'); d.appendChild(document.createElement('br'));
        pre.after(d);
        const nr = document.createRange(); nr.setStart(d, 0); nr.collapse(true);
        getSelection().removeAllRanges(); getSelection().addRange(nr);
        noteChanged();
        return;
      }
      const indent = before.slice(before.lastIndexOf('\n') + 1).match(/^[ \t]*/)[0];
      insertInCode('\n' + indent);
    }
  });

  // Link: paste or type an address; Ctrl+click opens it.
  function openLinkPop(btn) {
    const a = selRange() && upTo(selRange().startContainer, 'a');
    linkInput.value = a ? a.getAttribute('href') : '';
    openPop(linkPop, btn);
    setTimeout(() => { linkInput.focus(); linkInput.select(); }, 30);
  }
  linkInput.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    let url = linkInput.value.trim();
    closePops();
    restoreRange();
    const r = selRange();
    const a = r && upTo(r.startContainer, 'a');
    if (!url) { if (a) { const nr = document.createRange(); nr.selectNode(a); getSelection().removeAllRanges(); getSelection().addRange(nr); document.execCommand('unlink'); } noteChanged(); return; }
    if (!/^[a-z][\w+.-]*:/i.test(url)) url = (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url) ? 'mailto:' : 'https://') + url;
    if (a) a.setAttribute('href', url);
    else if (r && !r.collapsed) document.execCommand('createLink', false, url);
    else { const ea = document.createElement('a'); ea.href = url; ea.textContent = linkInput.value.trim(); document.execCommand('insertHTML', false, ea.outerHTML + '&nbsp;'); }
    noteChanged();
  });
  noteEditor.addEventListener('click', e => {
    const a = (e.ctrlKey || e.metaKey) && e.target.closest('a');
    if (a && noteEditor.contains(a)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); }
  });
  const ctrlCursor = e => noteEditor.classList.toggle('ctrl', e.ctrlKey || e.metaKey);
  addEventListener('keydown', ctrlCursor);
  addEventListener('keyup', ctrlCursor);
  addEventListener('blur', () => noteEditor.classList.remove('ctrl'));

  noteTools.addEventListener('pointerdown', e => { if (e.target !== sizeInput) e.preventDefault(); }); // keep the cursor in the note
  noteTools.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !state.activeNoteId) return;
    const c = b.dataset.cmd;
    if (c === 'emoji') { closePops(); $('emojiPop').style.left = Math.max(10, b.offsetLeft - 6) + 'px'; emoji.toggle(); return; }
    if (!inEditor(getSelection().anchorNode)) restoreRange();
    if (!inEditor(getSelection().anchorNode)) noteEditor.focus();
    if (c === 'type') { typePop.classList.contains('open') ? closePops() : openPop(typePop, b); return; }
    if (c === 'link') { linkPop.classList.contains('open') ? closePops() : openLinkPop(b); return; }
    closePops();
    if (c === 'smaller' || c === 'bigger') { setSize((parseInt(sizeInput.value, 10) || normalSize()) + (c === 'bigger' ? 1 : -1)); return; }
    if (c === 'highlight') { toggleHighlight(); return; }
    if (c === 'code') { toggleCode(); return; }
    document.execCommand(c);
    noteChanged();
  });
  document.addEventListener('selectionchange', () => {
    if (shell.dataset.page !== 'notes') return;
    const r = selRange();
    if (r) { savedRange = r.cloneRange(); caretMoved(); }
    updateTools();
  });
  noteEditor.addEventListener('input', e => {
    if (!e.isComposing) { const r = selRange(), pre = r && upTo(r.startContainer, 'pre'); if (pre) colourCode(pre); }
  });
  noteEditor.addEventListener('input', () => {
    emoji.expandShortcode();
    const note = noteById(state.activeNoteId);
    if (!note) return;
    note.html = noteEditor.innerHTML;
    clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(flushNote, 400);
  });
  noteEditor.addEventListener('blur', flushNote);
  addEventListener('beforeunload', flushNote);
  // Pasting brings the words, not other apps' styling.
  noteEditor.addEventListener('paste', e => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const r = selRange();
    if (r && upTo(r.startContainer, 'pre')) insertInCode(text.replace(/\r\n?/g, '\n'));
    else document.execCommand('insertText', false, text);
  });
  noteAdd.addEventListener('click', addNote);
  noteTabs.addEventListener('click', e => {
    const tab = e.target.closest('.note-tab');
    if (!tab || tab.querySelector('.name.editing')) return;
    if (tab.dataset.id === state.activeNoteId) renameNote(tab.dataset.id);
    else openNote(tab.dataset.id);
  });
  noteTabs.addEventListener('pointerdown', e => {
    if (e.button !== 0 || swallowing || pdrag) return;
    const tab = e.target.closest('.note-tab');
    if (!tab || tab.querySelector('.name.editing')) return;
    e.preventDefault();
    if (regrab(e, tab)) return;
    pdrag = { kind: 'note', el: tab, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, phase: 'press' };
  });
  // A drag that pops a tab shouldn't also click it.
  noteTabs.addEventListener('click', e => { if (noteTabs.dataset.dragged) { e.stopImmediatePropagation(); delete noteTabs.dataset.dragged; } }, true);
  const notes = { restore: restoreNote, reorder: reorderNotes };

  // ---- Emoji: a picker in the toolbar, and :name: typed in a note turns into the emoji.
  const emoji = (() => {
    const pop = $('emojiPop'), grid = $('emojiGrid');
    const rows = (window.PLANNER_EMOJI || '').split('\n').filter(Boolean).map(r => r.split('\t'));
    const byName = new Map();
    rows.forEach(([e, names]) => names.split(' ').forEach(n => byName.set(n, e)));
    let built = false, saved = null;
    function build() {
      if (built) return;
      built = true;
      const frag = document.createDocumentFragment();
      let cat = rows.length ? rows[0][2] : null;
      for (const [e, names, c] of rows) {
        if (c !== cat) { frag.appendChild(document.createElement('hr')); cat = c; }
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = e; b.title = ':' + names.split(' ')[0] + ':';
        frag.appendChild(b);
      }
      grid.appendChild(frag);
    }
    const isOpen = () => pop.classList.contains('open');
    function open() {
      build();
      const sel = getSelection();
      saved = sel.rangeCount && noteEditor.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      pop.classList.add('open');
    }
    function close() { pop.classList.remove('open'); }
    pop.addEventListener('pointerdown', e => e.preventDefault()); // keep the cursor in the note
    grid.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      noteEditor.focus();
      if (saved) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(saved); }
      document.execCommand('insertText', false, b.textContent);
      saved = getSelection().getRangeAt(0).cloneRange();
      b.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(.85)' }, { transform: 'scale(1.12)' }], { duration: ms(260), easing: EASE_OUT });
    });
    addEventListener('pointerdown', e => { if (isOpen() && !pop.contains(e.target) && !e.target.closest('[data-cmd="emoji"]')) close(); }, true);
    addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) close(); });
    // After typing, if the text just before the cursor is :name: for a known emoji, swap it in.
    function expandShortcode() {
      const sel = getSelection();
      if (!sel.isCollapsed || !sel.rangeCount) return;
      const node = sel.anchorNode, at = sel.anchorOffset;
      if (!node || node.nodeType !== 3) return;
      const m = node.data.slice(0, at).match(/:([a-z0-9_+\-]+):$/i);
      if (!m) return;
      const e = byName.get(m[1].toLowerCase());
      if (!e) return;
      const r = document.createRange();
      r.setStart(node, at - m[0].length); r.setEnd(node, at);
      sel.removeAllRanges(); sel.addRange(r);
      document.execCommand('insertText', false, e);
    }
    return { toggle() { isOpen() ? close() : open(); }, expandShortcode, close };
  })();

  // ===================== Settings: updates =====================
  const checkBtn = $('checkBtn');
  const CHECK_LABEL = 'Check for updates';
  let updateReady = false;
  function setCheck(text, { disabled = false, ready = false } = {}) {
    checkBtn.textContent = text;
    checkBtn.disabled = disabled;
    checkBtn.classList.toggle('ready', ready);
  }
  if (desktop) {
    desktop.info().then(i => { $('versionLabel').textContent = 'Version ' + i.version; });
    let resetTimer = 0;
    desktop.onUpdateStatus(s => {
      clearTimeout(resetTimer);
      if (updateReady && s.status !== 'ready' && s.status !== 'available') return;
      if (s.status === 'checking') setCheck('Checking…', { disabled: true });
      else if (s.status === 'downloading') setCheck('Downloading…', { disabled: true });
      else if (s.status === 'ready') { updateReady = true; setCheck('Restart to update', { ready: true }); }
      else if (s.status === 'available') { updateReady = 'download'; setCheck('Download update', { ready: true }); }
      else {
        setCheck(s.status === 'current' ? 'Up to date' : 'Couldn’t check', { disabled: true });
        resetTimer = setTimeout(() => setCheck(CHECK_LABEL), 2500);
      }
    });
    checkBtn.addEventListener('click', () => {
      if (updateReady === 'download') desktop.installUpdate();
      else if (updateReady) { setCheck('Restarting…', { disabled: true }); desktop.installUpdate(); }
      else desktop.checkForUpdates();
    });
  } else {
    $('versionLabel').textContent = 'Preview';
    checkBtn.addEventListener('click', () => {
      setCheck('Desktop app only', { disabled: true });
      setTimeout(() => setCheck(CHECK_LABEL), 2000);
    });
  }

  // ===================== Settings: data folder =====================
  // Where tasks are kept. Pick a folder every computer can reach (a NAS share or a
  // cloud-synced folder) and they all work on the same tasks. The arrow goes back to
  // this computer only. Faded = the folder can't be reached right now; changes are kept
  // here and merged in when it's back.
  const folderBtn = $('folderBtn'), folderReset = $('folderReset');
  function showFolder({ folder, status }) {
    folderBtn.textContent = folder ? folder.split(/[\\/]/).filter(Boolean).pop() || folder : 'This computer';
    folderBtn.title = folder || '';
    folderBtn.classList.toggle('offline', !!folder && status !== 'ok');
    folderReset.hidden = !folder;
  }
  if (desktop && desktop.dataFolder) {
    const refresh = () => desktop.dataFolder().then(showFolder);
    refresh();
    setInterval(() => { if (shell.dataset.page === 'settings') refresh(); }, 3000);
    folderBtn.addEventListener('click', async () => {
      folderBtn.disabled = true;
      try { showFolder(await desktop.chooseDataFolder(false)); } finally { folderBtn.disabled = false; }
    });
    folderReset.addEventListener('click', async () => {
      folderReset.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-360deg)' }], { duration: ms(520), easing: EASE_OUT });
      showFolder(await desktop.chooseDataFolder(true));
    });
  } else {
    showFolder({ folder: null });
    folderBtn.addEventListener('click', () => {
      const was = folderBtn.textContent;
      folderBtn.textContent = 'Desktop app only'; folderBtn.disabled = true;
      setTimeout(() => { folderBtn.textContent = was; folderBtn.disabled = false; }, 2000);
    });
  }

  // ===================== Settings: launch on startup =====================
  // Windows and macOS start Planner when you sign in. Not offered where it can't work.
  const loginBox = $('launchAtLogin');
  const showLogin = on => loginBox.setAttribute('aria-checked', on ? 'true' : 'false');
  if (desktop && desktop.launchAtLogin) {
    desktop.launchAtLogin().then(on => {
      if (on == null) { $('startupGroup').hidden = true; return; }
      showLogin(on);
    }, () => { $('startupGroup').hidden = true; });
    loginBox.addEventListener('click', async () => {
      const want = loginBox.getAttribute('aria-checked') !== 'true';
      showLogin(want);
      try { const on = await desktop.launchAtLogin(want); if (on != null) showLogin(on); } catch (e) { showLogin(!want); }
    });
  } else {
    loginBox.addEventListener('click', () => showLogin(loginBox.getAttribute('aria-checked') !== 'true')); // preview: look only
  }

  // ===================== Settings: list width =====================
  const widthInput = $('panelWidth');
  const applyPanelWidth = () => root.style.setProperty('--panel-w', state.ui.panelWidth + 'px');
  widthInput.value = state.ui.panelWidth;
  applyPanelWidth();
  function commitWidth() {
    const v = Math.round(+widthInput.value);
    if (!v) { widthInput.value = state.ui.panelWidth; return; }
    state.ui.panelWidth = clamp(v, PANEL_W_MIN, PANEL_W_MAX);
    widthInput.value = state.ui.panelWidth;
    applyPanelWidth();
    save();
    setTimeout(() => dispatchEvent(new Event('resize')), 480); // tall windows: re-wrap the rows
  }
  widthInput.addEventListener('change', commitWidth);
  widthInput.addEventListener('keydown', e => { if (e.key === 'Enter') widthInput.blur(); });

  // ===================== Settings: notepad text sizes =====================
  const applyNoteSizes = () => {
    const z = state.ui.noteSizes;
    root.style.setProperty('--note-title', z.title + 'px');
    root.style.setProperty('--note-subtitle', z.subtitle + 'px');
    root.style.setProperty('--note-normal', z.normal + 'px');
  };
  document.querySelectorAll('[data-note-size]').forEach(input => {
    const key = input.dataset.noteSize;
    input.value = state.ui.noteSizes[key];
    input.addEventListener('change', () => {
      const v = Math.round(+input.value);
      if (v) { state.ui.noteSizes[key] = clamp(v, 8, 72); applyNoteSizes(); save(); }
      input.value = state.ui.noteSizes[key];
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  });
  applyNoteSizes();

  // ===================== Settings: palette =====================
  // Every colour the app uses, per theme, editable as hex. Only changed colours are saved;
  // clearing a box puts that colour back to the default.
  // The main colours. Every other shade (sidebar, tasks, hover, lines, muted text…)
  // is tinted from these in the stylesheet.
  const PALETTE = [['page', 'Background'], ['panel', 'Lists'], ['text', 'Text'], ['accent', 'Accent'], ['danger', 'Delete'], ['highlight', 'Highlight']];
  state.palette = { light: {}, dark: {}, ...(state.palette || {}) };
  for (const m of ['light', 'dark']) state.palette[m] = Object.fromEntries(Object.entries(state.palette[m] || {}).filter(([k]) => PALETTE.some(p => p[0] === k)));
  const toHex = c => {
    c = c.trim();
    if (c.startsWith('#')) return normHex(c);
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return '';
    const [r, g, b, a = 1] = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    const h = v => Math.round(v).toString(16).padStart(2, '0');
    return ('#' + h(r) + h(g) + h(b) + (a < 1 ? h(a * 255) : '')).toUpperCase();
  };
  function normHex(v) {
    v = v.trim().replace(/^#/, '');
    if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return '';
    if (v.length === 3) v = v.split('').map(c => c + c).join('');
    return '#' + v.toUpperCase();
  }
  // The built-in colours, read from the stylesheet.
  const DEFAULTS = (() => {
    const out = { base: {}, light: {}, dark: {} };
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
      for (const r of rules) {
        const m = r.selectorText && r.selectorText.match(/^(?::root|\[data-theme="(light|dark)"\])$/);
        if (m) for (const [k] of PALETTE) { const v = r.style.getPropertyValue('--' + k); if (v) out[m[1] || 'base'][k] = toHex(v); }
      }
    }
    return { light: { ...out.base, ...out.light }, dark: { ...out.base, ...out.dark } };
  })();
  function applyPalette() {
    let st = $('paletteStyle');
    if (!st) { st = document.createElement('style'); st.id = 'paletteStyle'; document.head.appendChild(st); }
    st.textContent = ['light', 'dark'].map(m => `:root[data-theme="${m}"]{` +
      Object.entries(state.palette[m]).map(([k, v]) => `--${k}:${v};`).join('') + '}').join('');
  }
  const paletteRefresh = [];
  document.querySelectorAll('[data-theme-edit]').forEach(box => {
    const mode = box.dataset.themeEdit;
    const inner = document.createElement('div');
    inner.className = 'palette-inner';
    const shows = [];
    const markChanged = () => box.classList.toggle('changed', Object.keys(state.palette[mode]).length > 0);
    for (const [key, label] of PALETTE) {
      const row = document.createElement('div');
      row.className = 'swatch-row';
      row.innerHTML = `<span></span><span class="right"><input class="swatch" type="color" tabindex="-1"><input class="pill-input hex" type="text" maxlength="9" spellcheck="false"></span>`;
      row.firstChild.textContent = label;
      const sw = row.querySelector('.swatch'), hex = row.querySelector('.hex');
      const current = () => state.palette[mode][key] || DEFAULTS[mode][key] || '#000000';
      const show = () => { hex.value = current(); sw.value = current().slice(0, 7).toLowerCase(); };
      const set = v => {
        if (v && v !== DEFAULTS[mode][key]) state.palette[mode][key] = v; else delete state.palette[mode][key];
        applyPalette(); show(); save(); markChanged();
      };
      shows.push(show);
      sw.addEventListener('input', () => set((sw.value + (current().length === 9 ? current().slice(7) : '')).toUpperCase()));
      hex.addEventListener('change', () => { const v = hex.value.trim() ? normHex(hex.value) : null; if (v === '') show(); else set(v); });
      hex.addEventListener('keydown', e => { if (e.key === 'Enter') hex.blur(); });
      show();
      inner.appendChild(row);
    }
    box.querySelector('.palette').appendChild(inner);
    const head = box.querySelector('.expander-head');
    // The circle arrow puts this mode back to the built-in colours.
    const reset = head.querySelector('.reset');
    reset.addEventListener('click', e => {
      e.stopPropagation();
      state.palette[mode] = {};
      applyPalette(); save();
      shows.forEach(f => f());
      reset.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-360deg)' }], { duration: ms(520), easing: EASE_OUT });
      setTimeout(markChanged, ms(380));
    });
    markChanged();
    paletteRefresh.push(() => { shows.forEach(f => f()); markChanged(); });
    head.addEventListener('click', () => {
      const open = box.classList.toggle('open');
      head.setAttribute('aria-expanded', open);
    });
  });
  applyPalette();

  // ===================== Zoom (Ctrl + scroll wheel) =====================
  // Scales everything. In the app this is the window's own page zoom, so the layout
  // re-fits as if the window had changed size: lists wrap or go compact when they no
  // longer fit. Eases to each new size rather than jumping.
  const zoom = (() => {
    let shown = state.ui.zoom, target = shown, raf = 0, saveTimer = 0;
    const apply = z => {
      if (desktop && desktop.setZoom) desktop.setZoom(z);
      else { root.style.zoom = z; dispatchEvent(new Event('resize')); } // browser preview
    };
    const step = () => {
      shown += (target - shown) * .3;
      if (Math.abs(target - shown) < .002) shown = target;
      apply(shown);
      raf = shown === target ? 0 : requestAnimationFrame(step);
    };
    addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      target = clamp(Math.round((target + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)) * 100) / 100, ZOOM_MIN, ZOOM_MAX);
      state.ui.zoom = target;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 400);
      if (!raf && !reducedMotion) raf = requestAnimationFrame(step);
      else if (reducedMotion) { shown = target; apply(shown); }
    }, { passive: false });
    return { init() { if (shown !== 1) apply(shown); } };
  })();

  // ===================== Changes from other computers =====================
  // With a shared data folder (Settings > Data), another computer's changes arrive here,
  // already merged with this one's. They're shown once nothing is being dragged or typed.
  function busy() {
    const a = document.activeElement;
    if (pdrag || settling || landing || winAnim) return true;
    return !!a && (a.isContentEditable || ((a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.value !== ''));
  }
  function showIncoming() {
    if (!incoming) return;
    if (busy()) { setTimeout(showIncoming, 400); return; }
    const { data, shown } = incoming;
    incoming = null;
    const fresh = loadState(data);
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, fresh);
    undoStack.length = 0; // what Ctrl+Z would undo may no longer be there
    if (state.theme) root.dataset.theme = state.theme;
    applyPalette(); paletteRefresh.forEach(f => f());
    applyPanelWidth(); widthInput.value = state.ui.panelWidth;
    applyNoteSizes(); document.querySelectorAll('[data-note-size]').forEach(i => { i.value = state.ui.noteSizes[i.dataset.noteSize]; });
    const lists = boardLists();
    if (!lists.some(l => l.id === state.activeListId)) state.activeListId = lists[0] ? lists[0].id : null;
    renderBoard(false);
    readBoardPos();
    renderNotes();
    if (shell.dataset.page === 'done') renderDone(false);
    checkAlerts();
    shown();
  }
  if (desktop && desktop.onDataChanged) desktop.onDataChanged((data, shown) => {
    const wait = !incoming;
    incoming = { data, shown };
    if (wait) setTimeout(showIncoming, 60);
  });

  // ===================== Boot =====================
  zoom.init();
  applyWidth();
  if (boardKind === 'reminder') $('remindersPage').appendChild(board);
  renderBoard(true);
  checkAlerts();
  renderNotes();
  shell.classList.toggle('tall', innerHeight > innerWidth);
  readBoardPos();
  setPage(state.ui.page, { instant: true });
  if (document.fonts) document.fonts.ready.then(() => moveIndicators(true));
  window.__planner = { state }; // handy for debugging in DevTools
})();
