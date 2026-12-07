"""Sage's head in one colour, for VS Code: the Activity Bar's 24 px SVG, the status bar's 16 px SVG, and the icon font
the status bar uses (media/desk-sage.woff, one glyph at U+E001, "$(desk-sage)"). All three come from the same
measurements, those of Sage's 3D model and the website's face (design/sage-draw.js, design/site/sage-site.js): the
head 76 by 62 mm with corners of 19, the face 64.5 by 54.5 with corners of 13, the eyes 0.2 of the face wide and 0.42
tall at 0.3 and 0.7 across, the antenna 16 mm tall at 22 right of the middle with a ball of 2.8. What this writes is
Sage's art (CC BY-NC-ND 4.0, LICENSE-ART.md); this script is MIT.

    python3 -m pip install fonttools      (once, anywhere; the SVGs need nothing)
    python3 tools/vscode/build/icons.py
"""
import math, os

MEDIA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "media")
NOTE = "Sage's silhouette is Sage's art, CC BY-NC-ND 4.0 (LICENSE-ART.md in desk-sage)"


def head(size, s, top, ball_min):
    """The parts in pixels of a `size` box, y down: [(kind, shape)], kind "fill" or "hole", shape a rounded rect
    (x, y, w, h, r) or a circle (cx, cy, r)."""
    W, H = 76 * s, 62 * s
    hx, hy = size / 2 - W / 2, top
    fw, fh = 64.5 * s, 54.5 * s
    fx, fy = hx + (W - fw) / 2, hy + (H - fh) / 2 - 0.5 * s
    ew, eh = 0.2 * fw, 0.42 * fh
    ax, ball = hx + W / 2 + 22 * s, max(ball_min, 2.8 * s)
    rod = max(1.0, 2.4 * s * 1.6)
    antenna_top = hy - 16 * s
    parts = [("fill", (hx, hy, W, H, 19 * s)), ("hole", (fx, fy, fw, fh, 13 * s))]
    parts += [("fill", (fx + fw / 2 + side * 0.2 * fw - ew / 2, fy + fh / 2 - eh / 2, ew, eh, min(ew, eh) * 0.3)) for side in (-1, 1)]
    parts += [("fill", (ax - rod / 2, antenna_top + ball, rod, hy - antenna_top - ball + 0.3, 0)), ("ball", (ax, antenna_top + ball * 0.6, ball))]
    return parts


def svg(size, parts, title):
    def rr(x, y, w, h, r):
        if r <= 0:
            return f"M{x:.2f} {y:.2f}h{w:.2f}v{h:.2f}h{-w:.2f}z"
        return (f"M{x + r:.2f} {y:.2f}h{w - 2 * r:.2f}a{r:.2f} {r:.2f} 0 0 1 {r:.2f} {r:.2f}v{h - 2 * r:.2f}a{r:.2f} {r:.2f} 0 0 1 {-r:.2f} {r:.2f}"
                f"h{-(w - 2 * r):.2f}a{r:.2f} {r:.2f} 0 0 1 {-r:.2f} {-r:.2f}v{-(h - 2 * r):.2f}a{r:.2f} {r:.2f} 0 0 1 {r:.2f} {-r:.2f}z")
    face = "".join(rr(*shape) for kind, shape in parts[:4])          # the head, its face cut out, the eyes back in
    rod = rr(*parts[4][1])
    cx, cy, r = parts[5][1]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">\n'
            f"  <!-- {title}. {NOTE}. Written by tools/vscode/build/icons.py. -->\n"
            f'  <path fill="currentColor" fill-rule="evenodd" d="{face}"/>\n'
            f'  <path fill="currentColor" d="{rod}"/>\n'
            f'  <circle fill="currentColor" cx="{cx:.2f}" cy="{cy:.2f}" r="{r:.2f}"/>\n</svg>\n')


