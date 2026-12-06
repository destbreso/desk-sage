# Your own character

The firmware plays any character that follows its contract. Sage is one. This guide shows how to make another one and put it on the device. You don't change the firmware or the bridge.

## What it means

A character is a web page that draws it on a 240 by 240 canvas, mood by mood and act by act. `tools/export_frames.py` opens that page in headless Chrome, records every frame and bakes them all into one `.bin` file. The firmware plays that file. The firmware, the bridge and the emulator don't know who they're drawing. They only know moods and acts by their names.

So you write one page, bake it and flash the result.

Start from the test card in `emulator/testcard/`. It's a page like that, with a plain shape for each mood and no character at all. It's MIT, like the rest of the engine. Keep the engine's notice (`LICENSE`) if you share your build.

## The contract

### The page

The bake reads `window.__lump`. The name is left over from the engine's first character, Lump (`docs/ROADMAP.md` says why it hasn't been renamed). Set it with plain scripts before the page ends. The bake adds its own script after your page and calls these members straight away (`EXPORT_JS` in `tools/export_frames.py`).

| Member | What the bake does with it |
|---|---|
| `meta()` | Returns `{moments, seqs}`. `moments` lists your moods in order, each as `{name, base}`, where `base` is the index of its base mood. `seqs` lists every sequence as `{key, name, kind, from, to}`. `kind` is 0 for a mood's loop, 1 for a transition and 2 for an act. `from` and `to` are mood names. The board knows a sequence by its `name`, and `key` is yours. |
| `seqLen(key)` | How many ticks the sequence lasts. A tick is 1/24 of a second. |
| `at(key, tick)` | For a loop, `{id}`: the drawing shown at that tick. |
| `atSeq(key, tick)` | The same, for a transition or an act. |
| `fxFor(id)` | Its answer goes back to `render` as the second argument, for transitions and acts. It can be anything. |
| `render(ctx, fx, id, tick)` | Draws drawing `id` on a 240 by 240 canvas context. |
| `setTint(hex)`, `setLine(style)` | Called once before baking. `setTint` gets the body colour's marker (see below). `setLine` can do nothing. |
| `CLIPS` | Only used by `--define`: an object the bake adds sequences to. |

The way the bake records adds two rules. First, before anything else it renders `at('idle', 0)` once, so the page needs a mood called `idle`. Second, the canvas isn't reset between frames, so `render` must set everything it relies on. The test card's `render()` resets the transform, sets round line caps and joins, alpha 1 and no dash, and fills the screen black.

The bake stores frames with the same canvas calls only once. So it costs nothing to show the same drawing again.

### Moods

The bridge and the board ask for moods by name. These are the names they use (`_pick_mood_locked` and `base_locked` in `tools/buddy_bridge.py`, and `autoBehaviour` and `runOffline` in `firmware/src/main.cpp`).

| Mood | Who asks for it | When |
|---|---|---|
| `idle` | The bridge, and the board on its own | Nothing is going on, or the board has lost the bridge |
| `working` | The bridge | A Claude Code session is working |
| `alert` | The bridge | A session needs you |
| `done` | The bridge | A session finished (for 3.5 or 8 seconds) |
| `awake` | The bridge | Something finished that you haven't looked at yet |
| `night` | The bridge, and the board on its own if it knows the time | Midnight to 8, or after a nap. The backlight dims. |
| `meeting` | The bridge | A meeting from your calendar starts |
| `letter` | The bridge | A direct message from someone on your Slack list |
| `waiting` | The board | After 45 seconds in `alert` |
| `longhaul` | The board | After 10 minutes in `working` |

The firmware doesn't insist on any of these names. If it's asked for a mood your art doesn't have, the board answers `err unknown mood` and stays where it is. It only moves to `waiting` and `longhaul` if your art has them. Your character just won't show what it isn't drawn for. About moods, `parseArt` in `main.cpp` checks three things:

- There are at most 12 moods.
- Each mood has exactly one loop, a sequence of kind 0 whose `from` and `to` are both that mood. An art with a mood and no loop is refused.
- Each base is one of your moods.

Put `idle` first, because the board boots into the first mood.

