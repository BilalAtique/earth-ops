import json
import os
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

WIDTH = 1920
HEIGHT = 1080
FPS = 30
COLS = 136
ROWS = 38

CELL_W = 13
CELL_H = 24
TERM_W = COLS * CELL_W  # 1768
TERM_H = ROWS * CELL_H  # 912

PAD_X = 14
PAD_Y = 10
TITLEBAR_H = 36
WIN_W = TERM_W + PAD_X * 2  # 1796
WIN_H = TITLEBAR_H + TERM_H + PAD_Y * 2  # 968
WIN_X = (WIDTH - WIN_W) // 2  # 62
WIN_Y = 24

TERM_X = WIN_X + PAD_X
TERM_Y = WIN_Y + TITLEBAR_H + PAD_Y

DEFAULT_BG = (8, 13, 22)
DEFAULT_FG = (224, 232, 245)
WINDOW_BG = (8, 13, 22)
TITLEBAR_BG = (14, 21, 35)
BORDER_COL = (40, 58, 86)

KITTY_PLACEHOLDER = "\U0010eeee"

def load_font(path, size, index=0):
    try:
        return ImageFont.truetype(path, size, index=index)
    except Exception:
        return None

FONT_REG = load_font("/System/Library/Fonts/Menlo.ttc", 17, 0) or ImageFont.load_default()
FONT_BOLD = load_font("/System/Library/Fonts/Menlo.ttc", 17, 1) or FONT_REG
FONT_UNI = load_font("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", 17, 0) or FONT_REG
FONT_TITLE = load_font("/System/Library/Fonts/SFNSMono.ttf", 14, 0) or FONT_REG
FONT_TAG = load_font("/System/Library/Fonts/Menlo.ttc", 15, 1) or FONT_BOLD
FONT_CAP = load_font("/System/Library/Fonts/SFNSMono.ttf", 21, 0) or FONT_BOLD

UNI_CHARS = set("◉○●◐◌✕▲▼‹›▪▸→←↔·°")
SPARK_LEVELS = {"▁": 1, "▂": 2, "▃": 3, "▄": 4, "▅": 5, "▆": 6, "▇": 7, "█": 8}
METER_LEVELS = {"▏": 1, "▎": 2, "▍": 3, "▌": 4, "▋": 5, "▊": 6, "▉": 7}

# Dark glass pill colors drawn inside the globe pane get 62% alpha blending instead of opaque rectangles!
GLASS_BGS = {"#080d16", "#0b1220", "#0a111d", "#07101c", "#0c1524", "#0d1624", "#09101c", "#060b14"}

HEX_CACHE = {}
def parse_color(val, fallback):
    if not val or val == "default":
        return fallback
    c = HEX_CACHE.get(val)
    if c is not None:
        return c
    if isinstance(val, str) and len(val) == 7 and val[0] == "#":
        try:
            rgb = (int(val[1:3], 16), int(val[3:5], 16), int(val[5:7], 16))
            HEX_CACHE[val] = rgb
            return rgb
        except ValueError:
            pass
    return fallback

def dim_color(rgb):
    return (int(rgb[0] * 0.58), int(rgb[1] * 0.58), int(rgb[2] * 0.58))

def blend(a, b, t):
    return (
        int(a[0] + (b[0] - a[0]) * t),
        int(a[1] + (b[1] - a[1]) * t),
        int(a[2] + (b[2] - a[2]) * t),
    )

