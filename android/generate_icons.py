#!/usr/bin/env python3
"""Generate all Android launcher and adaptive icon assets for the Nur app."""
import math
import os
from PIL import Image, ImageDraw, ImageFilter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RES_DIR = os.path.join(BASE_DIR, "res")

LEGACY_SIZES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

ADAPTIVE_SIZES = {
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}


def lerp(a, b, t):
    return a + (b - a) * t


def lerp_color(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(len(c1)))


def make_bg(size, is_adaptive=False):
    """Deep Risale-i Nur burgundy/crimson radial gradient background."""
    img = Image.new("RGBA", (size, size))
    px = img.load()
    cx = size * 0.5
    cy = size * (0.42 if is_adaptive else 0.38)
    max_r = size * (0.56 if is_adaptive else 0.68)
    c_inner = (146, 26, 36, 255)   # #921A24 rich Risale crimson
    c_mid   = (106, 17, 25, 255)   # #6A1119 classic Risale burgundy
    c_outer = (64, 9, 15, 255)     # #40090F deep leather burgundy
    for y in range(size):
        dy = y - cy
        for x in range(size):
            dx = x - cx
            t = math.hypot(dx, dy) / max_r
            if t < 0.55:
                col = lerp_color(c_inner, c_mid, t / 0.55)
            else:
                col = lerp_color(c_mid, c_outer, (t - 0.55) / 0.45)
            px[x, y] = col
    return img


def draw_gradient_poly(size, pts, c_top, c_bot):
    """Render a polygon with a crisp linear vertical/diagonal gradient."""
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)

    ys = [p[1] for p in pts]
    xs = [p[0] for p in pts]
    y0, y1 = min(ys), max(ys)
    x0, x1 = min(xs), max(xs)

    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = grad.load()
    h = max(1.0, y1 - y0)
    w = max(1.0, x1 - x0)
    for y in range(max(0, int(y0) - 1), min(size, int(y1) + 2)):
        ty = (y - y0) / h
        for x in range(max(0, int(x0) - 1), min(size, int(x1) + 2)):
            tx = (x - x0) / w
            t = 0.78 * ty + 0.22 * tx
            px[x, y] = lerp_color(c_top, c_bot, t)

    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out


def make_foreground(size, scale=1.0):
    """Render the geometric N mark in Risale cream & gold."""
    S = size * 2
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    def pt(nx, ny):
        cx = S * 0.5
        cy = S * 0.5
        return (cx + (nx - 0.5) * S * scale, cy + (ny - 0.5) * S * scale)

    y_top, y_bot = 0.272, 0.728
    left_pts = [pt(0.268, y_top), pt(0.390, y_top), pt(0.390, y_bot), pt(0.268, y_bot)]
    right_pts = [pt(0.610, y_top), pt(0.732, y_top), pt(0.732, y_bot), pt(0.610, y_bot)]
    mid_pts = [pt(0.412, y_top), pt(0.526, y_top), pt(0.588, y_bot), pt(0.474, y_bot)]

    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    off = S * 0.018 * scale
    for poly in (left_pts, mid_pts, right_pts):
        sdraw.polygon([(x, y + off) for x, y in poly], fill=(22, 2, 5, 145))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=S * 0.022 * scale))
    layer = Image.alpha_composite(layer, shadow)

    cream_top = (252, 248, 236, 255)  # #FCF8EC
    cream_bot = (224, 211, 181, 255)  # #E0D3B5
    gold_top  = (248, 219, 134, 255)  # #F8DB86
    gold_bot  = (196, 142, 46, 255)   # #C48E2E

    layer = Image.alpha_composite(layer, draw_gradient_poly(S, left_pts, cream_top, cream_bot))
    layer = Image.alpha_composite(layer, draw_gradient_poly(S, right_pts, cream_top, cream_bot))
    layer = Image.alpha_composite(layer, draw_gradient_poly(S, mid_pts, gold_top, gold_bot))

    return layer.resize((size, size), Image.Resampling.LANCZOS)


def main():
    # Master renders at high resolution, then downsample cleanly
    master_legacy_bg = make_bg(512, is_adaptive=False)
    master_legacy_fg = make_foreground(512, scale=1.0)
    master_legacy_full = Image.alpha_composite(master_legacy_bg, master_legacy_fg)

    # Round mask for ic_launcher_round
    round_mask = Image.new("L", (512, 512), 0)
    ImageDraw.Draw(round_mask).ellipse((4, 4, 508, 508), fill=255)
    master_round = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    master_round.paste(master_legacy_full, (0, 0), round_mask)

    # Adaptive icon layers (108dp canvas; 72dp visible viewport => scale = 72/108 = 0.6667)
    master_adaptive_bg = make_bg(432, is_adaptive=True)
    master_adaptive_fg = make_foreground(432, scale=72.0 / 108.0)

    for density, sz in LEGACY_SIZES.items():
        d = os.path.join(RES_DIR, f"mipmap-{density}")
        os.makedirs(d, exist_ok=True)
        master_legacy_full.resize((sz, sz), Image.Resampling.LANCZOS).save(
            os.path.join(d, "ic_launcher.png")
        )
        master_round.resize((sz, sz), Image.Resampling.LANCZOS).save(
            os.path.join(d, "ic_launcher_round.png")
        )

    for density, sz in ADAPTIVE_SIZES.items():
        d = os.path.join(RES_DIR, f"mipmap-{density}")
        os.makedirs(d, exist_ok=True)
        master_adaptive_bg.resize((sz, sz), Image.Resampling.LANCZOS).save(
            os.path.join(d, "ic_launcher_background.png")
        )
        master_adaptive_fg.resize((sz, sz), Image.Resampling.LANCZOS).save(
            os.path.join(d, "ic_launcher_foreground.png")
        )

    print("Generated all Nur Android mipmap icons successfully.")


if __name__ == "__main__":
    main()