Make `alert` the base of `waiting`, and `working` the base of `longhaul`, as the test card does. Then when the bridge asks for `alert` again after the board has moved on to `waiting`, the board stays in `waiting` (the `s` command in `handleLine`).

### Loops and transitions

A mood's loop plays until another mood is asked for. Then the board plays a drawn transition, and it never cuts while it has one. `nextHop` in `main.cpp` finds the way. The first choice is a transition straight to the target. If there's none and the current mood isn't its own base, it takes the transition to its base. Failing that, it takes the transition to the target's base. If none of those is drawn, the board cuts, and the emulator lists it as a problem.

There are two simple ways to always have a route. The test card draws a transition each way between every pair of base moods, plus each of `waiting` and `longhaul` to and from its base: 60 transitions. Or make `idle` the base of every other mood (`waiting` and `longhaul` keep theirs, as above) and draw one transition each way between each mood and its base: 18 transitions, and every route goes through `idle`.

You can name transitions any way you like. The board finds them by their `from` and `to`.

### Acts

An act is a sequence of kind 2 whose `from` and `to` are both its home mood. It plays once, and then the board goes back to the loop. If the board is in another mood, it first walks to the act's home through transitions. After the act it stays there until the bridge asks for a mood again, which the bridge does 8 seconds after every act it sends (`event` and `resync_at` in `tools/buddy_bridge.py`).

You can draw a version of an act for a mood, named `<name>_<mood>`, so it plays without leaving that mood. When the board is asked for `oops`, it plays `oops` if it exists, else the version for the mood it's in or heading to, else the version for that mood's base (`playEvent`).

Use lowercase letters, digits and underscores in names, because the board lowercases every command it gets (`handleLine`).

The firmware and the bridge use these names. All of them are optional.