def build_stage_backdrop():
    img = Image.new("RGB", (WIDTH, HEIGHT), (5, 9, 16))
    px = img.load()
    for y in range(HEIGHT):
        t = y / HEIGHT
        base_r = int(5 + 5 * t)
        base_g = int(9 + 9 * t)
        base_b = int(17 + 16 * t)
        for x in range(WIDTH):
            dx = (x - WIDTH * 0.45) / (WIDTH * 0.55)
            dy = (y - HEIGHT * 0.45) / (HEIGHT * 0.6)
            d2 = dx * dx + dy * dy
            glow = max(0.0, 1.0 - d2) * 16.0
            px[x, y] = (
                min(255, int(base_r + glow * 0.25)),
                min(255, int(base_g + glow * 0.85)),
                min(255, int(base_b + glow * 1.3)),
            )

    draw = ImageDraw.Draw(img)
    for i in range(10, 0, -1):
        shade = 4 + i
        draw.rounded_rectangle(
            [WIN_X - i, WIN_Y - i + 4, WIN_X + WIN_W + i, WIN_Y + WIN_H + i + 6],
            radius=16 + i // 2,
            outline=(shade, shade + 3, shade + 8),
            width=2,
        )

    draw.rounded_rectangle(
        [WIN_X, WIN_Y, WIN_X + WIN_W, WIN_Y + WIN_H],
        radius=14,
        fill=WINDOW_BG,
        outline=BORDER_COL,
        width=2,
    )
    draw.rounded_rectangle(
        [WIN_X + 1, WIN_Y + 1, WIN_X + WIN_W - 1, WIN_Y + TITLEBAR_H],
        radius=13,
        fill=TITLEBAR_BG,
    )
    draw.rectangle(
        [WIN_X + 1, WIN_Y + TITLEBAR_H - 12, WIN_X + WIN_W - 1, WIN_Y + TITLEBAR_H],
        fill=TITLEBAR_BG,
    )
    draw.line(
        [(WIN_X + 1, WIN_Y + TITLEBAR_H), (WIN_X + WIN_W - 1, WIN_Y + TITLEBAR_H)],
        fill=(28, 42, 64),
        width=1,
    )

    cy = WIN_Y + TITLEBAR_H // 2
    for idx, col in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        cx = WIN_X + 22 + idx * 20
        draw.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=col)

    title_str = "earth-ops — ./earth-ops (Ghostty · Native Retina HD)"
    tb = draw.textbbox((0, 0), title_str, font=FONT_TITLE)
    tw = tb[2] - tb[0]
    draw.text(
        (WIN_X + (WIN_W - tw) // 2, WIN_Y + 10),
        title_str,
        font=FONT_TITLE,
        fill=(148, 163, 184),
    )

    badge_str = "5 LIVE FEEDS · RETINA HD · MCP"
    bb = draw.textbbox((0, 0), badge_str, font=FONT_TITLE)
    bw = bb[2] - bb[0]
    bx = WIN_X + WIN_W - bw - 22
    draw.rounded_rectangle(
        [bx - 10, WIN_Y + 7, WIN_X + WIN_W - 12, WIN_Y + TITLEBAR_H - 7],
        radius=6,
        fill=(10, 38, 32),
        outline=(52, 211, 153),
        width=1,
    )
    draw.text((bx, WIN_Y + 10), badge_str, font=FONT_TITLE, fill=(52, 211, 153))
    return img

def draw_vector_char(draw, ch, px, py, fg, bg, inside_globe=False, bg_s="default"):
    x2 = px + CELL_W - 1
    y2 = py + CELL_H - 1
    cx = px + CELL_W // 2
    cy = py + CELL_H // 2
    mid_y = py + CELL_H // 2

    if ch == "▀":
        if bg != DEFAULT_BG:
            draw.rectangle([px, mid_y, x2, y2], fill=bg)
        draw.rectangle([px, py, x2, mid_y - 1], fill=fg)
        return True

    def paint_bg():
        if bg_s != "default" and bg != DEFAULT_BG:
            if inside_globe and bg_s in GLASS_BGS:
                draw.rectangle([px, py, x2, y2], fill=(bg[0], bg[1], bg[2], 155))
            else:
                draw.rectangle([px, py, x2, y2], fill=(bg[0], bg[1], bg[2], 255))

    fg4 = (fg[0], fg[1], fg[2], 255)

    if ch in SPARK_LEVELS:
        paint_bg()
        lvl = SPARK_LEVELS[ch]
        h = max(2, round((CELL_H - 4) * lvl / 8.0))
        if lvl == 8:
            draw.rectangle([px, py + 2, x2, y2 - 2], fill=fg4)
        else:
            draw.rectangle([px + 1, y2 - 1 - h, x2 - 1, y2 - 2], fill=fg4)
        return True

    if ch in METER_LEVELS:
        paint_bg()
        lvl = METER_LEVELS[ch]
        w = max(1, round(CELL_W * lvl / 8.0))
        draw.rectangle([px, py + 3, px + w - 1, y2 - 3], fill=fg4)
        return True

    if ch == "░":
        paint_bg()
        c = blend(bg, fg, 0.22)
        draw.rectangle([px, py + 3, x2, y2 - 3], fill=(c[0], c[1], c[2], 255))
        return True
    if ch == "▒":
        paint_bg()
        c = blend(bg, fg, 0.48)
        draw.rectangle([px, py + 3, x2, y2 - 3], fill=(c[0], c[1], c[2], 255))
        return True
    if ch == "▓":
        paint_bg()
        c = blend(bg, fg, 0.76)
        draw.rectangle([px, py + 3, x2, y2 - 3], fill=(c[0], c[1], c[2], 255))
        return True

    if ch == "─":
        paint_bg()
        draw.line([(px, cy), (x2, cy)], fill=fg4, width=1)
        return True
    if ch == "┄":
        paint_bg()
        draw.line([(px + 1, cy), (px + 4, cy)], fill=fg4, width=1)
        draw.line([(px + 7, cy), (px + 10, cy)], fill=fg4, width=1)
        return True
    if ch == "━":
        paint_bg()
        draw.rectangle([px, cy - 1, x2, cy + 1], fill=fg4)
        return True
    if ch == "│":
        paint_bg()
        draw.line([(cx, py), (cx, y2)], fill=fg4, width=1)
        return True
    if ch == "┃":
        paint_bg()
        draw.rectangle([cx - 1, py, cx + 1, y2], fill=fg4)
        return True
    if ch == "▕":
        paint_bg()
        draw.line([(x2, py + 1), (x2, y2 - 1)], fill=fg4, width=1)
        return True
    if ch in ("┌", "╭"):
        paint_bg()
        draw.line([(cx, cy), (x2, cy)], fill=fg4, width=1)
        draw.line([(cx, cy), (cx, y2)], fill=fg4, width=1)
        return True
    if ch in ("┐", "╮"):
        paint_bg()
        draw.line([(px, cy), (cx, cy)], fill=fg4, width=1)
        draw.line([(cx, cy), (cx, y2)], fill=fg4, width=1)
        return True
    if ch in ("└", "╰"):
        paint_bg()
        draw.line([(cx, py), (cx, cy)], fill=fg4, width=1)
        draw.line([(cx, cy), (x2, cy)], fill=fg4, width=1)
        return True
    if ch in ("┘", "╯"):
        paint_bg()
        draw.line([(cx, py), (cx, cy)], fill=fg4, width=1)
        draw.line([(px, cy), (cx, cy)], fill=fg4, width=1)
        return True

    if ch == "⚡":
        paint_bg()
        pts = [
            (cx + 2, py + 3),
            (px + 2, cy + 1),
            (cx, cy + 1),
            (cx - 2, y2 - 3),
            (x2 - 2, cy - 1),
            (cx, cy - 1),
        ]
        draw.polygon(pts, fill=fg4)
        return True

    if ch == "❯":
        paint_bg()
        draw.line([(px + 3, py + 6), (cx + 2, cy)], fill=fg4, width=2)
        draw.line([(cx + 2, cy), (px + 3, y2 - 6)], fill=fg4, width=2)
        return True

    if ch == "⌖":
        paint_bg()
        r = 4
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=fg4, width=1)
        draw.line([(cx, py + 4), (cx, cy - r - 1)], fill=fg4, width=1)
        draw.line([(cx, cy + r + 1), (cx, y2 - 4)], fill=fg4, width=1)
        draw.line([(px + 1, cy), (cx - r - 1, cy)], fill=fg4, width=1)
        draw.line([(cx + r + 1, cy), (x2 - 1, cy)], fill=fg4, width=1)
        return True

    if ch == "⟷":
        paint_bg()
        draw.line([(px + 1, cy), (x2 - 1, cy)], fill=fg4, width=1)
        draw.line([(px + 1, cy), (px + 4, cy - 3)], fill=fg4, width=1)
        draw.line([(px + 1, cy), (px + 4, cy + 3)], fill=fg4, width=1)
        draw.line([(x2 - 1, cy), (x2 - 4, cy - 3)], fill=fg4, width=1)
        draw.line([(x2 - 1, cy), (x2 - 4, cy + 3)], fill=fg4, width=1)
        return True

    # Pixel-exact 2x4 vector Braille dots for tui's createChart()!
    cp = ord(ch)
    if 0x2800 <= cp <= 0x28FF:
        paint_bg()
        bits = cp - 0x2800
        if bits:
            # Braille bit order: col0=[0,1,2,6], col1=[3,4,5,7]
            dot_map = (
                (0x01, 0, 0), (0x02, 0, 1), (0x04, 0, 2), (0x40, 0, 3),
                (0x08, 1, 0), (0x10, 1, 1), (0x20, 1, 2), (0x80, 1, 3),
            )
            for mask, col_i, row_i in dot_map:
                if bits & mask:
                    dx = px + (3 if col_i == 0 else 9)
                    dy = py + 3 + row_i * 5
                    draw.rectangle([dx - 1, dy - 1, dx + 1, dy + 1], fill=fg4)
        return True

    if ch == "┤":
        paint_bg()
        draw.line([(cx, py), (cx, y2)], fill=fg4, width=1)
        draw.line([(px, cy), (cx, cy)], fill=fg4, width=1)
        return True

    return False

