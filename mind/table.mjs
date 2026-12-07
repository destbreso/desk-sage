// Sage's reactions on the desk: what it does when something happens on the author's computer. Plain data: a new
// reaction is one entry. Each names the signals it answers (`on`: the signal and the context values it needs), the
// acts it may play (from design/sage-acts.js, weighted: a lower weight is a rarer act), how urgent it is, and how long
// before it plays again. Only acts the art holds are ever chosen. Part of Sage's character: see CLAUDE.md.

/** The signals the bridge sends, and what each is: the vocabulary of mind/README.md. */
export const SIGNALS = {
  tests: 'a test command ran', build: 'a build ran', push: 'a git push', deploy: 'a deploy command',
  conflict: 'a merge conflict', rollback: 'a rollback', lint: 'a linter ran', big_diff: 'a big diff read',
  done: 'Claude stopped', compact: 'the context compacted', hello: 'a new session after a long quiet',
  oops: 'a failed tool call', waiting: 'waiting for the author', idle: 'idle, about once a minute',
  busy: 'a session working, every minute or two (with the author away, or from a bridge older than the work signal)',
  work: 'what a working session is doing, about once a second: its kind (read, search, write, run, think), or an agent sent out (delegate) or back (returned)',
  save: 'a file saved in the editor', debug: 'a debug session started or ended in the editor',
  problems: 'the errors in the editor went up, down or to none',
  tap: 'a tap on the glass', shake: 'moved hard for a while', moved: 'slid, tilted or nudged', spun: 'spun on the desk', usage: 'the Claude usage left (its battery)', commit: 'a git commit',
};

/** A reaction to work preempts one to the author, which preempts life's small things, which preempt idling. */
export const PRIORITY = { idle: 0, life: 1, you: 2, work: 3 };

/** Acts chosen this recently are not chosen again while at least two others are left to weigh. */
export const RECENT = 6;

const FIDGETS = { fidget_glance: 6, fidget_antenna: 6, fidget_stretch: 6, fidget_mark: 6, fidget_turn: 6, fidget_look: 6 };
const NOW_AND_THEN = {
  cam_orbit: 1.5, cam_crane: 1.5, cam_top: 1.5, cam_peek: 1.5,
  holo_self: 1.5, holo_life: 1.5,
  glyph_mode: 0.75, glyph_eyes: 0.75, glyph_wind: 0.75, glyph_turn: 0.75, glyph_ascii: 0.75, glyph_decode: 0.75, glyph_scan: 0.75,
  glyph_think: 0.75, glyph_catch: 0.75,
};

