# Desk Sage in VS Code

This extension puts Sage in VS Code. You see what Sage is doing on your desk, you can ask it for things, and VS Code tells Sage what you're doing in the editor.

It talks only to Sage's bridge on your Mac, at 127.0.0.1. Nothing goes anywhere else.

## The panel

Sage's head in the Activity Bar opens the panel.

At the top is Sage now. The picture is live. The panel runs a replica of the board, fed the same art and the same lines the bridge sends the real one, so you see the board's own pixels. It shows Sage's mood, what it's playing, how it's connected, its battery (the Claude usage you have left) and its clock. Below that are the last few things it reacted to.

Under Do you'll find the everyday things. You can put the clock on and take it off, send Sage for a nap and wake it, and play any act from its art. Type to find one. The two readouts show the board's own lines as it says them. Turns is every turn it followed on the desk. Frames is how long each frame took to draw, in amber when it went over a frame's 41 ms.

Settings is folded. In it you set the clock's look, the minutes before the screen saver, how hard a knock must be to count as a tap, the mind on or off, and how long a Slack letter stays. You also choose what this editor tells Sage.

Every button shows it was pressed, waits, and then says what happened. When something fails, it says why and what to do. If the bridge isn't running, or Sage isn't connected, the panel says so and keeps working with what it can.

You can do all of it from the keyboard. Every control has a name a screen reader reads, and a tooltip in plain words.

## The status bar

Sage's head and its mood sit in the status bar. A filled dot means USB, a ring means Wi-Fi, and a struck circle means it can't be reached. Hover for a summary and the everyday actions. Click to open the panel.

## Commands

Everything is in the Command Palette under Desk Sage. Play Act... opens the art's acts, each with what it's for.

## Getting started

Get Started walks you through the bridge, Claude Code's hooks, finding Sage, and what the editor tells it.

## What it sends from the editor

It sends the kind of thing that happened, and nothing more.

When you save a file, it says so. Saving many files at once counts as one save.

When a task or a terminal command ends, it says whether it was a build, a test or something else, and whether it worked. It tells a build from a test by the task's group, by its name, or by the command. The name and the command stay in the editor. Stopping a command with Ctrl-C isn't a failure. Neither is grep finding nothing. Tasks starting are told only if you ask for it.

When you start or stop a debug session, it says so.

When you commit through VS Code, it says so. When VS Code's git sees your branch is no longer ahead of its remote, it says you pushed.

It counts the errors in the Problems panel and sends the number when it changes. It waits until the number has held for three seconds, because it flickers while you type. Each VS Code window adds a random token, so the bridge keeps each window's count apart.

## What it never sends

Your code. A file's name or its path. A branch's name. A command or what it printed. A task's name. The text of an error.

The panel never talks to the bridge itself. Only VS Code's extension host does, and the bridge refuses anything else.

## Installing it

You need Sage's bridge running on your Mac. Then build the package from this folder and install it.

```sh
cd tools/vscode
npx @vscode/vsce package
code --install-extension desk-sage-0.2.0.vsix
```

You don't need a publisher account for that. Packaging copies the emulator's board and the list of acts into the extension first, so it doesn't need this checkout once it's installed. Reload VS Code once it's in.

## Building its pictures

The pictures are made from Sage's own measurements and drawing code. You only need this if they change.

```sh
python3 -m pip install fonttools      # once, for the icon font
python3 tools/vscode/build/icons.py   # Sage's head in one colour, and the font
node tools/vscode/build/art.mjs       # the icon and the walkthrough's pictures
```

## Testing it

The tests run it against a fake VS Code and a fake bridge. The preview opens the real panel in Chromium in both themes and checks its controls.

```sh
node --test tools/vscode/test/*.test.js
node tools/vscode/build/vendor.mjs && node tools/vscode/build/preview.mjs /tmp/sage-panel
```

## Licences

The code is MIT. Sage's pictures in `media/` are Sage's art, under CC BY-NC-ND 4.0. [LICENSE.md](LICENSE.md) says which is which.