def draw_caption_pill(draw, tag, caption, accent_hex):
    accent = parse_color(accent_hex, (34, 211, 238))
    tb = draw.textbbox((0, 0), tag, font=FONT_TAG)
    cb = draw.textbbox((0, 0), caption, font=FONT_CAP)
    tag_w = tb[2] - tb[0] + 22
    cap_w = cb[2] - cb[0]
    total_w = tag_w + 18 + cap_w + 36
    pill_h = 46
    x0 = (WIDTH - total_w) // 2
    y0 = WIN_Y + WIN_H + 20

    draw.rounded_rectangle(
        [x0, y0, x0 + total_w, y0 + pill_h],
        radius=23,
        fill=(12, 18, 32, 255),
        outline=(44, 66, 98, 255),
        width=1,
    )
    tx0 = x0 + 10
    ty0 = y0 + 8
    draw.rounded_rectangle(
        [tx0, ty0, tx0 + tag_w, y0 + pill_h - 8],
        radius=15,
        fill=(int(accent[0] * 0.18), int(accent[1] * 0.18), int(accent[2] * 0.18), 255),
        outline=(accent[0], accent[1], accent[2], 255),
        width=1,
    )
    draw.text((tx0 + 11, ty0 + 6), tag, font=FONT_TAG, fill=(accent[0], accent[1], accent[2], 255))
    draw.text((tx0 + tag_w + 16, y0 + 10), caption, font=FONT_CAP, fill=(236, 242, 252, 255))

