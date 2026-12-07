// What Sage's state means to someone looking at it, from the bridge's status: one reading shared by the panel and the
// status bar, so they never disagree.
'use strict';

const MOODS = { idle: 'idle', working: 'working', alert: 'needs you', waiting: 'needs you', done: 'done', longhaul: 'working a while',
  night: 'asleep', meeting: 'a meeting', awake: 'awake', letter: 'a letter' };

/** how full its battery is (the Claude usage left: one minus the busier window), and when that window resets */
function battery(status, now) {
  if (typeof status.battery === 'number') return { left: status.battery, resets: status.battery_resets || null };
  let busiest = null;
  for (const w of Object.values(status.usage || {})) {
    if (typeof w.pct !== 'number') continue;
    const live = w.resets ? now < w.resets : now - (w.t || 0) < 12 * 3600;
    if (live && (!busiest || w.pct > busiest.pct)) busiest = w;
  }
  return busiest ? { left: Math.max(0, Math.min(1, 1 - busiest.pct / 100)), resets: busiest.resets || null } : null;
}

/**
 * The view of Sage: `phase` first-run (no bridge has ever answered), bridge-off, no-board or live; its mood in words;
 * the link; what it is showing; the battery; the clock; the mind; what it reacted to lately.
 */
function view({ status, up, everUp, now = Date.now() / 1000 }) {
  if (up === false || (up == null && !status)) return { phase: everUp ? 'bridge-off' : up === false ? 'bridge-off' : 'unknown', firstRun: !everUp };
  const s = status || {};
  const link = s.device ? (s.link || 'usb') : null;
  const napping = !!s.napping;
  const mood = napping ? 'asleep' : MOODS[s.mood] || s.mood || 'idle';
  const clock = s.clock || null;
  const c = s.counts || {};
  return {
    phase: link ? 'live' : 'no-board',
    mood, moodKey: s.mood || 'idle', napping,
    sessions: (c.working || 0) + (c.alert || 0),
    link, wifi: s.board && s.board.wifi ? s.board.wifi : null,
    heard: s.board && s.board.seen_at ? Math.max(0, now - s.board.seen_at) : null,     // (seconds since the board was last connected)
    playing: s.playing && s.playing.act ? s.playing : null,
    battery: battery(s, now),
    clock: clock ? { on: clock.state === 'on' || clock.state === 'idle', state: clock.state, look: clock.look, idle: clock.idle, time: clock.time } : null,
    mind: s.mind ? { ready: !!s.mind.ready, off: !!s.mind.off, acts: typeof s.mind.acts === 'number' ? s.mind.acts : s.mind.acts ? Object.keys(s.mind.acts).length : null } : { ready: false, off: true },
    lately: Array.isArray(s.decisions) ? s.decisions.filter((d) => d.act).slice(-5).reverse() : [],
    settings: s.settings || null,
    boardFirst: s.board_first || null,       // (the board's first values, for placeholders until it says its own)
  };
}

/** a line for the status bar: the mood, or the time when the clock shows */
function barText(v) {
  if (v.phase === 'bridge-off' || v.phase === 'unknown') return 'bridge off';
  if (v.phase === 'no-board') return 'no board';
  if (v.clock && v.clock.on && v.clock.time && v.clock.time !== '--:--') return v.clock.time;
  return v.mood;
}

/** how it is linked, in words */
function linkWords(v) {
  if (v.link === 'usb') return 'USB';
  if (v.link === 'wifi') return v.wifi && typeof v.wifi.rssi === 'number' ? `Wi-Fi, ${v.wifi.rssi} dBm` : 'Wi-Fi';
  if (v.link === 'emulator') return 'the emulator';
  return 'not connected';
}

module.exports = { view, barText, linkWords, battery, MOODS };
