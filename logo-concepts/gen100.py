import math, random

def pts_to_poly(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)

def polar_blob(rng):
    n1 = rng.choice([3, 4, 5, 6, 7])
    n2 = rng.choice([2, 3, 4, 5, 8, 11])
    a1 = rng.uniform(0.08, 0.26)
    a2 = rng.uniform(0.02, 0.12)
    p1 = rng.uniform(0, 6.28)
    p2 = rng.uniform(0, 6.28)
    rot = rng.uniform(0, 6.28)
    R = rng.uniform(56, 72)
    cx, cy = 100, 100
    pts = []
    steps = 72
    for i in range(steps):
        t = 2 * math.pi * i / steps + rot
        r = R * (1 + a1 * math.sin(n1 * t + p1) + a2 * math.sin(n2 * t + p2))
        pts.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return f'<polygon points="{pts_to_poly(pts)}"/>'

def star_shard(rng):
    n = rng.choice([4, 5, 5, 6, 6, 7, 8, 9])
    outer = rng.uniform(62, 80)
    inner_ratio = rng.uniform(0.32, 0.78)
    inner = outer * inner_ratio
    rot = rng.uniform(0, 6.28)
    cx, cy = 100, 100
    pts = []
    for i in range(2 * n):
        t = rot + math.pi * i / n
        r = outer if i % 2 == 0 else inner
        pts.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return f'<polygon points="{pts_to_poly(pts)}"/>'

def skyline(rng):
    bars = rng.choice([3, 4, 5, 6, 7])
    x0, x1, base = 54, 146, 162
    w = (x1 - x0) / bars
    mode = rng.choice(["asc", "desc", "valley", "peak", "rand"])
    tops = []
    for i in range(bars):
        f = i / max(bars - 1, 1)
        if mode == "asc":
            y = 132 - 78 * f + rng.uniform(-6, 6)
        elif mode == "desc":
            y = 54 + 78 * f + rng.uniform(-6, 6)
        elif mode == "valley":
            y = 128 - 76 * abs(f - 0.5) * 2 + rng.uniform(-5, 5)
        elif mode == "peak":
            y = 56 + 76 * abs(f - 0.5) * 2 + rng.uniform(-5, 5)
        else:
            y = rng.uniform(54, 132)
        tops.append(y)
    pts = [(x0, base)]
    for i, y in enumerate(tops):
        pts.append((x0 + i * w, y))
        pts.append((x0 + (i + 1) * w, y))
    pts.append((x1, base))
    return f'<polygon points="{pts_to_poly(pts)}"/>'

def circle_path(cx, cy, r):
    return f"M{cx-r:.1f},{cy:.1f} a{r:.1f},{r:.1f} 0 1,0 {2*r:.1f},0 a{r:.1f},{r:.1f} 0 1,0 {-2*r:.1f},0 "

def crescent(rng):
    R = rng.uniform(58, 70)
    br = rng.uniform(28, 52)
    ang = rng.uniform(0, 6.28)
    dist = rng.uniform(42, 74)
    bx = 100 + dist * math.cos(ang)
    by = 100 + dist * math.sin(ang)
    d = circle_path(100, 100, R) + circle_path(bx, by, br)
    return f'<path fill-rule="evenodd" d="{d}"/>'

def petals(rng):
    k = rng.choice([3, 4, 5, 6])
    ry = rng.uniform(42, 54)
    rx = rng.uniform(20, 30)
    els = []
    for j in range(k):
        a = j * 360.0 / k + rng.uniform(-4, 4)
        els.append(f'<ellipse cx="100" cy="{100-ry+22:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" transform="rotate({a:.1f} 100 100)"/>')
    return "".join(els)

def spiral_lobes(rng):
    count = rng.choice([5, 6, 7, 8])
    start = rng.uniform(0, 6.28)
    els = []
    for i in range(count):
        f = i / max(count - 1, 1)
        t = start + f * 4.4
        orbit = 58 - 40 * f
        r = 27 - 16 * f
        x = 100 + orbit * math.cos(t)
        y = 100 + orbit * math.sin(t)
        els.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}"/>')
    els.append('<circle cx="100" cy="100" r="12"/>')
    return "".join(els)

def shield_variant(rng):
    top_y = rng.choice([48, 54, 60])
    peak_dy = rng.choice([-16, 0, 0, 14, 22])
    bot_y = rng.choice([150, 160, 170])
    mid_y = rng.choice([118, 128])
    pts = [(62, top_y), (100, top_y + peak_dy), (138, top_y), (138, mid_y), (100, bot_y), (62, mid_y)]
    return f'<polygon points="{pts_to_poly(pts)}"/>'

rng = random.Random(42)
marks = []
marks += [polar_blob(rng) for _ in range(30)]
marks += [star_shard(rng) for _ in range(20)]
marks += [skyline(rng) for _ in range(12)]
marks += [crescent(rng) for _ in range(12)]
marks += [petals(rng) for _ in range(10)]
marks += [spiral_lobes(rng) for _ in range(8)]
marks += [shield_variant(rng) for _ in range(8)]
assert len(marks) == 100, len(marks)

shuffle_rng = random.Random(7)
order = list(range(100))
shuffle_rng.shuffle(order)
marks = [marks[i] for i in order]

palette = ["#f8fafc", "#f8fafc", "#10b981", "#f8fafc", "#22d3ee", "#f8fafc", "#a855f7", "#f8fafc", "#a3e635", "#f8fafc"]

cells = []
for idx, mark in enumerate(marks, start=1):
    fill = palette[(idx * 3) % len(palette)]
    cells.append(
        f'<figure><svg viewBox="0 0 200 200" fill="{fill}">{mark}</svg><figcaption>{idx}</figcaption></figure>'
    )

html = f"""<!doctype html>
<html><head><meta charset="utf-8"><style>
  body {{ margin:0; background:#0b0f14; font-family:Arial,sans-serif; }}
  .grid {{ display:grid; grid-template-columns:repeat(10,156px); gap:14px; padding:22px; width:1660px; }}
  figure {{ margin:0; text-align:center; background:#11161d; border-radius:14px; padding:10px 0 6px; }}
  svg {{ width:136px; height:136px; }}
  figcaption {{ color:#64748b; font-size:12px; margin-top:2px; }}
</style></head><body>
<div class="grid">
{''.join(cells)}
</div>
</body></html>"""

with open(r"logo-concepts/contact-sheet100.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote 100 marks")
