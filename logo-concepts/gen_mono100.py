import math, random

def P(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)

def circle_path(cx, cy, r):
    return f"M{cx-r:.1f},{cy:.1f} a{r:.1f},{r:.1f} 0 1,0 {2*r:.1f},0 a{r:.1f},{r:.1f} 0 1,0 {-2*r:.1f},0 "

def polar_blob(rng):
    n1 = rng.choice([3, 4, 5, 6])
    n2 = rng.choice([2, 3, 5, 8])
    a1 = rng.uniform(0.08, 0.24)
    a2 = rng.uniform(0.02, 0.10)
    p1, p2 = rng.uniform(0, 6.28), rng.uniform(0, 6.28)
    rot = rng.uniform(0, 6.28)
    R = rng.uniform(56, 72)
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72 + rot
        r = R * (1 + a1 * math.sin(n1 * t + p1) + a2 * math.sin(n2 * t + p2))
        pts.append((100 + r * math.cos(t), 100 + r * math.sin(t)))
    return f'<polygon points="{P(pts)}"/>'

def star(rng):
    curved = rng.random() < 0.5
    n = rng.choice([4, 4, 5, 6])
    R = rng.uniform(62, 80)
    r = R * rng.uniform(0.18, 0.55)
    rot = rng.uniform(0, 6.28)
    if curved:
        outer, inner = [], []
        for k in range(n):
            a = rot + 2 * math.pi * k / n
            outer.append((100 + R * math.cos(a), 100 + R * math.sin(a)))
            b = a + math.pi / n
            inner.append((100 + r * math.cos(b), 100 + r * math.sin(b)))
        d = f"M{outer[0][0]:.1f},{outer[0][1]:.1f} "
        for k in range(n):
            o = outer[(k + 1) % n]
            ci = inner[k]
            d += f"Q{ci[0]:.1f},{ci[1]:.1f} {o[0]:.1f},{o[1]:.1f} "
        d += "Z"
        return f'<path d="{d}"/>'
    pts = []
    for i in range(2 * n):
        t = rot + math.pi * i / n
        rad = R if i % 2 == 0 else r
        pts.append((100 + rad * math.cos(t), 100 + rad * math.sin(t)))
    return f'<polygon points="{P(pts)}"/>'

def skyline(rng):
    bars = rng.choice([3, 4, 5, 6])
    x0, x1, base = 54, 146, 162
    w = (x1 - x0) / bars
    mode = rng.choice(["asc", "desc", "valley", "peak", "rand"])
    tops = []
    for i in range(bars):
        f = i / max(bars - 1, 1)
        if mode == "asc":
            y = 132 - 78 * f
        elif mode == "desc":
            y = 54 + 78 * f
        elif mode == "valley":
            y = 128 - 76 * abs(f - 0.5) * 2
        elif mode == "peak":
            y = 56 + 76 * abs(f - 0.5) * 2
        else:
            y = rng.uniform(54, 132)
        tops.append(y + rng.uniform(-4, 4))
    pts = [(x0, base)]
    for i, y in enumerate(tops):
        pts.append((x0 + i * w, y))
        pts.append((x0 + (i + 1) * w, y))
    pts.append((x1, base))
    return f'<polygon points="{P(pts)}"/>'

def crescent(rng):
    R = rng.uniform(58, 70)
    br = rng.uniform(28, 50)
    ang = rng.uniform(0, 6.28)
    dist = rng.uniform(42, 72)
    bx, by = 100 + dist * math.cos(ang), 100 + dist * math.sin(ang)
    d = circle_path(100, 100, R) + circle_path(bx, by, br)
    return f'<path fill-rule="evenodd" d="{d}"/>'

def petals(rng):
    k = rng.choice([3, 4, 5, 6])
    ry = rng.uniform(44, 56)
    rx = rng.uniform(20, 30)
    els = []
    for j in range(k):
        a = j * 360.0 / k + rng.uniform(-3, 3)
        els.append(f'<ellipse cx="100" cy="{100-ry+22:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" transform="rotate({a:.1f} 100 100)"/>')
    return "".join(els)

def spiral_lobes(rng):
    count = rng.choice([5, 6, 7])
    start = rng.uniform(0, 6.28)
    els = []
    for i in range(count):
        f = i / max(count - 1, 1)
        t = start + f * 4.2
        orbit = 46 - 34 * f
        r = 30 - 15 * f
        x = 100 + orbit * math.cos(t)
        y = 100 + orbit * math.sin(t)
        els.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}"/>')
    els.append('<circle cx="100" cy="100" r="13"/>')
    return "".join(els)

