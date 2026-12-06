# Every interaction, in every state

What the board does with each input in each state it can be in, read from `firmware/src/main.cpp` and `firmware/src/motion.h` (and their twins `emulator/board.mjs` and `emulator/motion.mjs`). Each cell says what Sage or the clock does and what the board tells the bridge. Every non-empty cell is a test of its own in `emulator/tests/interactions.test.mjs`, named `<input> / <state>`, run against Sage's art on a fake clock, so a failure names the interaction that broke. When this page and the code disagree, the code is right and this page is stale.

## The states

- **Idle, working, waiting on you, another mood**: Sage in a mood's loop with the bridge there. Another mood is done, meeting, letter or awake, which the board treats alike: a loop and nothing of its own. Working slides into longhaul after 10 minutes, and waiting on you starts as alert and becomes waiting after 45 s (`autoBehaviour`).
- **Asleep at night**: the night mood with the bridge there (it dims, `backlight`).
- **Offline**: no word from the bridge for a minute, or never since boot (`runOffline`, `hostAlive`). By day it idles and fidgets on its own.
- **Offline, asleep at night**: offline in the night hours, by the internet's clock or the last heartbeat's (`nightNow`, `asleep`).
- **An act playing**: an event under way, such as one the bridge sent with `e`.
- **A mood changing**: a transition between moods under way.
- **The clock by hand**: the clock showing, put on by three taps, a twist or `C` (`clockByHand`). Only a double tap, a shake, a twist or `C` takes it away.
- **The clock by itself**: the clock showing as a screen saver (`idleClock`): 3 minutes idle (`C idle`) with two fidgets played. Anything happening takes it away (`stirred`).
- **The clock coming**: Sage dissolving into the rain, or the time forming (`CLOCK_LEAVING`, `CLOCK_FORMING` in `clockStep`).
- **The clock going**: the time falling apart, or the rain waiting for Sage's form (`CLOCK_UNFORMING`, `CLOCK_RETURNING`). It is the clock until `glyph_form` starts.
- **The demo**: `s demo`, every mood and act in turn (`runDemo`).

## The table

Words used in the cells:

- **told `x`**: the board says `x` to the bridge.
- **the mind decides**: the board only tells the input, and the bridge's mind chooses what plays.
- **the clock comes**: Sage dissolves into the rain (`glyph_dissolve`, through the transition to idle first if it is in another mood) and the time forms out of the rain. **The clock goes**: the time falls apart into the rain and Sage forms out of it (`glyph_form`), then goes on to the mood the board is in. Nothing cuts: a change asked for in the middle of either finishes the one under way first (`clockStep`).