def main():
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    demo_dir = os.path.join(repo_root, "demo")
    os.makedirs(os.path.join(demo_dir, "frames"), exist_ok=True)
    base = build_stage_backdrop()

    with open(os.path.join(demo_dir, "frames.jsonl"), "r", encoding="utf-8") as f:
        lines = f.readlines()
    total = len(lines)
    print(f"Rendering {total} V4 cinema HD frames at {WIDTH}x{HEIGHT} @ {FPS}fps...", flush=True)

    globe_file = open(os.path.join(demo_dir, "globe.rgba"), "rb")

    key_indices = {
        35,     # Beat 1: Full-Screen Orbital Theater + 3D Moon + NASA Blue/Black Marble
        155,    # Beat 3: Ctrl+K Spotlight Command Palette
        295,    # Beat 4: Live Military ADS-B + 3D Great-Circle Geodesic Ruler A<->B!
        420,    # Beat 5: Live NASA EONET Cyclone + 2x4 Braille createChart()!
        545,    # Beat 6: Night-Ops + 100k FLIGHT instant filter
        660,    # Beat 7: Thermal IR + Live ISS + PLANET Stats tab
        max(0, total - 20),  # Beat 8: Outro Full-Screen Theater Solar Terminator sweep
    }

    out_mp4 = os.path.join(demo_dir, "earth-ops-demo.mp4")
    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{WIDTH}x{HEIGHT}",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        out_mp4,
    ]
    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

    for idx, raw in enumerate(lines):
        frame_data = json.loads(raw)
        img = base.copy()

        # Composite dynamic-rect HD RGBA 3D globe directly inside the current spring-sized globe pane!
        g = frame_data["globe"]
        g_bytes = globe_file.read(g["w"] * g["h"] * 4)
        if len(g_bytes) == g["w"] * g["h"] * 4 and g["cols"] > 0 and g["rows"] > 0:
            globe_img = Image.frombytes("RGBA", (g["w"], g["h"]), g_bytes).convert("RGB")
            dest_w = g["cols"] * CELL_W
            dest_h = g["rows"] * CELL_H
            globe_scaled = globe_img.resize((dest_w, dest_h), Image.Resampling.BILINEAR)
            img.paste(globe_scaled, (TERM_X + g["x"] * CELL_W, TERM_Y + g["y"] * CELL_H))

        # Use RGBA overlay canvas so frosted glass pills over the HD globe alpha-blend smoothly!
        overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        gx0, gy0 = g["x"], g["y"]
        gx1, gy1 = gx0 + g["cols"], gy0 + g["rows"]

        rows = frame_data["rows"]
        for r_idx, row in enumerate(rows):
            py = TERM_Y + r_idx * CELL_H
            for c_idx, cell in enumerate(row):
                ch, fg_s, bg_s, flags = cell
                if ch and ch[0] == KITTY_PLACEHOLDER:
                    continue

                inside_globe = (gx0 <= c_idx < gx1) and (gy0 <= r_idx < gy1)
                if inside_globe and (not ch or ch == " ") and (bg_s == "default" or bg_s == "#080d16"):
                    continue

                fg = parse_color(fg_s, DEFAULT_FG)
                bg = parse_color(bg_s, DEFAULT_BG)
                if flags & 4:
                    fg, bg = bg, fg
                if flags & 2:
                    fg = dim_color(fg)

                px = TERM_X + c_idx * CELL_W
                if ch and draw_vector_char(draw, ch, px, py, fg, bg, inside_globe=inside_globe, bg_s=bg_s):
                    continue

                if bg_s != "default" and bg != DEFAULT_BG:
                    if inside_globe and bg_s in GLASS_BGS:
                        draw.rectangle([px, py, px + CELL_W - 1, py + CELL_H - 1], fill=(bg[0], bg[1], bg[2], 155))
                    else:
                        draw.rectangle([px, py, px + CELL_W - 1, py + CELL_H - 1], fill=(bg[0], bg[1], bg[2], 255))

                if ch and ch != " ":
                    font = FONT_UNI if ch in UNI_CHARS else (FONT_BOLD if (flags & 1) else FONT_REG)
                    fg4 = (fg[0], fg[1], fg[2], 255)
                    draw.text((px + 1, py + 2), ch, font=font, fill=fg4)
                    if flags & 8:
                        draw.line([(px, py + CELL_H - 2), (px + CELL_W - 1, py + CELL_H - 2)], fill=fg4, width=1)
                    if flags & 16:
                        draw.line([(px, py + CELL_H // 2), (px + CELL_W - 1, py + CELL_H // 2)], fill=fg4, width=1)

        draw_caption_pill(draw, frame_data["tag"], frame_data["caption"], frame_data["accent"])
        composited = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")

        if idx in key_indices:
            composited.save(os.path.join(demo_dir, "frames", f"v4-{idx:04d}.png"))

        proc.stdin.write(composited.tobytes())
        if (idx + 1) % 100 == 0 or idx + 1 == total:
            print(f"  rendered {idx + 1}/{total} frames", flush=True)

    globe_file.close()
    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="replace")
    ret = proc.wait()
    if ret != 0:
        print("ffmpeg error:", stderr_out, file=sys.stderr)
        sys.exit(ret)
    size_mb = os.path.getsize(out_mp4) / (1024 * 1024)
    print(f"Done: {out_mp4} ({size_mb:.2f} MB)")

if __name__ == "__main__":
    main()
