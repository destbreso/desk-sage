# Sage's license (the character and its art)

Sage is the robot companion of destbreso.com. It isn't open source, but you can build a device of your own and run Sage on it, just as it is.

**Sage**, the character (its look, its face and eyes, its personality, and the way it moves and reacts as drawn and animated here), every drawing and animation of it, the frames baked from them, and its voice and sounds are © 2026 David Estévez, licensed under [Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International (CC BY-NC-ND 4.0)](https://creativecommons.org/licenses/by-nc-nd/4.0/).

That covers:

- everything in `design/`, where Sage is drawn as code;
- the clock, which is Sage's look and its glyph engine as the board and the emulator run them: `firmware/src/clock.h`, `firmware/src/clock_cells.h`, `emulator/clock.mjs`, `emulator/clock_cells.mjs` and `tools/clock_cells.mjs`, which writes the cells;
- the frames baked from it, such as `firmware/data/sage.bin` and any clip file;
- the pictures of the VS Code extension in `tools/vscode/media/`: its icon, Sage's head in one colour and the icon font made from it, and its walkthrough's pictures (`tools/vscode/build/` makes them, and is MIT);
- its voice and sounds, and whatever the tools in this repository render from them;
- the pictures and recordings of Sage in `gallery/` and anywhere else in this repository.

In plain words:

- You can build the device from this repository and run Sage on it, as it is, and you can share Sage as it is, as long as no money is involved. Baking its frames from `design/` and flashing them onto a board is fine: the license counts a change of format as no change at all (section 2(a)(4)).
- Credit it as "Sage by David Estévez", with a link to destbreso.com or to this repository.
- You can't share Sage changed: recoloured, redrawn, given new acts, or made part of another character, project or product.
- You can't use Sage to make money, or to sell something.

For anything the license doesn't allow, ask through [destbreso.com/contact](https://destbreso.com/contact).

Everything else (the firmware that plays Sage, the Mac bridge and tools that drive it, the web emulator and the enclosures) is MIT: see `LICENSE`. That code comes from Joe Bentham's [desk-buddy](https://github.com/joebentham/desk-buddy) and Chris Simpkins's [fork of it](https://github.com/csimpkins22/desk-buddy). Their project played a character of Joe's called Lump. None of Lump's art is part of this repository.
