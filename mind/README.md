# Sage's mind

A small Node process beside the bridge (`tools/buddy_bridge.py`) that chooses the act Sage plays when something happens on the author's computer. The bridge keeps everything else: the link to the board, Claude Code's hooks, the commands it reads, the calendar, Slack, the usage, the sounds and the board's moods. It tells the mind what kind of thing happened and plays what the mind answers with the board's `e <act>`; the acts are in the art, so nothing goes over Wi-Fi for them.

## The pieces

| File | What it is |
|---|---|
| `table.mjs` | The reactions, as plain data: the signals each answers, its acts with their weights, its priority and its cooldown. A new reaction is one entry. Also the vocabulary of signals below. |
| `mind.mjs` | The engine: priorities, cooldowns, no repeats, weights, acts the art lacks, its battery, its idling and its patience. |
| `site.mjs` | The website's own code for Sage's face, mood and patience (`design/site/sage-site.js`), run as it is in a `vm` context, never copied. |
| `art.mjs` | The names of the acts the art holds, read with the emulator's parser (`emulator/board.mjs`). |
| `sage-mind.mjs` | The protocol adapter: this contract on stdin and stdout. |

## The contract with the bridge (protocol 1)

JSON lines both ways. The bridge writes one object a line; the mind answers each line with exactly one line, in the order they came, carrying the same `id`. It writes nothing else and logs nothing.

The first message says which protocol the bridge speaks and what the art holds, as a file the emulator's parser reads or as the names of its acts:

```
{"id": 0, "signal": "art", "protocol": 1, "path": "/path/to/sage.bin"}
{"id": 0, "signal": "art", "protocol": 1, "acts": ["hello", "tap_hello", ...]}
-> {"id": 0, "protocol": 1, "acts": 31, "why": "the art holds 31 acts; not these of the table: ..."}
```

An answer with another protocol, or with no acts, leaves the bridge without the mind. Until the art is known, nothing is chosen.

Every other message is a signal, with the time and the board's mood as the bridge sets it, and only the context a reaction needs:

```
{"id": 7, "signal": "tests", "now": 1763300000.5, "mood": "working", "ok": false}
-> {"id": 7, "play": "work_tests_fail", "why": "tests failed"}
-> {"id": 8, "why": "done: played 40 s ago"}
```

The answer is the act to play (`play`, the name of an act the art holds; the bridge sends nothing that is not `[a-z0-9_]`) or none, and `why`, a short reason for the bridge's log: what it reacted to and which of the table's acts the art lacks, or why nothing plays.

Never in a message: a command, a prompt, a path or any output of the author's work. The bridge reads those on the machine and tells the mind only the kind of thing that happened.

### The signals

