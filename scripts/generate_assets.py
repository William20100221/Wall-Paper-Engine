#!/usr/bin/env python3
# Driftwall - Windows personalization app
# Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
#
# generate_assets.py - draws the app icon, the sample wallpapers and the two
# built-in cursor sets. Everything is generated from code, so all artwork is
# original. You only need this if you want to change the built-in assets:
#     pip install pillow numpy
#     python scripts/generate_assets.py
import math
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ASSETS = os.path.join(ROOT, "assets")
rng = np.random.default_rng(2026)


def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


# ---------------------------------------------------------------- wallpapers
def blobs(w, h, base_top, base_bottom, spots, grain=6.0):
    """Mesh-gradient look: a vertical base gradient plus soft colour spots."""
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    img = hex_rgb(base_top) * (1 - y) + hex_rgb(base_bottom) * y
    img = np.broadcast_to(img, (h, w, 3)).copy()
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for (cx, cy, r, color, strength) in spots:
        d2 = ((xx - cx * w) ** 2 + (yy - cy * h) ** 2) / (r * max(w, h)) ** 2
        a = np.exp(-d2 * 2.2)[..., None] * strength
        img = img * (1 - a) + hex_rgb(color) * a
    img += rng.normal(0, grain, img.shape).astype(np.float32)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


def ridges(w, h, sky_top, sky_bottom, layers, sun=None):
    """Layered mountain/dune silhouettes over a sky gradient."""
    img = blobs(w, h, sky_top, sky_bottom, [], grain=0)
    draw = ImageDraw.Draw(img, "RGBA")
    if sun:
        cx, cy, r, col = sun
        glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        for i in range(30, 0, -1):
            a = int(10 * (1 - i / 30) + 2)
            rr = r * (1 + i * 0.25)
            gd.ellipse([cx * w - rr, cy * h - rr, cx * w + rr, cy * h + rr], fill=tuple(hex_rgb(col).astype(int)) + (a,))
        img = Image.alpha_composite(img.convert("RGBA"), glow)
        draw = ImageDraw.Draw(img, "RGBA")
        draw.ellipse([cx * w - r, cy * h - r, cx * w + r, cy * h + r], fill=tuple(hex_rgb(col).astype(int)) + (255,))
    for (base, amp, freq, color, seed) in layers:
        local = np.random.default_rng(seed)
        phases = local.uniform(0, math.tau, 4)
        pts = []
        for x in range(0, w + 8, 8):
            u = x / w
            v = base + amp * (
                0.55 * math.sin(u * freq * math.tau + phases[0])
                + 0.3 * math.sin(u * freq * 2.3 * math.tau + phases[1])
                + 0.15 * math.sin(u * freq * 5.1 * math.tau + phases[2])
            )
            pts.append((x, v * h))
        draw.polygon(pts + [(w, h), (0, h)], fill=color)
    out = img.convert("RGB")
    arr = np.asarray(out).astype(np.float32) + rng.normal(0, 3.5, (h, w, 3))
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def make_wallpapers():
    W, H = 1920, 1080
    out = os.path.join(ASSETS, "wallpapers")
    os.makedirs(out, exist_ok=True)
    walls = {
        "01-aurora-dusk.jpg": lambda: blobs(W, H, "#0b0b24", "#1a1038", [
            (0.75, 0.25, 0.45, "#5b5bd6", 0.85), (0.95, 0.75, 0.4, "#a855f7", 0.7),
            (0.55, 0.9, 0.35, "#22d3ee", 0.45), (0.2, 0.15, 0.3, "#312e81", 0.6)]),
        "02-lavender-haze.jpg": lambda: blobs(W, H, "#f5f3ff", "#fdf2f8", [
            (0.8, 0.2, 0.45, "#c4b5fd", 0.8), (0.9, 0.85, 0.4, "#fbcfe8", 0.85),
            (0.45, 0.75, 0.35, "#a5f3fc", 0.55), (0.15, 0.95, 0.3, "#ddd6fe", 0.6)], grain=4),
        "03-glacier-morning.jpg": lambda: ridges(W, H, "#bfe3ff", "#f0f7ff", [
            (0.55, 0.08, 1.2, (148, 178, 214, 255), 1), (0.63, 0.07, 1.7, (110, 145, 190, 255), 2),
            (0.72, 0.06, 2.1, (72, 106, 156, 255), 3), (0.83, 0.05, 2.8, (40, 66, 110, 255), 4)],
            sun=(0.78, 0.3, 46, "#fff7e0")),
        "04-ember-dunes.jpg": lambda: ridges(W, H, "#2b0f2e", "#f97316", [
            (0.62, 0.05, 0.9, (190, 70, 60, 255), 5), (0.7, 0.05, 1.3, (140, 44, 52, 255), 6),
            (0.8, 0.04, 1.6, (92, 26, 44, 255), 7), (0.9, 0.035, 2.0, (52, 14, 32, 255), 8)],
            sun=(0.7, 0.55, 70, "#ffd08a")),
        "05-deep-ocean.jpg": lambda: blobs(W, H, "#031526", "#020611", [
            (0.7, 0.0, 0.5, "#0e7490", 0.75), (0.85, 0.4, 0.35, "#155e75", 0.5),
            (0.3, 1.0, 0.45, "#1e1b4b", 0.6)]),
        "06-mint-paper.jpg": lambda: blobs(W, H, "#ecfdf5", "#f0fdfa", [
            (0.85, 0.3, 0.4, "#a7f3d0", 0.8), (0.7, 0.95, 0.4, "#bae6fd", 0.6),
            (0.35, 0.6, 0.3, "#d9f99d", 0.35)], grain=5),
    }
    for name, fn in walls.items():
        fn().save(os.path.join(out, name), quality=90, optimize=True, progressive=True)
        print("wallpaper", name)