export const REACTIONS = {
  tests_fail: { on: [{ signal: 'tests', ok: false }], what: 'tests failed', priority: 'work', cooldown: 60,
    acts: { work_tests_fail: 3, life_tests_fail: 3, holo_tests: 3, holo_screen_tests: 1, glyph_glitch: 1 } },
  // tests passing and a Stop with nothing else going on share one celebration, about ten minutes apart
  done: { on: [{ signal: 'tests', ok: true }, { signal: 'done', busy: false }], what: 'done', priority: 'you', cooldown: 10 * 60,
    acts: { done_glider: 4, done_hearts: 4, glyph_joy: 1.5, holo_screen_self: 0.5 } },
  build_ok: { on: [{ signal: 'build', ok: true }], what: 'a build worked', priority: 'work', cooldown: 60,
    acts: { work_build: 1, life_build: 1, holo_build: 1 } },
  build_fail: { on: [{ signal: 'build', ok: false }], what: 'a build failed', priority: 'work', cooldown: 60,
    acts: { glyph_glitch: 1, work_tests_fail: 1 } },
  push: { on: [{ signal: 'push', ok: true }], what: 'a push', priority: 'work', cooldown: 60, acts: { life_deploy: 1, done_glider: 1 } },
  deploy: { on: [{ signal: 'deploy', ok: true }], what: 'a deploy', priority: 'work', cooldown: 60, acts: { work_deploy: 1, life_deploy: 1 } },
  conflict: { on: [{ signal: 'conflict' }], what: 'a merge conflict', priority: 'work', cooldown: 60, acts: { tap_dizzy: 1, glyph_glitch: 1 } },
  // it falls apart into the rain and comes back (dizzy, forgets, reboots)
  compact: { on: [{ signal: 'compact' }], what: 'the context compacted', priority: 'work', cooldown: 60,
    acts: { glyph_rain: 1, glyph_decode: 1 } },
  hello: { on: [{ signal: 'hello' }], what: 'a new session after a long quiet', priority: 'you', cooldown: 60, acts: { hello: 4, glyph_form: 1 } },
  // a failed tool call: a start, and it shakes it off
  oops: { on: [{ signal: 'oops' }], what: 'a failed tool call', priority: 'work', cooldown: 20, acts: { work_oops: 1 } },
  commit: { on: [{ signal: 'commit' }], what: 'a commit', priority: 'work', cooldown: 60, acts: { nod: 1 } },
  // what you do in the editor (tools/vscode): its tests, builds, commits, pushes and failures come as the signals above;
  // these are its own, with acts Sage already has. A save only while idle (while Claude works the work signal shows
  // it), and rarely, as you save every few seconds; more errors only while idle (they come and go as Claude edits too)
  save: { on: [{ signal: 'save', mood: 'idle' }], what: 'a file saved', priority: 'idle', cooldown: 240, acts: { fidget_antenna: 2, fidget_mark: 1 } },
  debug: { on: [{ signal: 'debug', phase: 'start' }], what: 'a debug session started', priority: 'work', cooldown: 120, acts: { glyph_scan: 2, fidget_look: 1 } },
  problems_up: { on: [{ signal: 'problems', change: 'up', mood: 'idle' }], what: 'more errors in the editor', priority: 'idle', cooldown: 300, acts: { fidget_glance: 1 } },
  problems_clear: { on: [{ signal: 'problems', change: 'clear' }], what: 'no errors left in the editor', priority: 'idle', cooldown: 180, acts: { nod: 2, done_glider: 1 } },
  // what a working session is doing (sheet 28), told every second while the author is around and played by the mind
  // itself (mind.mjs, work): an act for the kind of the moment once the last act is over and a breath of the working
  // loop has passed, none of its acts again within `rest` seconds; an agent sent out or back goes first. Below every
  // reaction to work: those still play at once and the board plays them next.
  work_read: { what: 'reading', priority: 'idle', cooldown: 0, rest: 40, acts: { holo_read: 3, read_lookup: 2, cam_peek: 1 } },
  work_search: { what: 'searching', priority: 'idle', cooldown: 0, rest: 40, acts: { search_beam: 3, glyph_scan: 1, fidget_look: 1 } },
  work_write: { what: 'writing', priority: 'idle', cooldown: 0, rest: 40, acts: { holo_write: 3, glyph_decode: 1 } },
  work_run: { what: 'running a command', priority: 'idle', cooldown: 0, rest: 40, acts: { holo_term: 3, fidget_mark: 1 } },
  work_think: { what: 'thinking', priority: 'idle', cooldown: 0, rest: 40, acts: { think_life: 3, glyph_think: 2, holo_life: 1 } },
  // (its copies on the desk: one for each agent sent out since it last showed them, up to three)
  work_delegate: { what: 'an agent sent out', priority: 'idle', cooldown: 0, rest: 40, repeats: true, acts: { holo_delegate: 1 } },
  work_delegate_two: { what: 'two agents sent out', priority: 'idle', cooldown: 0, rest: 40, repeats: true, acts: { holo_delegate_two: 1 } },
  work_delegate_three: { what: 'three agents or more sent out', priority: 'idle', cooldown: 0, rest: 40, repeats: true, acts: { holo_delegate_three: 1 } },
  work_returned: { what: 'an agent back', priority: 'idle', cooldown: 0, rest: 40, repeats: true, acts: { holo_return: 1 } },
  // it looks at you
  waiting: { on: [{ signal: 'waiting' }], what: 'waiting for you', priority: 'you', cooldown: 3 * 60, acts: { fidget_look: 1, fidget_glance: 1 } },

  // the ones below the mind plays itself: its battery (usage), its idling (idle, busy) and its patience (tap, shake)
  battery_low: { what: 'its battery fell below a quarter', priority: 'you', cooldown: 0, repeats: true, acts: { holo_battery: 1 } },
  // near empty, it goes to charge by itself, before it runs out
  battery_charge: { what: 'its battery nearly empty: it goes to charge', priority: 'you', cooldown: 0, repeats: true, acts: { go_charge: 1 } },
  // late at night, the author still at it: it shows the time and yawns, once a night
  late: { what: 'late at night', priority: 'life', cooldown: 12 * 3600, repeats: true, acts: { holo_clock: 1 } },
  idle: { what: 'idle', priority: 'idle', cooldown: 0, acts: { ...FIDGETS, ...NOW_AND_THEN } },
  idle_late: { what: 'idle, late', priority: 'idle', cooldown: 0, acts: { ...FIDGETS, ...NOW_AND_THEN, glyph_doze: 6 } },
  // the author away: only its fidgets
  idle_away: { what: 'idle, alone', priority: 'idle', cooldown: 0, acts: FIDGETS },
  // a long working stretch never holds one pose: from a bridge older than the work signal, which sends this while the
  // author is around (the bridge's installed copy can be older than the mind it starts from the checkout)
  busy: { what: 'working a while', priority: 'idle', cooldown: 0,
    acts: { fidget_glance: 6, fidget_look: 6, fidget_stretch: 6, fidget_antenna: 6, fidget_turn: 4, holo_screen_self: 2, holo_life: 1.5, holo_self: 1, glyph_think: 1.5, glyph_decode: 1, glyph_scan: 1 } },
  // working with the author away: fewer things, and it nods off
  busy_away: { what: 'working, alone', priority: 'idle', cooldown: 0, acts: { fidget_antenna: 4, fidget_stretch: 4, glyph_doze: 8 } },
  // how it takes a touch (mind.mjs, touched): what a tap means depends on the moment, the rhythm and your history
  tap: { what: 'a tap', priority: 'you', cooldown: 0, repeats: true, acts: { tap_hello: 1 } },
  loved: { what: 'a tap, from someone it is fond of', priority: 'you', cooldown: 90, repeats: true, acts: { done_hearts: 1 } },
  look_up: { what: 'a tap while it reads: it looks up at you', priority: 'you', cooldown: 0, repeats: true, acts: { fidget_look: 1, fidget_glance: 1 } },
  knock: { what: 'a knock: who is there?', priority: 'you', cooldown: 20, repeats: true, acts: { tap_knock: 1 } },
  rhythm: { what: 'taps in a rhythm: it dances', priority: 'you', cooldown: 20, repeats: true, acts: { rhythm_dance: 1 } },
  seen: { what: 'a tap while it needs you: seen', priority: 'you', cooldown: 0, repeats: true, acts: { nod: 1 } },
  morning: { what: 'the first tap of the day', priority: 'you', cooldown: 0, repeats: true, acts: { hello: 3, glyph_eyes: 1, glyph_form: 1 } },
  stir: { what: 'a tap in its sleep: it stirs', priority: 'you', cooldown: 0, repeats: true, acts: { sleep_stir: 1 } },
  woken: { what: 'tapped again in its sleep: it wakes', priority: 'you', cooldown: 0, repeats: true, acts: { cam_wake: 1 } },
  make_up: { what: 'a gentle tap after it sulked: it makes up', priority: 'you', cooldown: 0, repeats: true, acts: { done_hearts: 1 } },
  // its patience run out (the website's outOfPatience, and on the desk being woken up too often): what each looks like
  dizzy: { what: 'out of patience: dizzy', priority: 'you', cooldown: 0, repeats: true, acts: { tap_dizzy: 1 } },
  glitch: { what: 'out of patience: a glitch', priority: 'you', cooldown: 0, repeats: true, acts: { glyph_glitch: 1 } },
  dnd: { what: 'out of patience on its charger: do not disturb', priority: 'you', cooldown: 0, repeats: true, acts: { dnd: 1 } },
  sulk: { what: 'out of patience: it minds it, and sulks', priority: 'you', cooldown: 0, repeats: true, acts: { sulk: 1 } },
  // moved hard (sheet 19): from three seconds it loosens into glyphs and forms again (the board follows a dissolve with
  // the form), less than that it is dizzy; shaken again while cross, it sulks
  shaken: { what: 'shaken: it loosens into glyphs and forms again', priority: 'you', cooldown: 0, repeats: true, acts: { glyph_dissolve: 1 } },
  jostled: { what: 'shaken a little: dizzy', priority: 'you', cooldown: 0, repeats: true, acts: { tap_dizzy: 1 } },
  // slid, tilted or nudged (the board's body already answers it): asleep, it wakes, crosser the harder; awake and
  // moved hard, it looks at you
  woken_moved: { what: 'moved in its sleep: it wakes', priority: 'you', cooldown: 0, repeats: true, acts: { cam_wake: 1 } },
  woken_rough: { what: 'moved hard in its sleep: it wakes dizzy', priority: 'you', cooldown: 0, repeats: true, acts: { tap_dizzy: 1 } },
  moved_look: { what: 'moved hard: it looks at you', priority: 'you', cooldown: 15, repeats: true, acts: { fidget_look: 1, fidget_glance: 1 } },
  spun: { what: 'spun on the desk: dizzy', priority: 'you', cooldown: 0, repeats: true, acts: { tap_dizzy: 1 } },
  shaken_cross: { what: 'shaken again while cross: it sulks', priority: 'you', cooldown: 10, repeats: true, acts: { sulk: 1 } },
};

/** Moods in which acts would break in on something: nothing plays there but these reactions. */
const TOUCHED = ['tap', 'loved', 'look_up', 'knock', 'rhythm', 'seen', 'morning', 'stir', 'woken', 'make_up', 'dizzy', 'glitch', 'dnd', 'sulk', 'shaken', 'jostled', 'shaken_cross', 'woken_moved', 'woken_rough', 'moved_look', 'spun'];
export const QUIET = {
  night: TOUCHED,
  meeting: TOUCHED,
  alert: ['waiting', ...TOUCHED],          // needs you: only looking at you, and what a touch brings
};