def font(parts, path):
    """One glyph, U+E001, with the codicon font's own metrics (300 units an em, the baseline at its foot), so it sits
    in the status bar where VS Code's icons sit. TrueType fills by winding: the head and the eyes clockwise, the face
    counter-clockwise, a hole."""
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    UPM, PX = 300, 300 / 16

    def pt(x, y):                                   # pixels, y down, to font units, y up
        return (round(x * PX), round((16 - y) * PX))

    def arc(pen, cx, cy, r, a0, a1):                # quadratic arcs of at most 45 degrees, y down, angles clockwise on screen
        n = max(1, math.ceil(abs(a1 - a0) / (math.pi / 4)))
        for i in range(n):
            u0, u1 = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n
            m, k = (u0 + u1) / 2, r / math.cos((u1 - u0) / 2)
            pen.qCurveTo(pt(cx + k * math.cos(m), cy + k * math.sin(m)), pt(cx + r * math.cos(u1), cy + r * math.sin(u1)))

    def rect(pen, x, y, w, h, r, clockwise):
        # (clockwise as the eye sees it, y up in the font: on screen, y down, that is top left, top right, bottom right)
        if clockwise:
            pen.moveTo(pt(x + r, y)); pen.lineTo(pt(x + w - r, y))
            if r: arc(pen, x + w - r, y + r, r, -math.pi / 2, 0)
            pen.lineTo(pt(x + w, y + h - r))
            if r: arc(pen, x + w - r, y + h - r, r, 0, math.pi / 2)
            pen.lineTo(pt(x + r, y + h))
            if r: arc(pen, x + r, y + h - r, r, math.pi / 2, math.pi)
            pen.lineTo(pt(x, y + r))
            if r: arc(pen, x + r, y + r, r, math.pi, 3 * math.pi / 2)
        else:
            pen.moveTo(pt(x + r, y))
            if r: arc(pen, x + r, y + r, r, 3 * math.pi / 2, math.pi)
            pen.lineTo(pt(x, y + h - r))
            if r: arc(pen, x + r, y + h - r, r, math.pi, math.pi / 2)
            pen.lineTo(pt(x + w - r, y + h))
            if r: arc(pen, x + w - r, y + h - r, r, math.pi / 2, 0)
            pen.lineTo(pt(x + w, y + r))
            if r: arc(pen, x + w - r, y + r, r, 0, -math.pi / 2)
        pen.closePath()

    pen = TTGlyphPen(None)
    for kind, shape in parts:
        if kind == "ball":
            cx, cy, r = shape
            pen.moveTo(pt(cx + r, cy)); arc(pen, cx, cy, r, 0, 2 * math.pi); pen.closePath()   # (y down, increasing angle: clockwise on screen)
        else:
            rect(pen, *shape, clockwise=kind == "fill")
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder([".notdef", "desk-sage"])
    fb.setupCharacterMap({0xE001: "desk-sage"})
    empty = TTGlyphPen(None)
    fb.setupGlyf({".notdef": empty.glyph(), "desk-sage": pen.glyph()})
    fb.setupHorizontalMetrics({".notdef": (UPM, 0), "desk-sage": (UPM, 0)})
    fb.setupHorizontalHeader(ascent=UPM, descent=0)
    fb.setupNameTable({"familyName": "desk-sage", "styleName": "Regular", "copyright": NOTE})
    fb.setupOS2(sTypoAscender=UPM, sTypoDescender=0, usWinAscent=327, usWinDescent=7)
    fb.setupPost()
    # (a fixed date rather than the build's, so the same measurements always make the same bytes)
    from fontTools.misc.timeTools import timestampFromString
    fb.font["head"].created = fb.font["head"].modified = timestampFromString("Sun Dec  6 00:00:00 2026")
    fb.font.flavor = "woff"
    fb.save(path)


if __name__ == "__main__":
    os.makedirs(MEDIA, exist_ok=True)
    bar = head(24, 0.26, 6.4, 1.35)
    status = head(16, 0.18, 4.5, 1.0)
    with open(os.path.join(MEDIA, "activity-sage.svg"), "w") as f:
        f.write(svg(24, bar, "Desk Sage in the Activity Bar: Sage's head, one colour, 24 px"))
    with open(os.path.join(MEDIA, "status-sage.svg"), "w") as f:
        f.write(svg(16, status, "Desk Sage's status bar glyph: Sage's head, one colour, 16 px"))
    try:
        font(status, os.path.join(MEDIA, "desk-sage.woff"))
        print("wrote activity-sage.svg, status-sage.svg and desk-sage.woff in", MEDIA)
    except ImportError:
        print("wrote the SVGs; the font needs fontTools: python3 -m pip install fonttools")