# ---------------------------------------------------------------- app icon
def make_icon():
    S = 1024
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    t = (xx + yy) / 2
    a, b, c = hex_rgb("#4338ca"), hex_rgb("#7c3aed"), hex_rgb("#06b6d4")
    col = np.where(t[..., None] < 0.5, a + (b - a) * (t[..., None] / 0.5), b + (c - b) * ((t[..., None] - 0.5) / 0.5))
    img = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).convert("RGBA")
    # Three drifting ribbons = the "drift" in Driftwall.
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i, (base, alpha) in enumerate([(0.52, 90), (0.64, 140), (0.76, 220)]):
        pts = [(x, S * (base + 0.06 * math.sin(x / S * math.tau * 1.1 + i * 0.9))) for x in range(0, S + 16, 16)]
        d.polygon(pts + [(S, S), (0, S)], fill=(255, 255, 255, alpha))
    d.ellipse([S * 0.62, S * 0.16, S * 0.84, S * 0.38], fill=(255, 255, 255, 235))
    img = Image.alpha_composite(img, layer)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.23), fill=255)
    img.putalpha(mask)
    icon = img.resize((512, 512), Image.LANCZOS)
    icon.save(os.path.join(ASSETS, "icon.png"))
    img.save(os.path.join(ASSETS, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    img.resize((32, 32), Image.LANCZOS).save(os.path.join(ASSETS, "tray.png"))
    img.resize((64, 64), Image.LANCZOS).save(os.path.join(ASSETS, "tray@2x.png"))
    print("icon")


# ---------------------------------------------------------------- cursors
def write_cur(path, images):
    """Same format as src/main/curfile.js: 32-bit BMP entries + AND mask."""
    header = struct.pack("<HHH", 0, 2, len(images))
    entries, blobs_ = b"", []
    offset = 6 + 16 * len(images)
    for img, (hx, hy) in images:
        w, h = img.size
        px = np.asarray(img.convert("RGBA"))
        bgra = px[::-1, :, [2, 1, 0, 3]].tobytes()
        stride = ((w + 31) // 32) * 4
        mask = bytearray(stride * h)
        for row, y in enumerate(range(h - 1, -1, -1)):
            for x in range(w):
                if px[y, x, 3] == 0:
                    mask[row * stride + (x >> 3)] |= 0x80 >> (x & 7)
        bih = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, len(bgra) + len(mask), 0, 0, 0, 0)
        data = bih + bgra + bytes(mask)
        entries += struct.pack("<BBBBHHII", w % 256, h % 256, 0, 0, int(round(hx * (w - 1))), int(round(hy * (h - 1))), len(data), offset)
        offset += len(data)
        blobs_.append(data)
    with open(path, "wb") as f:
        f.write(header + entries + b"".join(blobs_))


SIZES = [32, 48, 64, 96, 128]
ARROW = [(0, 0), (0, 0.78), (0.19, 0.61), (0.33, 0.92), (0.46, 0.86), (0.32, 0.56), (0.56, 0.56)]


def arrow_points(S, ox=0.06, oy=0.06, scale=0.86, pts=ARROW):
    return [(S * (ox + x * scale), S * (oy + y * scale)) for x, y in pts]


def draw_set(theme):
    fill, line, accent = theme["fill"], theme["line"], theme["accent"]
    S = 512
    lw = 22

    def canvas():
        return Image.new("RGBA", (S, S), (0, 0, 0, 0))

    def arrow(img, color=None):
        d = ImageDraw.Draw(img)
        d.polygon(arrow_points(S), fill=color or fill, outline=line, width=lw)
        return img

    def double_arrow(img, angle):
        d = ImageDraw.Draw(img)
        L, head, shaft = S * 0.42, S * 0.16, S * 0.055
        pts = [(-L, 0), (-L + head, -head), (-L + head, -shaft), (L - head, -shaft), (L - head, -head), (L, 0),
               (L - head, head), (L - head, shaft), (-L + head, shaft), (-L + head, head)]
        ca, sa = math.cos(angle), math.sin(angle)
        pts = [(S / 2 + x * ca - y * sa, S / 2 + x * sa + y * ca) for x, y in pts]
        d.polygon(pts, fill=fill, outline=line, width=lw)
        return img

    def ring(img, cx, cy, r, w):
        d = ImageDraw.Draw(img)
        d.ellipse([cx - r - lw / 2, cy - r - lw / 2, cx + r + lw / 2, cy + r + lw / 2], outline=line, width=int(w + lw))
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=fill, width=int(w))
        d.arc([cx - r, cy - r, cx + r, cy + r], start=-90, end=40, fill=accent, width=int(w))
        return img

    out = {}
    out["arrow"] = (arrow(canvas()), (0.06, 0.06))
    out["link"] = (arrow(canvas(), accent), (0.06, 0.06))
    img = arrow(canvas())
    ring(img, S * 0.74, S * 0.74, S * 0.14, S * 0.06)
    out["working"] = (img, (0.06, 0.06))
    img = arrow(canvas())
    d = ImageDraw.Draw(img)
    d.ellipse([S * 0.58, S * 0.56, S * 0.94, S * 0.92], fill=accent, outline=line, width=lw // 2)
    try:
        font = ImageFont.truetype("/usr/share/fonts/opentype/inter/Inter-Bold.otf", int(S * 0.27))
    except OSError:
        font = ImageFont.load_default()
    d.text((S * 0.76, S * 0.745), "?", font=font, fill="white", anchor="mm")
    out["help"] = (img, (0.06, 0.06))
    out["busy"] = (ring(canvas(), S / 2, S / 2, S * 0.3, S * 0.11), (0.5, 0.5))
    img = canvas()
    d = ImageDraw.Draw(img)
    for box in ([S * 0.47, S * 0.06, S * 0.53, S * 0.94], [S * 0.06, S * 0.47, S * 0.94, S * 0.53]):
        d.rectangle(box, fill=fill, outline=line, width=lw // 2)
    out["precision"] = (img, (0.5, 0.5))
    img = canvas()
    d = ImageDraw.Draw(img)
    for box in ([S * 0.46, S * 0.1, S * 0.54, S * 0.9], [S * 0.32, S * 0.06, S * 0.68, S * 0.13], [S * 0.32, S * 0.87, S * 0.68, S * 0.94]):
        d.rectangle(box, fill=fill, outline=line, width=lw // 2)
    out["text"] = (img, (0.5, 0.5))
    img = canvas()
    d = ImageDraw.Draw(img)
    d.ellipse([S * 0.12, S * 0.12, S * 0.88, S * 0.88], outline=line, width=int(S * 0.13))
    d.ellipse([S * 0.15, S * 0.15, S * 0.85, S * 0.85], outline=theme["danger"], width=int(S * 0.08))
    d.line([S * 0.26, S * 0.26, S * 0.74, S * 0.74], fill=theme["danger"], width=int(S * 0.08))
    out["unavailable"] = (img, (0.5, 0.5))
    out["vert"] = (double_arrow(canvas(), math.pi / 2), (0.5, 0.5))
    out["horz"] = (double_arrow(canvas(), 0), (0.5, 0.5))
    out["dgn1"] = (double_arrow(canvas(), math.pi / 4), (0.5, 0.5))
    out["dgn2"] = (double_arrow(canvas(), -math.pi / 4), (0.5, 0.5))
    img = double_arrow(canvas(), 0)
    img = Image.alpha_composite(img, double_arrow(canvas(), math.pi / 2))
    out["move"] = (img, (0.5, 0.5))
    img = canvas()
    d = ImageDraw.Draw(img)
    up = [(0.5, 0.04), (0.84, 0.4), (0.62, 0.4), (0.62, 0.94), (0.38, 0.94), (0.38, 0.4), (0.16, 0.4)]
    d.polygon([(S * x, S * y) for x, y in up], fill=fill, outline=line, width=lw)
    out["uparrow"] = (img, (0.5, 0.04))
    return out


def make_cursors():
    themes = {
        "driftwall-midnight": {"title": "Driftwall Midnight", "fill": "#16161f", "line": "#ffffff", "accent": "#7c7cf8", "danger": "#ff5a5f"},
        "driftwall-snow": {"title": "Driftwall Snow", "fill": "#ffffff", "line": "#15151d", "accent": "#5b5bd6", "danger": "#e5484d"},
    }
    order = ["arrow", "help", "working", "busy", "precision", "text", "", "unavailable", "vert", "horz", "dgn1", "dgn2", "move", "uparrow", "link"]
    for folder, theme in themes.items():
        out = os.path.join(ASSETS, "cursors", folder)
        os.makedirs(out, exist_ok=True)
        shapes = draw_set(theme)
        for name, (img, hot) in shapes.items():
            # Supersampled drawing, then high-quality downscale to each size.
            write_cur(os.path.join(out, f"{name}.cur"), [(img.resize((s, s), Image.LANCZOS), hot) for s in SIZES])
        # A standard install.inf, so the pack also installs on its own via right-click > Install.
        files = ",".join(f"%10%\\%CUR_DIR%\\{n}.cur" if n else "" for n in order)
        inf = f"""; {theme['title']} cursor scheme - made with Driftwall
; Copyright (c) 2026 William (William20100221). MIT License.
[Version]
signature="$CHICAGO$"

[DefaultInstall]
CopyFiles = Scheme.Cur
AddReg    = Scheme.Reg

[DestinationDirs]
Scheme.Cur = 10,"%CUR_DIR%"

[Scheme.Reg]
HKCU,"Control Panel\\Cursors\\Schemes","%SCHEME_NAME%",,"{files}"

[Scheme.Cur]
{chr(10).join(f'{n}.cur' for n in order if n)}

[Strings]
CUR_DIR     = "Cursors\\{theme['title']}"
SCHEME_NAME = "{theme['title']}"
"""
        with open(os.path.join(out, "install.inf"), "w", newline="\r\n") as f:
            f.write(inf)
        print("cursors", folder)


if __name__ == "__main__":
    make_icon()
    make_wallpapers()
    make_cursors()