def shield(rng):
    top_y = rng.choice([48, 54, 60])
    peak_dy = rng.choice([-16, 0, 0, 14, 22])
    bot_y = rng.choice([150, 160, 170])
    mid_y = rng.choice([118, 128])
    pts = [(62, top_y), (100, top_y + peak_dy), (138, top_y), (138, mid_y), (100, bot_y), (62, mid_y)]
    return f'<polygon points="{P(pts)}"/>'

def infinity_loop(rng):
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72
        pts.append((100 + 66 * math.sin(t), 100 + 44 * math.sin(t) * math.cos(t)))
    s = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
    return f'<polyline points="{s}" fill="none" stroke-width="24" stroke-linecap="round"/>'

def origami(rng, fg):
    n = rng.choice([6, 7, 8])
    outer = []
    for i in range(n):
        t = 2 * math.pi * i / n + rng.uniform(-0.12, 0.12)
        rx = rng.uniform(56, 78)
        ry = rng.uniform(50, 72)
        outer.append((100 + rx * math.cos(t), 100 + ry * math.sin(t)))
    C = (100 + rng.uniform(-8, 8), 100 + rng.uniform(-8, 8))
    shades = [fg, "#a1a1aa", fg, "#71717a", fg, "#d4d4d8", fg, "#52525b"]
    faces = "".join(
        f'<polygon points="{P([C, outer[i], outer[(i+1) % n]])}" fill="{shades[i % len(shades)]}"/>'
        for i in range(n)
    )
    rot = rng.choice([0, 15, -15, 30])
    return f'<g transform="rotate({rot} 100 100)">{faces}</g>'

def portal(rng):
    s = rng.uniform(24, 40)
    dia = [(100, 100 - s), (100 + s * 0.72, 100), (100, 100 + s), (100 - s * 0.72, 100)]
    w = rng.choice([18, 22, 26])
    return (
        f'<circle cx="100" cy="100" r="66" fill="none" stroke-width="{w}"/>'
        f'<polygon points="{P(dia)}"/>'
    )

rng = random.Random(555)
families = [
    (polar_blob, 18), (star, 18), (skyline, 12), (crescent, 10),
    (petals, 10), (spiral_lobes, 8), (shield, 8), (infinity_loop, 8),
]
marks = []
for fam, count in families:
    marks += [fam(rng) for _ in range(count)]

shuffle_rng = random.Random(31)
order = list(range(92))
shuffle_rng.shuffle(order)
marks = [marks[i] for i in order]

# origami + portal need fg-aware generation after shuffle parity is known; append 8 origami (fg decided per position below)
cells = []
pos = 0
def emit(body, is_group=False):
    global pos
    pos += 1
    light_tile = (pos % 2 == 0)
    bg = "#e8eaed" if light_tile else "#11161d"
    fg = "#111111" if light_tile else "#f8fafc"
    if is_group:
        inner = body
    elif body.startswith("<polyline") or body.startswith("<circle"):
        inner = f'<g stroke="{fg}" fill="{fg}">{body}</g>'
    else:
        inner = f'<g fill="{fg}">{body}</g>'
    cells.append(
        f'<figure style="background:{bg}"><svg viewBox="0 0 200 200">{inner}</svg><figcaption>{pos}</figcaption></figure>'
    )

for m in marks:
    emit(m)

for _ in range(4):
    # origami with fg matching its upcoming tile parity
    light_tile = ((pos + 1) % 2 == 0)
    fg = "#111111" if light_tile else "#f8fafc"
    emit(origami(rng, fg), is_group=True)

for _ in range(4):
    emit(portal(rng))

assert pos == 100, pos

html = f"""<!doctype html>
<html><head><meta charset="utf-8"><style>
  body {{ margin:0; background:#0b0f14; font-family:Arial,sans-serif; }}
  .grid {{ display:grid; grid-template-columns:repeat(10,156px); gap:14px; padding:22px; width:1660px; }}
  figure {{ margin:0; text-align:center; border-radius:14px; padding:10px 0 6px; }}
  svg {{ width:136px; height:136px; }}
  figcaption {{ color:#64748b; font-size:12px; margin-top:2px; }}
</style></head><body>
<div class="grid">
{''.join(cells)}
</div>
</body></html>"""

with open(r"logo-concepts/contact-sheet-mono100.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote mono 100")