| Input | Idle | Working | Waiting on you | Another mood | Asleep at night | Offline | Offline, asleep at night | An act playing | A mood changing | The clock by hand | The clock by itself | The clock coming | The clock going | The demo | Decided in |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A tap | told `tap`; the mind decides | told `tap`; the mind decides | told `tap`; the mind decides | told `tap`; the mind decides | told `tap`; the mind decides | told `tap`; Sage answers with one of the art's `tap_` acts, never the same twice running | told `tap`; Sage wakes and answers, and stays awake 5 minutes | told `tap`; the mind decides | told `tap`; the mind decides | nothing: neither told nor answered | the clock goes; told only `clock off` (the tap is spent on that) | nothing | nothing | told `tap`; the mind decides | `imuTask` (the tap rule: over the threshold, the cube calm, not shaking, 600 ms after the last tap), `loop`, `playEvent`, `pickAct`, `stirred` |
| Two taps (the second 100 to 600 ms after the first) | one tap, told `tap` | one tap | one tap | one tap | one tap | one tap, answered | one tap, wakes | one tap | one tap | the clock goes; told `clock off` | the first tap takes it away (`clock off`), the second adds nothing | told `clock off`; the clock forms all the same, then goes | nothing | one tap | `imuTask` (the run of knocks), `loop` (`doublePending`) |
| Three taps (each 100 to 700 ms after the last) | told `tap`, `taps 3`, `clock on`; the clock comes, by hand | the same, through the transition to idle | the same | the same | the same | the same; the tap's answer is cut short for the dissolve | the same: the first tap wakes it, then the clock comes | the same; the act is cut short for the dissolve | the same, after the transition | told `clock off` at the second tap, then `taps 3`: the clock goes | told `clock off` at the first tap, then `taps 3`: the clock goes | told `clock off`, `taps 3`: the clock forms, then goes | told `taps 3`; nothing more | the same as idle; the demo walks its moods under the clock and its acts are refused | `imuTask` (the third knock is never a tap of its own), `loop` (`triplePending`) |
| A tilt (side to side), or a tip toward you or away | Sage keeps its balance; told `moved <g>` as it settles, there and back (about 0.17 g a tilt, 0.14 a tip) | the same | the same | the same | the same; the mind decides | the same; nothing plays | told; it wakes: `cam_wake` under 0.3 g, `tap_dizzy` under 0.7, `sulk` above | the same; the balance shows over the act | the same | told; the clock does not lean | told; the clock goes (`clock off` after the first `moved`) | told; nothing else | told; nothing else | the same as idle | `motion.h` (`movedPending`, the pendulums), `loop` (`balancing`), `asleep`, `stirred` |
| A slide (pushed and stopped, and back) | Sage rolls on its wheels and comes back; told `moved <g>` twice (about 0.68 g) | the same | the same | the same | the same | the same | told; it wakes dizzy (`tap_dizzy`) | the same | the same | told; the clock does not roll | told; the clock goes | told | told | the same | `motion.h` (`slide`), `loop` (`rollPicture`), `stirred` |
| A short shake (1 to 3 s) | told `shake <s>`; the mind decides | the same | the same | the same | the same | told; Sage is dizzy (`tap_dizzy`) | told; it wakes dizzy | told | told | told `shake <s>`, `clock off`: the clock goes, and nothing else (no dizzy, no dissolve of Sage's own, not counted as waking it) | told `shake <s>`, `clock off`: the clock goes, the same way | told `shake <s>`, `clock off`: it forms, then goes | told; nothing else | told | `motion.h` (`shakePending`), `loop` |
| A long shake (3 s or more) | told `shake 3.0` at 3 s; the mind decides | the same | the same | the same | the same | told; Sage falls apart into the rain and forms again (`glyph_dissolve`, `glyph_form`) | told; it wakes the same way | told | told | told `shake 3.0`, `clock off`: the clock goes, and nothing else | told `shake 3.0`, `clock off`: the clock goes, the same way | told `shake 3.0`, `clock off`: it forms, then goes | told; nothing else | told | `motion.h`, `loop` |
| A spin (three quarters of a turn or more) | its body turns against the spin; told `spun <turns>`; the mind decides | the same | the same | the same | the same | told; Sage is dizzy | told; it wakes dizzy | told | told | told; nothing else | told; the clock goes | told | told | told | `motion.h` (`spinSum`, the turned poses), `loop` |
| A twist (a quarter out and back, let go) | told `twist <deg>`, `clock on`: the clock comes, by hand | the same | the same | the same | the same | the same | the same | the same, after the act (not cut short) | the same, after the transition | told `twist <deg>`, `clock off`: the clock goes | the same: the clock goes | told `clock off`: it forms, then goes | told `clock on`: it forms again | the same as idle | `motion.h` (the twist's rule), `loop` (`twistPending`) |
| Picked up | No input of its own: nothing in `motion.h` tells a lift. Lifted, the cube reads as a move; waved, as a shake. | | | | | | | | | | | | | | `motion.h` |
| `s <mood>` (the bridge) | goes to it through its transition; answers `ok mode=...` | the same | the same | the same | wakes to it | answers `resync`, then goes to it | the same | the mood comes after the act | goes on from the mood it lands in | the mood underneath; the clock stays | a mood other than idle: the clock goes (`clock off`), and Sage comes back in it | the mood underneath; the clock still comes | Sage comes back in it | ends the demo | `handleLine` (`s`), `setTarget`, `settle`, `idleClock` |
| `s demo` | starts the demo | the same | the same | the same | the same | `resync`, then the demo | the same | the same | the same | the demo walks its moods under the clock; its acts are refused | the clock goes (`clock off`) | under the clock | under the clock | starts it again from its next step | `handleLine`, `runDemo`, `idleClock` |
| `e <act>` | plays it (an act from idle takes the board to idle first) | the same | the same | the same | the same: it wakes for it | `resync`, then plays it | the same | plays after the one playing | plays after the transition | `err the clock is showing`; not played | told `clock off`, then `err the clock is showing`: the clock goes; the act is not played (a fidget leaves the clock) | `err the clock is showing` | `err the clock is showing` | ends the demo and plays it | `handleLine` (`e`), `playEvent`, `stirred` |
| `C` | `ok clock=on ...`: the clock comes, by hand | the same | the same | the same | the same | `resync`, then `ok clock=on ... time=--:--` if it never had a time | `resync`, then the clock comes | the clock comes after the act | the clock comes after the transition | `ok clock=off ...`: the clock goes | `ok clock=off ...`: the clock goes | `ok clock=off ...`: it forms, then goes | `ok clock=on ...`: it forms again | the clock comes, as by three taps | `handleLine` (`C`), `clockStep` |
| `C a`, `C b`, `C c` | the look, kept on the board (`clockSave`); answered | the same | the same | the same | the same | `resync`, then the same | the same | the same | the same | the same; the clock shows the new look at once, with no change of the time | the same | the same | the same | the same | `handleLine` (`C`), `clockChanging` |
| `C idle <minutes>` | the screen saver's wait, kept; answered | the same | the same | the same | the same | `resync`, then the same | the same | the same | the same | the same | the same; the clock showing stays, even with 0 | the same | the same | the same | `handleLine` (`C`), `idleClock` |
| Nap (the bridge's `s night`) | to night: it dozes and dims | the same | the same | the same | already there: nothing | `resync`, then night | the same | night after the act | night after the transition | night underneath: it dims and the ink turns green | the clock goes (`clock off`), and Sage dozes | night underneath | Sage comes back asleep | ends the demo | `handleLine` (`s`), `backlight`, `idleClock` |
| `h` (the bridge's heartbeat) | the time of day; no answer | the same | the same | the same | the same | `resync`: back with the bridge, its antenna lit with a ring; a `hello` if it had the bridge before and is awake | `resync`; no hello, as it sleeps | the same as idle | the same as idle | the time; no answer (a `hello` owed to a return is dropped while a clock shows) | the same | the same | the same | the same | `handleLine` (`h`), `heardFromHost` |
| The bridge silent for a minute | offline: Sage falls apart into the rain and forms again, then idles on its own, its antenna dark | the same, the mood forgotten | the same | the same | offline; it sleeps on, no rain | (already offline) | (already offline) | the rain after the act | the same as working | offline; the clock stays, no rain | offline; the clock stays | offline; the clock still comes | Sage comes back, then the rain as in idle | offline; the demo goes on | `runOffline`, `hostAlive` |

## The commands that change nothing shown

These answer the same in every state, and nothing on the screen changes; each has a test in `emulator/tests/interactions.test.mjs` in two states, idle and the clock by hand.

| Command | What it does | Decided in |
|---|---|---|
| `o <working> <waiting> <unseen>` | the corner marks' counts; over a clock every mark shows, as no mood does | `handleLine` (`o`), `overlayVisible` |
| `c <RRGGBB>` | the body colour, faded to in about a second | `handleLine` (`c`) |
| `T <g>` | the tap threshold | `handleLine` (`T`) |
| `i` | the motion sensor: its peak jolt, the taps, the threshold | `handleLine` (`i`) |
| `g` | which way is up, the body's lean, pitch and turn, the roll, the move and the spin | `handleLine` (`g`) |
| `?` | what plays, the frame rate, the draw time, memory | `reply` |
| `M <0\|1>` | with 1, every turn the board followed is told as it closes (`turn out=... twist=<0\|1>`) | `handleLine` (`M`), `motion.h` (`turnPending`) |
| `D <0\|1>` | with 1, every frame's draw time is told (`fd <act> <frame> <us>`; a clock frame as `fd clock`). Not in the emulator | `handleLine` (`D`), `loop` |
| `K` | a checksum of every instruction frame, for checking the renderer on the board. Not in the emulator | `checksumFrames` |
| `W`, `w ...` | Wi-Fi: its state, or its details saved (USB only, then a restart) | `wifiReport`, `setWifi` |
| `X` | a tap, as the tap row, except that it sets the tap directly: three `X`s are three taps, never three taps running, and none is a double tap | `handleLine` (`X`), `loop` |
| anything else | `err unknown command` | `handleLine` |

Every command but `w` and `W` counts as hearing from the bridge (`heardFromHost`), so a command sent to a board offline brings it back first, with `resync`.