| Act | When it plays | Without it |
|---|---|---|
| `tap_*` (any act whose name starts with `tap_`, except `tap_dizzy`) | You tap the glass and the board picks the answer. It picks when it's offline, or when the bridge runs without Sage's mind (below). It goes for one drawn for the current mood first, then one for its base, then any of them, and it won't pick the same one twice in a row if it has another (`pickAct`). | Nothing happens for a tap |
| `fidget_*` | Every 40 to 90 seconds while idle and offline. Also when the bridge, without the mind, wants something to happen: about once a minute while idle, every minute or two while working. Picked the same way. | Nothing happens |
| `hello` | The bridge comes back after being lost (unless it's asleep), or a session starts after two quiet hours | Nothing happens |
| `oops` | A tool call fails while a session works (sent by the bridge, without the mind) | Nothing happens |
| `glyph_form` | Right after boot, straight after `glyph_dissolve`, and when the clock gives way to your character again | It starts in its first mood's loop, and after the clock it's back at once |
| `glyph_dissolve` | The board decides it's lost the bridge (a minute without a word), or it's shaken for 3 seconds or more while offline. The board follows it with `glyph_form`. On the way to the clock it's followed by the clock instead. | It goes straight to `idle`, and the clock forms at once |
| `tap_dizzy` | A shake under 3 seconds or a spin. Offline the board plays it itself; with the bridge and no mind, the bridge sends it. Also when it's moved between 0.3 and 0.7 g in its sleep, offline. | Nothing happens |
| `cam_wake` | It's moved gently (under 0.3 g) in its sleep, offline | Nothing happens |
| `sulk` | It's moved hard (0.7 g or more) in its sleep, offline | Nothing happens |

The `glyph_` names come from Sage, who forms out of a rain of glyphs. To the board they only mean "appear" and "go". Yours can appear and go any way you like.

The clock is made of Sage's rain. A quarter turn on the desk, or `C`, swaps your character for the time, and the board draws it from the glyphs in your art's atlas that are the rain's 78 characters. It knows them by a print of each one's bitmap (`firmware/src/clock_cells.h`, written by `tools/clock_cells.mjs`). If your art holds none of them, there's no clock: a quarter turn is only told to the bridge, and `C` answers an error.

`balance` isn't an act. It's a set of single frames the board shows instead of what's playing while the cube is tilted, pushed or spun (`parseArt` and `loop` in `main.cpp`). It holds 39, 78 or 117 frames. Frame `3 * k + m` leans `(k - 6) * 5` degrees, with `k` from 0 to 12, positive when the top leans to the right of the picture as drawn (`motion.h`). `m` is 0 while it swings left faster than 40 degrees a second, 1 while it's nearly still, and 2 while it swings right. The next 39 frames do the same forward and back, positive toward you. The last 39 turn it on the desk, `(k - 6) * 10` degrees. With 39 frames only the lean answers, with 78 the lean and forward and back, and with 117 all three. Without `balance` the body doesn't answer, but the board still slides the whole picture sideways when the cube is slid (`rollPicture`).

`s demo` plays every mood and every act in turn.

### Who chooses the acts

The bridge can run Sage's mind beside it (`mind/`). The mind chooses from a table of Sage's own act names (`mind/table.mjs`, such as `tap_hello`, `fidget_glance` and `work_tests_fail`), and its patience is Sage's own code from `design/site/`, which is under Sage's license. It only plays acts your art holds. When your art holds none of the acts for a moment, it plays nothing, and the bridge doesn't fall back to the board's own choice. A bake of the test card shows this: with the mind running, a tap, idle time, work, a shake and a failed tool call all got nothing. Only `hello` played, because the name matches.

So turn the mind off for your character with `"mind": false` in `~/.desk-buddy/config.json`. Then the bridge works as it did before the mind. It sends `hello` and `oops` by name. It sends `tap` and `fidget` and lets the board pick one. For a shake it sends `tap_dizzy`, or `glyph_dissolve` from 3 seconds on, and for a spin it sends `tap_dizzy`. The bridge's installer keeps that setting (`tools/install_bridge.sh`).

### Drawing for the board

- Draw on black. On the prism, black becomes clear glass, so your character floats.
- The board draws most frames itself, from the canvas calls the bake recorded (`firmware/src/vec.h`). It handles paths, arcs, ellipses, rectangles, rounded rectangles, fills, strokes, clips, transforms, solid colours, alpha and dashes. Strokes need round caps, with round or miter joins. A frame that uses anything else (a gradient, an image, a shadow, a blend mode, other line caps) is stored as pixels, and so is a frame the board's renderer can't match closely enough. It still plays, but it takes far more room. The bake's report lists the drawings stored as pixels under `named_drawings.with_pixel_frames`.
- A frame that's only an opaque fill of the whole screen plus text is stored as glyphs, drawn from an atlas of up to 256 texts (`firmware/src/glyphs.h`).
- Round lengths to 1/16 of a pixel and scales to 1/256, as the test card's `q16` and `q256` do. That's what the bake stores, so the board draws what the browser drew.
- The body colour. When baking, `setTint` gives the page `#FF00FF`. Draw in that colour anything that should take the body colour. The board repaints it when the bridge sends one: orange by default, warming toward red as your Claude usage fills up, blue before a meeting. The board treats any pink or purple as the marker (`recolor` in `main.cpp`), so keep other pinks and purples out of your character. Glyph frames keep their colours.
- The light that shows the link (optional). If a frame calls `ctx.anchor(x, y, r)`, the board knows where a small round light is: its centre and radius, in screen pixels, not through the transform. It uses that light to show the bridge is gone: the light goes dark, with a faint ring every four seconds, and a bright ring comes when the bridge is back (`firmware/src/antenna.h`). The bake's recorder adds `anchor`, but a normal canvas has none, so check it's a function before you call it. Only frames stored as instructions keep the mark. With no mark, the board draws a small unplugged cable in the bottom-right corner instead.
- The board draws small marks of its own in three corners when several sessions are busy (`drawOverlay`). Keep the corners quiet.

### Limits

- At most 12 moods, 750 sequences, 65,535 different frames and 256 glyphs (`parseArt`, and `MAX_SEQS` in the bake).
- 24 frames a second, 240 by 240 pixels.
- The file must fit the art partition, 12,451,840 bytes (`firmware/partitions_sage.csv`), and `tools/ota.py` checks it does. The test card's 787 frames bake to about 52 KB. Sage's art is about 4 MB.

## From the test card to your character

1. Clone this repository. Copy the test card to a folder of your own, outside `design/`:

```sh
mkdir mychar && cp emulator/testcard/index.html mychar/index.html
```

2. Draw. In your copy, `pose(c, m, ph)` draws mood `m` at phase `ph` of its loop (0 to 1), and `draw()` draws the transitions and acts. Replace their shapes with your character. Keep `MOODS`, `BASE`, `seqs()` and the object at the end, because they're the contract. `LOOP_LEN` and `TRANS_LEN` set the lengths. The bar under each shape is drawn in the tint, so use it for the part that should take the body colour, or remove it.
3. Add acts. Each entry in `EVENTS` is an act: its name, its home mood, a drawing that `draw()` handles and its length in ticks. Give them the names in the table above.
4. Look at it. Open `mychar/index.html` in a browser to see every mood's loop side by side.
5. Bake it:

```sh
python3 tools/export_frames.py --bake --page mychar/index.html --out mychar/mychar.bin
```

The bake needs Python 3, Google Chrome (or `CHROME` set to a Chrome or Chromium binary) and `clang++`, which a Mac gets with Xcode's command line tools. It checks every frame against the board's own renderer, compiled for your computer. It serves the page from the page's folder, so keep the page's files next to it. It prints a report, then writes the file. A copy of the test card with one colour changed baked in a few seconds, and the emulator's board played every mood from every other mood without a cut.

## Trying it

In the emulator, driven by the bridge as the board would be:

```sh
python3 tools/buddy_bridge.py --emulator --art mychar/mychar.bin
```

Open http://127.0.0.1:47823/emulator/. Set `"mind": false` first (see above). With the Claude Code hooks installed, your own sessions drive it (the README's "Let your own Claude Code drive it").

Or without the bridge: run `python3 -m http.server` at the root of the repository, open http://127.0.0.1:8000/emulator/, and load your file with Load .bin (or open the page with `?art=../mychar/mychar.bin`). It then lives offline, the way it does on a charger.

Then:

- Type `s demo` in the Serial box to play every mood and every act in turn.
- `s <mood>` and `e <act>` ask for one. As you type, the box suggests your art's moods and acts.
- A click is a tap. The buttons tilt, shake and spin it.
- Under the board, the page lists anything the board would get wrong with your art, such as a transition it would have to cut.

To check that the board draws exactly what the emulator shows, run every instruction frame through both the emulator and the firmware's own renderer:

```sh
node emulator/checks/vec_fidelity.mjs mychar/mychar.bin
```

`emulator/README.md` covers everything else on the page.

## Putting it on the board

`tools/flash.sh`, `tools/ota.py` and the bridge's installer all use `firmware/data/sage.bin`. So bake into it (it's the default `--out`), and they all find your character there. That replaces the bake of Sage in your clone.

