// The Desk Sage panel, in its webview: it shows what the extension host tells it and asks the host for every action;
// it never speaks to the bridge itself. The page is fixed and only its parts change, so focus and what you were typing
// are never lost; every action shows it was pressed, waits, and says what happened or why not.
(() => {
  'use strict';
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const state = vscode.getState() || { folds: { doBody: true, setBody: false }, act: '' };
  const save = () => vscode.setState(state);

  let view = null, tells = {}, readouts = { turns: false, frames: false }, catalogue = {}, names = [], replica = null, ids = 0;
  const pending = new Map();
  // (a box changed here keeps its new value until the host says the setting is written: a view sent before that
  // still carries the old one)
  const telling = new Map();
  const words = (act) => (catalogue[act] || [])[0] || '';
  const LOOKS = { a: 'stacked', b: 'one line', c: 'segments' };
  const TIPS = { look: $('look').dataset.tip, saver: $('saver').dataset.tip, tap: $('tap').dataset.tip };   // (as the page has them)

  // ── the parts of Sage now ──
  function chip(cls, icon, text) { return `<span class="chip ${cls}">${icon ? `<i class="ci ${icon}" aria-hidden="true"></i>` : ''}${text}</span>`; }
  function battery(b) {
    if (!b) return '';
    const pct = Math.round(b.left * 100);
    return `<span class="chip" title="the Claude usage left"><span class="bat ${pct < 25 ? 'low' : ''}" aria-hidden="true"><i style="width:${pct}%"></i></span>${pct}%</span>`;
  }
  const hhmm = (t) => { const d = new Date(t * 1000); return d.toTimeString().slice(0, 8); };

  function render() {
    const v = view;
    if (!v) return;
    const first = (v.phase === 'bridge-off' || v.phase === 'unknown') && v.firstRun;
    $('welcome').hidden = !first;
    for (const id of ['now', 'doSec', 'setSec']) $(id).hidden = first;
    if (first) return;
    const off = v.phase === 'bridge-off' || v.phase === 'unknown', noBoard = v.phase === 'no-board', live = v.phase === 'live';

    // the picture: the replica while there is a bridge to follow; the silhouette without one
    $('glass').classList.toggle('off', !live);
    $('nopic').hidden = !off && !!replica;
    $('lcd').hidden = off || !replica;
    $('tag').textContent = off || !replica ? 'no picture' : noBoard ? (v.heard != null ? `last seen ${new Date(Date.now() - v.heard * 1000).toTimeString().slice(0, 5)}` : 'not connected') : 'live';
    $('lcd').setAttribute('aria-label', live && v.playing ? `Sage shows ${v.playing.act}` : 'What Sage shows');

    const mood = $('mood');
    mood.className = 'mood' + (off || noBoard ? ' a' : '');
    mood.textContent = v.phase === 'unknown' ? 'looking for the bridge' : off ? 'bridge off' : noBoard ? 'no board' : v.mood;
    $('shows').innerHTML = off ? "Sage can't hear you" : noBoard ? 'waiting for Sage' : v.napping ? 'a nap, until you wake it'
      : v.playing ? `${esc(words(v.playing.act) || 'an act')}, <b>${esc(v.playing.act)}</b>` : 'its loop';
    const link = v.link === 'wifi' ? chip('g', 'i-radio-tower', esc(v.wifi && typeof v.wifi.rssi === 'number' ? `Wi-Fi, ${v.wifi.rssi} dBm` : 'Wi-Fi'))
      : v.link === 'usb' ? chip('g', 'i-plug', 'USB') : v.link === 'emulator' ? chip('g', 'i-plug', 'emulator') : null;
    $('chips').innerHTML = off ? chip('a', 'i-circle-slash', 'no bridge')
      : (noBoard ? chip('a', 'i-debug-disconnect', 'not connected') : link) + battery(v.battery) + (live ? chip('', 'i-watch', v.clock && v.clock.on ? `clock ${esc(v.clock.time || 'on')}` : 'clock off') : '');
    const mind = v.mind ? (v.mind.ready ? `mind ready${v.mind.acts ? `, ${v.mind.acts} acts` : ''}` : v.mind.off ? 'mind off' : 'mind starting') : '';
    $('more').textContent = off ? '' : [v.sessions ? `${v.sessions} session${v.sessions > 1 ? 's' : ''}` : v.link === 'wifi' && v.wifi && v.wifi.host ? v.wifi.host : '', mind].filter(Boolean).join(', ');

    // what is wrong, and what to do about it
    const trouble = $('trouble');
    trouble.hidden = live || v.phase === 'unknown';
    if (off) {
      $('troubleTitle').textContent = "The bridge isn't running.";
      $('troubleText').textContent = "Sage carries on by itself, but it can't hear Claude Code or this editor.";
      $('troubleActions').innerHTML = `<button class="btn primary" data-do="startBridge"><i class="ci i-play" aria-hidden="true"></i><span>Start the bridge</span></button><button class="btn" data-do="showLog"><i class="ci i-output" aria-hidden="true"></i><span>Show its log</span></button>`;
    } else if (noBoard) {
      $('troubleTitle').textContent = "Sage isn't connected.";
      $('troubleText').textContent = "Plug it in by USB, or wait a moment for it on Wi-Fi. Its antenna goes dark while it can't hear the bridge.";
      $('troubleActions').innerHTML = '';
    }

    // what it reacted to lately
    const lately = v.lately || [];
    $('latelyBox').hidden = !live || !lately.length;
    $('lately').innerHTML = lately.map((d) => `<li><span class="t">${hhmm(d.t)}</span><span class="w">${esc(d.what || d.signal)}${d.source === 'editor' ? ' <em>(editor)</em>' : ''} <s aria-hidden="true">&#x2192;</s><span class="visually-hidden"> played </span> <b>${esc(d.act)}</b></span></li>`).join('');

    // the controls: those that need the board wait for it, and say so
    const needs = (el, ok, why) => {
      el.setAttribute('aria-disabled', ok ? 'false' : 'true');
      if (ok) el.removeAttribute('data-why'); else el.dataset.why = why;
    };
    const why = off ? "The bridge isn't running." : 'This needs Sage connected.';
    for (const id of ['clock', 'play', 'turns', 'frames']) needs($(id), live, why);
    needs($('nap'), !off, why);
    $('combo').classList.toggle('disabled', !live);
    const clockOn = !!(v.clock && v.clock.on);
    $('clock').setAttribute('aria-pressed', String(clockOn));
    $('clock').querySelector('span').textContent = clockOn ? 'Clock on' : 'Clock';
    $('nap').setAttribute('aria-pressed', String(!!v.napping));
    $('nap').querySelector('span').textContent = v.napping ? 'Wake' : 'Nap';
    $('nap').dataset.tip = v.napping ? 'Sage wakes now.' : 'Sage sleeps now, until a touch, a move or something that needs you wakes it.';
    for (const k of ['turns', 'frames']) $(k).setAttribute('aria-pressed', String(!!readouts[k]));
    const anyReadout = readouts.turns || readouts.frames;
    $('log').hidden = !anyReadout; $('legend').hidden = !readouts.frames;
    if (noBoard && !$('note').textContent) note('failed', 'these need Sage connected', true);

    // settings: what the board and the bridge keep, and what the editor tells. The board's only once it has said them;
    // until then its first values, greyed, and the tip says so
    const s = v.settings || {}, dflt = v.boardFirst || {};
    const lookNow = s.clock_look || (v.clock && v.clock.look) || null;
    for (const b of $('look').querySelectorAll('[role=radio]')) {
      const on = b.dataset.look === lookNow;
      b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
      b.classList.toggle('first', !lookNow && b.dataset.look === dflt.clock_look);
    }
    if (!$('look').querySelector('[tabindex="0"]')) $('look').querySelector('[role=radio]').tabIndex = 0;
    $('look').dataset.tip = TIPS.look + (lookNow ? '' : ` Not said by the board yet${dflt.clock_look ? `: ${LOOKS[dflt.clock_look]} is its default` : ''}.`);
    known($('saver'), s.clock_idle ?? (v.clock ? v.clock.idle : null), dflt.clock_idle, TIPS.saver);
    known($('tap'), s.tap_g, null, TIPS.tap);
    fill($('slack'), s.slack_vip_minutes);
    const mindOn = v.mind ? !v.mind.off : true;
    $('mind').setAttribute('aria-checked', String(mindOn)); $('mindWord').textContent = mindOn ? 'on' : 'off';
    for (const box of $('tells').querySelectorAll('input')) { const t = telling.get(box.dataset.tell); box.checked = t ? t.on : !!tells[box.dataset.tell]; }
    for (const [id, ok] of [['saver', live], ['tap', !off], ['slack', !off]]) $(id).disabled = !ok;
    for (const b of $('look').querySelectorAll('button')) b.disabled = !live;
    $('mind').setAttribute('aria-disabled', String(off));
    const look = LOOKS[lookNow] || '';
    const saver = s.clock_idle ?? (v.clock ? v.clock.idle : null);
    $('setSummary').textContent = [look, saver != null ? (saver ? `saver ${saver} min` : 'no saver') : '', `mind ${mindOn ? 'on' : 'off'}`].filter(Boolean).join(', ');
  }
  function fill(input, value) { if (document.activeElement !== input && value != null) input.value = value; }
  // a value the board has said; or none yet, its first value then a greyed placeholder and never a value
  function known(input, value, firstValue, tip) {
    if (value != null) { fill(input, value); input.placeholder = ''; input.dataset.tip = tip; return; }
    if (document.activeElement !== input) input.value = '';
    input.placeholder = firstValue != null ? String(firstValue) : '';
    input.dataset.tip = `${tip} Not said by the board yet${firstValue != null ? `: ${firstValue} is its default` : ''}.`;
  }

  // ── asking the host, and saying what happened ──
  let noteTimer = 0;
  function note(kind, text, keep = false) {
    const n = $('note');
    clearTimeout(noteTimer);
    n.className = `note ${kind}`;
    const icon = kind === 'done' ? 'i-check' : kind === 'failed' ? 'i-warning' : kind === 'waiting' ? 'i-loading spin' : '';
    n.innerHTML = text ? `${icon ? `<i class="ci ${icon}" aria-hidden="true"></i>` : ''}<span>${esc(text)}</span>` : '';
    // (what worked fades after 4 s; a failure stays until the next action)
    if (kind === 'done' && !keep) noteTimer = setTimeout(() => { n.classList.add('fade'); noteTimer = setTimeout(() => { n.innerHTML = ''; n.className = 'note'; }, 700); }, 4000);
  }
  function ask(action, arg, el, type = 'do') {
    if (el && el.getAttribute('aria-disabled') === 'true') { note('failed', el.dataset.why || 'Not now.'); return; }
    const id = ++ids;
    const slow = setTimeout(() => { if (el) { el.classList.add('waiting'); el.setAttribute('aria-busy', 'true'); swapIcon(el, 'i-loading spin'); } note('waiting', 'sending to Sage'); }, 250);
    pending.set(id, { el, slow });
    if (el) el.classList.remove('done', 'failed');
    vscode.postMessage(type === 'do' ? { type, id, action, arg } : { type, id, ...arg });
    return id;
  }
  // feedback in a button's icon: its own swapped and given back, or one added for the moment and taken away. A control
  // that is not a button (a segment of the look, the mind's switch) gets none: its own state and the note say it
  function swapIcon(el, icon) {
    if (!el.classList.contains('btn')) return;
    let i = el.querySelector(':scope > .ci');
    if (!i) {
      if (!icon) return;
      i = document.createElement('i'); i.dataset.added = ''; i.setAttribute('aria-hidden', 'true'); el.prepend(i);
    } else if (!('own' in i.dataset) && !('added' in i.dataset)) i.dataset.own = i.className;
    if (icon) i.className = `ci ${icon}`;
    else if ('added' in i.dataset) i.remove();
    else i.className = i.dataset.own;
  }
  function result(m) {
    const p = pending.get(m.id);
    if (p) {
      clearTimeout(p.slow); pending.delete(m.id);
      const el = p.el;
      if (el) {
        el.classList.remove('waiting'); el.removeAttribute('aria-busy');
        el.classList.add(m.ok ? 'done' : 'failed');
        swapIcon(el, m.ok ? 'i-check' : 'i-warning');
        if (m.ok) setTimeout(() => { if (el.classList.contains('waiting')) return; el.classList.remove('done'); swapIcon(el, null); }, 1500);
        else el.addEventListener('click', () => { el.classList.remove('failed'); swapIcon(el, null); }, { once: true, capture: true });
      }
    }
    for (const [what, t] of telling) {
      if (t.id !== m.id) continue;
      telling.delete(what);
      if (m.ok) tells[what] = t.on; else render();
    }
    note(m.ok ? 'done' : 'failed', m.message);
  }

  // ── the act picker: type to filter, arrows to move, Enter to play, Escape to close ──
  const input = $('act'), list = $('actList');
  let shown = [], active = -1;
  input.value = state.act || '';
  function filter() {
    const q = input.value.trim().toLowerCase();
    shown = names.filter((a) => !q || a.includes(q) || words(a).toLowerCase().includes(q)).slice(0, 60);
    list.innerHTML = shown.map((a, i) => {
      const at = q ? a.indexOf(q) : -1;
      const name = at >= 0 ? `${esc(a.slice(0, at))}<b>${esc(a.slice(at, at + q.length))}</b>${esc(a.slice(at + q.length))}` : esc(a);
      return `<li role="option" id="act-${i}" aria-selected="${i === active}">${name}<span class="hint">${esc(words(a))}</span></li>`;
    }).join('') || '<li role="option" aria-disabled="true" class="hint">no act by that name</li>';
  }
  function open(on) {
    list.hidden = !on; input.setAttribute('aria-expanded', String(on));
    if (on) { active = Math.max(0, shown.indexOf(input.value.trim())); filter(); move(0); } else { active = -1; input.removeAttribute('aria-activedescendant'); }
  }
  function move(by) {
    if (!shown.length) return;
    active = (active + by + shown.length) % shown.length;
    for (const li of list.querySelectorAll('li[role=option]')) li.setAttribute('aria-selected', String(li.id === `act-${active}`));
    input.setAttribute('aria-activedescendant', `act-${active}`);
    const li = $(`act-${active}`); if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function choose(i) { if (shown[i]) { input.value = shown[i]; state.act = shown[i]; save(); } open(false); }
  function play() {
    const act = input.value.trim();
    if (!act) { note('failed', 'Choose an act first.'); input.focus(); return; }
    state.act = act; save();
    ask('play', act, $('play'));
  }
  input.addEventListener('input', () => { active = 0; if (list.hidden) open(true); else { filter(); move(0); } });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) open(true); else move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!list.hidden) move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && active >= 0) choose(active); play(); }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); open(false); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (!list.contains(document.activeElement)) open(false); }, 120));
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li[role=option]'); if (li && li.id) { e.preventDefault(); choose(Number(li.id.slice(4))); input.focus(); } });
  $('actDrop').addEventListener('click', () => { open(list.hidden); input.focus(); });

  // ── the controls ──
  $('clock').addEventListener('click', (e) => ask('clock', !(view && view.clock && view.clock.on), e.currentTarget));
  $('nap').addEventListener('click', (e) => ask(view && view.napping ? 'wake' : 'nap', null, e.currentTarget));
  $('play').addEventListener('click', play);
  for (const k of ['turns', 'frames']) $(k).addEventListener('click', (e) => { const on = !readouts[k]; ask('readout', { kind: k, on }, e.currentTarget); readouts[k] = on; render(); });
  $('clear').addEventListener('click', () => { $('log').textContent = ''; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]'); if (b) ask(b.dataset.do, null, b);
    const c = e.target.closest('[data-command]'); if (c) vscode.postMessage({ type: 'command', command: c.dataset.command });
  });
  // settings: saved when you leave the field or press Enter, and said so
  const setting = (key, value, el) => ask('setting', { key, value }, el);
  for (const [id, key, parse] of [['saver', 'clock_idle', (v) => parseInt(v, 10)], ['tap', 'tap_g', parseFloat], ['slack', 'slack_vip_minutes', (v) => parseInt(v, 10)]]) {
    const el = $(id);
    const commit = () => { const v = parse(el.value); if (Number.isFinite(v) && v >= Number(el.min) && v <= Number(el.max)) { el.classList.remove('failed'); setting(key, v, null); } else { el.classList.add('failed'); note('failed', `${el.labels[0].textContent} goes from ${el.min} to ${el.max}.`); } };
    el.addEventListener('change', commit);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
  }
  // the clock look, a radio group: arrows move and choose, as radios do
  const looks = [...$('look').querySelectorAll('[role=radio]')];
  looks.forEach((b, i) => {
    b.addEventListener('click', () => setting('clock_look', b.dataset.look, b));
    b.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      const next = looks[(i + by + looks.length) % looks.length];
      next.focus(); next.click();
    });
  });
  $('mind').addEventListener('click', (e) => { const b = e.currentTarget; if (b.getAttribute('aria-disabled') === 'true') return; setting('mind', b.getAttribute('aria-checked') !== 'true', b); });
  for (const box of $('tells').querySelectorAll('input')) {
    box.addEventListener('change', () => telling.set(box.dataset.tell, { on: box.checked, id: ask(null, { what: box.dataset.tell, on: box.checked }, null, 'tell') }));
  }

  // the sections, folded and open as you left them
  for (const [head, body] of [['doHead', 'doBody'], ['setHead', 'setBody']]) {
    const h = $(head), b = $(body);
    const set = (on) => { h.setAttribute('aria-expanded', String(on)); b.hidden = !on; state.folds[body] = on; save(); };
    set(state.folds[body] ?? body === 'doBody');
    h.addEventListener('click', () => set(h.getAttribute('aria-expanded') !== 'true'));
  }

  // ── the readouts, as the board says them; a slow frame in amber ──
  const MAX_LINES = 300;
  function readout(line) {
    const log = $('log'), atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
    const div = document.createElement('div');
    const us = /^fd \S+ \d+ (\d+)/.exec(line);
    div.textContent = line;
    if (us && Number(us[1]) > 41666) div.className = 'slow';
    const last = log.querySelector('.last'); if (last) last.classList.remove('last');
    div.classList.add('last');
    log.append(div);
    while (log.childElementCount > MAX_LINES) log.firstElementChild.remove();
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  // ── tooltips: on every control that has one, after a moment, and with the keyboard too ──
  const tip = $('tip');
  let tipFor = null, tipBy = null, tipTimer = 0;
  // (the tip may sit on what holds the control, a radio group or a box's label; the control in focus is described by it)
  function showTip(el, by = el) {
    const text = el.dataset.why && el.getAttribute('aria-disabled') === 'true' ? el.dataset.why : el.dataset.tip;
    if (!text) return;
    tip.textContent = text; tip.hidden = false; tipFor = el; tipBy = by;
    by.setAttribute('aria-describedby', 'tip');
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const below = r.bottom + 6 + h < window.innerHeight;
    tip.style.left = `${Math.max(4, Math.min(window.innerWidth - w - 4, r.left))}px`;
    tip.style.top = `${below ? r.bottom + 6 : r.top - h - 6}px`;
  }
  function hideTip() { clearTimeout(tipTimer); if (tipBy) tipBy.removeAttribute('aria-describedby'); tip.hidden = true; tipFor = tipBy = null; }
  const tipTarget = (e) => e.target.closest && e.target.closest('[data-tip],[data-why]');
  document.addEventListener('pointerover', (e) => { const el = tipTarget(e); if (el && el !== tipFor) { hideTip(); tipTimer = setTimeout(() => showTip(el), 500); } });
  document.addEventListener('pointerout', (e) => { const el = tipTarget(e); if (el && !el.contains(e.relatedTarget)) hideTip(); });
  document.addEventListener('focusin', (e) => { const el = tipTarget(e); hideTip(); if (el && e.target.matches(':focus-visible')) tipTimer = setTimeout(() => showTip(el, e.target), 500); });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  window.addEventListener('scroll', hideTip, true);

  // ── the replica of the board: the same art and the same lines the bridge sends it, so the same pixels ──
  const base = document.body.dataset.emulator;
  let replicaReady = null;
  function startReplica() {
    if (!base || replicaReady) return replicaReady;
    replicaReady = (async () => {
      try {
        const [{ Board }, packed, vec] = await Promise.all([import(`${base}/board.mjs`), import(`${base}/packed.mjs`), import(`${base}/vec.mjs`)]);
        const cv = $('lcd'), ctx = cv.getContext('2d'), image = ctx.createImageData(vec.W, vec.H), px = new Uint32Array(image.data.buffer);
        let board = null, timer = 0, t0 = 0, queue = [];
        const present = (fb) => {
          for (let i = 0; i < vec.W * vec.H; i++) {
            const v = fb[i], r = ((v >> 11) << 3) | (v >> 13), g = (((v >> 5) & 63) << 2) | ((v >> 9) & 3), b = ((v & 31) << 3) | ((v >> 2) & 7);
            px[i] = 0xFF000000 | (b << 16) | (g << 8) | r;
          }
          ctx.putImageData(image, 0, 0);
        };
        const backlight = (level) => { cv.style.filter = level >= 255 ? '' : `brightness(${(level / 255).toFixed(3)})`; };
        const run = () => { clearTimeout(timer); const step = () => { if (document.hidden) { timer = 0; return; } board.loop(); timer = setTimeout(step, 4); }; step(); };
        document.addEventListener('visibilitychange', () => { if (!document.hidden && board && !timer) run(); });
        return {
          async load(bytes) {
            clearTimeout(timer); timer = 0;
            await packed.prepare(bytes);
            t0 = performance.now();
            board = new Board({ push: present, backlight, inflate: packed.prepared, millis: () => Math.floor(performance.now() - t0), micros: () => (performance.now() - t0) * 1000 });
            if (!board.setup(bytes)) { board = null; return false; }
            for (const l of queue.splice(0)) board.receive(l + '\n');
            run();
            return true;
          },
          // (its own screen saver stays off: the real board's clock is followed instead)
          feed(lines) { for (const l of lines) { if (/^C idle/.test(l)) continue; if (board) board.receive(l + '\n'); else if (queue.length < 50) queue.push(l); } },
        };
      } catch (e) {
        replicaReady = null; return null;
      }
    })();
    return replicaReady;
  }

  // ── messages from the host ──
  window.addEventListener('message', async (e) => {
    const m = e.data || {};
    if (m.type === 'init') { catalogue = m.acts || {}; filter(); }
    else if (m.type === 'view') { view = m.view; tells = m.tells || tells; readouts = m.readouts || readouts; render(); }
    else if (m.type === 'acts') { names = (m.names || []).slice().sort(); $('actCount').textContent = `${names.length} acts`; filter(); }
    else if (m.type === 'result') result(m);
    else if (m.type === 'readout') readout(m.line);
    else if (m.type === 'art') {
      if (!m.bytes) { replica = null; render(); return; }
      const r = await startReplica();
      if (r && await r.load(new Uint8Array(m.bytes))) { replica = r; render(); }
    } else if (m.type === 'replica') { const r = await (replicaReady || Promise.resolve(null)); if (r) r.feed(m.lines || []); }
  });
  vscode.postMessage({ type: 'ready' });
})();