| Signal | Context | Sent when | What Sage does |
|---|---|---|---|
| `tests` | `ok` | a test command Claude ran finished (PostToolUse: worked; PostToolUseFailure: failed) | failed: `work_tests_fail`, `life_tests_fail`, `holo_tests`, `holo_screen_tests` or `glyph_glitch`, a minute apart; passed: the celebration of `done` |
| `build` | `ok` | a build command | worked: `work_build`, `life_build`, `holo_build`; failed: `glyph_glitch`, `work_tests_fail` |
| `push` | `ok` | `git push` | `life_deploy`, `done_glider` |
| `deploy` | `ok` | a deploy command | `work_deploy`, `life_deploy` |
| `conflict` | `ok` | a merge, rebase, pull or cherry-pick that failed with a conflict | `tap_dizzy`, `glyph_glitch` |
| `commit` | `ok` | `git commit` | `nod`, a minute apart |
| `rollback`, `lint`, `big_diff` | `ok` | a revert, reset or restore; a linter; a diff or show over 20 KB | nothing yet |
| `done` | `busy` | Claude stopped; `busy` when other sessions still work or wait | not busy: `done_glider`, `done_hearts`, `glyph_joy`, `holo_screen_self`, ten minutes apart, shared with tests passing |
| `compact` | | the context is compacted (PreCompact) | `glyph_rain`, `glyph_decode` |
| `hello` | | the first session after two quiet hours | `hello`, `glyph_form` |
| `oops` | | a tool call failed while working, and no signal above played an act | `work_oops`, a start it shakes off, twenty seconds apart |
| `waiting` | | a session has waited for the author more than a minute, every 30 s while it waits | `fidget_look`, `fidget_glance`, three minutes apart |
| `idle` | `around`, `late` | about once a minute while idle; `around`: the author was active in the last half hour; `late`: the night window (from midnight to eight) | mostly fidgets, now and then the camera, a hologram or the rain; late, `holo_clock` once a night and `glyph_doze` now and then; away, only fidgets |
| `work` | `kind`, `agents` | about once a second while a session works and the author is around (active in the last half hour), `kind` the kind of the moment: `read`, `search`, `write`, `run` or `think` (below); at once when an agent is sent out (`delegate`, a PreToolUse of Agent or Task) or comes back (`returned`, SubagentStop); `agents`: how many are out (SubagentStart without its SubagentStop) | an act for the kind at the next free moment (below): reading `holo_read`, `read_lookup`, `cam_peek`; searching `search_beam`, `glyph_scan`, `fidget_look`; writing `holo_write`, `glyph_decode`; running `holo_term`, `fidget_mark`; thinking `think_life`, `glyph_think`, `holo_life`; agents sent out `holo_delegate`, `holo_delegate_two` or `holo_delegate_three`, one copy of itself for each; an agent back `holo_return` |
| `busy` | `around` | every two and a half to five minutes while a session works with the author away; this bridge sends `work` instead while the author is around, but one older than it sends `busy` then too, every minute or two (the installed copy of the bridge can be older than the mind it starts from the checkout) | away, fewer things, and it nods off (`glyph_doze`); around, it looks up, glances, stretches, moves its antenna or turns, now and then shows its screen or its world as a hologram or thinks in glyphs |
| `save` | | a file saved in VS Code (the extension in `tools/vscode`) | while idle only, and at most every four minutes: its antenna perks (`fidget_antenna`) or the prompt shows on its visor (`fidget_mark`) |
| `debug` | `phase` | a debug session started (`start`) or ended (`end`) in VS Code | started: it scans for the bug (`glyph_scan`) or looks about (`fidget_look`), two minutes apart; ended: nothing yet |
| `problems` | `count`, `change` | the errors in a VS Code window's Problems panel changed, once the count has held three seconds: `up`, `down`, or `clear` (none left); the first count of a window is where it starts, not a change | up, while idle only, at most every five minutes: a glance (`fidget_glance`); clear: a nod (`nod`) or a glider (`done_glider`), three minutes apart; down: nothing |
| `usage` | `battery` | the Claude usage left (one minus the busier window's share) changed | `holo_battery` when it falls below a quarter, then not until it has been back above; `go_charge` when it is near empty (3% or less), once, before it runs out |
| `tap` | `battery`, `around` | the board felt a tap | it depends on the moment, the rhythm and your history with it (below) |
| `moved` | `strength`, `battery` | the board was slid, tilted or nudged, short of a shake (its body leans and rolls with it on the board); `strength`: the strongest move in g, a turn counting a g for every 300 degrees a second | asleep, it wakes, crosser the harder: gently `cam_wake`, from 0.3 g dizzy (`tap_dizzy`), from 0.7 g cross (`sulk`, cross a while); awake, from 0.5 g it looks at you |
| `spun` | `turns`, `battery` | the board was spun on the desk three quarters of a turn or more (its body turns against the spin on the board); `turns`: how far | dizzy (`tap_dizzy`), its patience counting a second of being taken apart for each turn, so spun again and again it runs out and sulks |
| `shake` | `seconds`, `battery` | the board was moved hard (a move over 0.3 g or a turn over 200 degrees a second, with no lull over a third of a second) for one to three seconds, said when it stops, or for three, said at once; `seconds`: how long | under three seconds, dizzy (`tap_dizzy`); from three, it loosens into glyphs and forms again (`glyph_dissolve`, which the board follows with `glyph_form`); its patience counting it as being taken apart for those seconds (the website's costliest bother), so done again and again within half a minute it runs out and sulks, cross a while; shaken again while cross, it sulks |

The mood decides what may break in: while asleep (`night`) or at a meeting's alarm (`meeting`) only what a touch brings plays, and while something needs the author (`alert`) only `waiting` and what a touch brings.

### From VS Code

The extension in `tools/vscode` posts the bridge (`POST /editor`, only from this machine) a kind and nothing more: `{kind, ok?, count?, window?}`, where `window` is a random token per VS Code window, so each window's error count is kept apart; any other key, kind or value is refused. A build or a test ending (a task by its group or its name, a terminal command by the same patterns as the bridge's) is told as `build` or `tests` with `ok`; another task or command that failed as `oops` (a status of 128 or more is a stop, Ctrl-C, not a failure; 1 from `grep`, `rg` or `diff` is an answer); a commit through VS Code and a push its git state shows as `commit` and `push`; a save, a debug session and the error count as `save`, `debug` and `problems`. A task or a test starting is only logged: Sage has no act for it yet. Never a file's name, a path, a branch, a command or its output.

### The kind of work (design/sheets/28-real-work.png)

The bridge reads each PreToolUse's tool name and keeps only its kind: Read and NotebookRead are reading; Grep, Glob, WebSearch, WebFetch and ToolSearch searching; Edit, Write and NotebookEdit writing; Agent and Task delegating. A Bash command is read on the Mac for its first program, past any `cd` and wrappers such as `nice`, as the bridge already reads it for tests and pushes: `cat`, `head`, `sed -n`, `ls` and the like are reading; `grep`, `rg`, `find` and `curl` searching; `sed -i`, `tee`, `cp`, `mv`, `mkdir` and a redirect into a file writing; anything else, and every command it reacts to when it finishes (tests, a build, a commit, a push), running. Tools with no kind (a to-do list, a question, a skill, an MCP tool) are left out.

The kind of the moment is what most of the tool calls of the last 10 seconds were: a call still running counts, and the main session's calls count double (a hook fired inside a subagent carries its `agent_id`). When nothing has started or run for 15 seconds, the session is thinking. A call is running from its PreToolUse to its PostToolUse, PostToolUseFailure or PermissionDenied (by its `tool_use_id`); one interrupted never gets its answer, so the session's Stop or next prompt ends it, and none runs longer than half an hour.

The mind plays an act for it only while the mood is working, and only at the next free moment: the last act over (the board never cuts one short) and a breath of 2 seconds of the working loop after it. None of a kind's acts plays again within 40 seconds of the last time it played, whatever played it; when every act of the kind is resting, the working loop goes on, and the mind looks again at the next signal. Agents sent out or back wait for that moment and go first, whatever the kind of the moment, within a minute; the agents sent out since it last showed them are its copies on the desk (one, two, or three for three or more). Every reaction to work (tests, a build, a push...) is above these and plays at once; the board plays it as soon as the act on screen ends.

Never in a message: the tool's input or output, a command, a path. Only the kind and a count.

## How it chooses

- Only acts the art holds, and its why names the ones of the table the art lacks.
- A reaction to work preempts one to the author, which preempts late at night, which preempts idling: while an act plays, a less urgent reaction plays nothing. The board does not cut an act short: a more urgent one waits for it to end.
- A cooldown per reaction, from its last act; and for the work signal's reactions a rest per act, from the last time it played.
- Weights: a lower weight is a rarer act.
- No repeats: none of the last six acts chosen while at least two others are left to weigh; otherwise as the website picks a pastime, each the less likely the sooner it was chosen, and never the one just chosen unless repeating it is the reaction's meaning (a tap, its battery).

## How it takes a touch

On the desk, Sage is given a way of its own to take being touched, deeper than the website's (the author gave it a free hand here). What a tap means depends on three things: the moment, the rhythm of your taps, and your history with it. Its patience is still the website's `newPatience`, `stepPatience` and `outOfPatience`, but only a plain poke spends it.

- **Asleep** (`night`): the first tap stirs it (`sleep_stir`: half an eye open, and back to sleep), the next wakes it (`cam_wake`), and woken again and again in a minute and a half it sulks.
- **A knock**, two quick taps (under 0.95 s apart, the board reports none closer than 0.6 s) after three quiet seconds: it leans to the glass and looks out to see who is there (`tap_knock`).
- **A beat**, four taps evenly spaced 0.6 to 1.6 s apart: it dances to it (`rhythm_dance`). That is play, not a bother. Once it has danced it will not again for twenty seconds, and more of the same is poking again.
- **While it needs you** (`alert`): your tap is "seen it" (the bridge snoozes the alert), and it nods (`nod`).
- **While it reads** (`working`): it looks up at you (`fidget_look`, `fidget_glance`), and back to its book.
- **The first tap of a new day**, with you around: a greeting (`hello`, `glyph_eyes`, `glyph_form`).
- **Otherwise a tap is a poke**: `tap_hello` while its patience lasts. A poke in the middle of an act is being gone to and costs more; on its charger (battery at 3% or less) it costs more too.
- **Running out**: picked up (a shake, which the board does not feel yet), it is dizzy (`tap_dizzy`); gone to in the middle of an act, it glitches (`glyph_glitch`); on its charger, do not disturb (`dnd`: its shutter comes down); otherwise it minds it and sulks (`sulk`: it turns away, glances back to see if you are watching, and turns away again). Then it is cross for 30 to 50 seconds, as on the website, and taps are answered with the website's own words for it.
- **A grudge, and making up**: after running out it holds a grudge; once the crossness has passed, a gentle tap (2.5 s or more after the one before) makes up, with hearts (`done_hearts`).
- **Fondness**: gentle taps warm it a little, the first of the day more, making up more still, and running out cools it; it fades by half every eight hours. Fond of you (above 0.6), about one tap in three is answered with hearts instead of a hello.

When the art lacks the act for a moment, or the moment has just played, the tap is a plain poke instead.

## The contract with the art

Only the names of the acts it holds. Their lengths, when the parser gives them, only tell the mind how long Sage is busy; an art given by name alone is taken as four seconds an act.

## Running it

The bridge starts it with the art the board or the emulator plays, and starts it again if it stops (after 2 seconds, doubling up to 5 minutes). In `~/.desk-buddy/config.json`, `"mind": false` turns it off, `"mind": "<path>"` runs another `sage-mind.mjs`, and `"node": "<path>"` names Node when the login item's PATH has none. Without it, or when it is slow (no answer in 300 ms) or stops, the bridge does what it did before the mind and logs the trouble once.

```sh
cd mind && node --test            # the engine, the protocol and the contract
node mind/checks/e2e.mjs          # the real bridge and mind, the page in headless Chromium (about two minutes)
```