```sh
python3 tools/export_frames.py --bake --page mychar/index.html
```

- The first install goes over a USB cable that carries data. `tools/flash.sh` builds the firmware and writes it along with your art (`docs/BUILD.md` has the rest).
- Once Wi-Fi is set up (`tools/wifi_setup.py`), `python3 tools/ota.py --art` sends only the art, and only if it changed. The board checks its hash, restarts and plays it. If it can't read the file, it says so on the glass and stays reachable over Wi-Fi so you can send a good one.
- `tools/install_bridge.sh` points the bridge at the same file, so the bridge knows your acts. Set `"mind": false` in `~/.desk-buddy/config.json`.

The board still calls itself `sage.local` and says `sage ready` when it boots. Those names belong to the firmware, not your art.

What's been checked on a real board is Sage: `tools/flash.sh` and `tools/ota.py` put it there and keep it updated. No other character has been on a board yet. The test card has only run in the emulator.

## What not to do

- Don't start from `design/`. That's Sage, and Sage's art is under CC BY-NC-ND 4.0 (`LICENSE-ART.md`). You can run Sage as it is, but you can't change it, redraw it, give it new acts or make it part of another character. The license covers everything in `design/`, the frames baked from it (`firmware/data/sage.bin` and any clip) and Sage's pictures in `gallery/`. Start from the test card, which is MIT.
- Leave Sage's mind off. Its reactions are named after Sage's acts, so it would play almost nothing of yours. And its patience is Sage's own code from `design/site/`, under Sage's license.
