# Sage in VS Code

This is a small extension for VS Code. It tells Sage what you're doing in the editor, not just what Claude Code is doing.

It talks only to Sage's bridge on your Mac, at 127.0.0.1. Nothing goes anywhere else.

## What it sends

It sends the kind of thing that happened, and nothing more.

When you save a file, it says so. Saving many files at once counts as one save.

When a task starts and ends, it says whether it was a build, a test or something else. When it ends, it adds whether it worked. It tells a build from a test by the task's group, or by its name. The name stays in the editor.

When a command ends in the terminal, it does the same. It reads the command in the editor to tell a test or a build, and sends only the kind and whether it worked. Stopping a command with Ctrl-C isn't a failure. Neither is grep finding nothing.

When you start or stop a debug session, it says so.

When you commit through VS Code, it says so. When VS Code's git sees your branch is no longer ahead of its remote, it says you pushed.

It counts the errors in the Problems panel and sends the number when it changes. It waits until the number has held for three seconds, because it flickers while you type. Each VS Code window adds a random token to it, so the bridge keeps each window's count apart. The token means nothing outside that window.

## What it never sends

Your code. A file's name or its path. A branch's name. A command or what it printed. A task's name. The text of an error.

The bridge refuses any message with anything else in it.

## What Sage does

Tests failing in the editor look the same as tests failing in Claude Code. So do builds, commits and pushes. A command that fails makes Sage jump, and then it shakes it off.

A save makes its antenna perk up. That happens at most every four minutes, and only while Claude isn't working, so saving all the time doesn't make it twitch.

When you start debugging, it scans itself for the bug. When the last error in the Problems panel goes away, it nods.

## Installing it

You need Sage's bridge running on your Mac. Then build the package from this folder and install it.

```sh
cd tools/vscode
npx @vscode/vsce package --out sage-editor-0.1.0.vsix
code --install-extension sage-editor-0.1.0.vsix
```

You don't need a publisher account for that. Reload VS Code once it's installed.

## Settings

`deskSage.enabled` turns it off. `deskSage.port` is the bridge's port, 47823 unless you changed it.

## Testing it

The tests run it against a fake VS Code and check every message it can send. No name in them ever reaches a message.

```sh
node --test tools/vscode/test/*.test.js
```

It's MIT licensed, like the rest of the tools here.
