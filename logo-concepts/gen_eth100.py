import math, random, re

BLUES = ["#627EEA", "#8A9BF5", "#4F6BE0", "#22D3EE", "#818CF8", "#38BDF8", "#A5B4FC", "#7DD3FC", "#6366F1", "#60A5FA"]

def P(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)

def circle_path(cx, cy, r):
    return f"M{cx-r:.1f},{cy:.1f} a{r:.1f},{r:.1f} 0 1,0 {2*r:.1f},0 a{r:.1f},{r:.1f} 0 1,0 {-2*r:.1f},0 "

def grad_def(idx, c1, c2):
    return f'<linearGradient id="g{idx}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>'

def diamond(rng, idx):
    lean = rng.uniform(-14, 14)
    A = (100 + lean, 26)
    L = (48, 96)
    R = (152, 96)
    B = (100, 176)
    C = (100 + lean * 0.25, 84)
    shades = rng.sample(BLUES, 4)
    faces = [[A, L, C], [A, C, R], [L, B, C], [R, C, B]]
    body = "".join(f'<polygon points="{P(f)}" fill="{s}"/>' for f, s in zip(faces, shades))
    rot = rng.choice([0, 0, 0, -8, 8, 180])
    return "", f'<g transform="rotate({rot} 100 100)">{body}</g>'

def layers(rng, idx):
    n = rng.choice([2, 3, 3, 4])
    shades = rng.sample(BLUES, n)
    gap = 34
    y0 = 100 - (n - 1) * gap / 2 - 13
    rects = []
    for i in range(n):
        w = rng.uniform(128, 150) - i * rng.uniform(8, 20)
        x = 100 - w / 2 + rng.uniform(-8, 8)
        rects.append(f'<rect x="{x:.1f}" y="{y0 + i*gap:.1f}" width="{w:.1f}" height="26" rx="13" fill="{shades[i]}"/>')
    return "", "".join(rects)

def infinity_loop(rng, idx):
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72
        x = 100 + 66 * math.sin(t)
        y = 100 + 46 * math.sin(t) * math.cos(t)
        pts.append((x, y))
    s = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
    c1, c2 = BLUES[idx % len(BLUES)], BLUES[(idx + 3) % len(BLUES)]
    return grad_def(idx, c1, c2), f'<polyline points="{s}" fill="none" stroke="url(#g{idx})" stroke-width="24" stroke-linecap="round"/>'

def origami(rng, idx):
    n = rng.choice([6, 7, 8])
    outer = []
    for i in range(n):
        t = 2 * math.pi * i / n + rng.uniform(-0.12, 0.12)
        rx = rng.uniform(56, 78)
        ry = rng.uniform(50, 72)
        outer.append((100 + rx * math.cos(t), 100 + ry * math.sin(t)))
    C = (100 + rng.uniform(-8, 8), 100 + rng.uniform(-8, 8))
    shades = [rng.choice(BLUES) for _ in range(n)]
    faces = "".join(
        f'<polygon points="{P([C, outer[i], outer[(i+1) % n]])}" fill="{shades[i]}"/>'
        for i in range(n)
    )
    rot = rng.choice([0, 15, -15, 30])
    flip = rng.choice([1, 1, -1])
    return "", f'<g transform="translate(100 100) scale({flip} 1) rotate({rot}) translate(-100 -100)">{faces}</g>'

def portal(rng, idx):
    ring_c = rng.choice(BLUES)
    dia_c = rng.choice(BLUES)
    s = rng.uniform(26, 42)
    dia = [(100, 100 - s), (100 + s * 0.72, 100), (100, 100 + s), (100 - s * 0.72, 100)]
    body = (
        f'<circle cx="100" cy="100" r="66" fill="none" stroke="{ring_c}" stroke-width="22"/>'
        f'<polygon points="{P(dia)}" fill="{dia_c}"/>'
    )
    return "", body

def hex_cut(rng, idx):
    R = rng.uniform(62, 76)
    rot = rng.uniform(0, 60)
    hexpts = []
    for i in range(6):
        t = math.radians(rot + 60 * i - 90)
        hexpts.append((100 + R * math.cos(t), 100 + R * math.sin(t)))
    hexpath = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in hexpts) + " Z "
    br = rng.uniform(24, 44)
    ang = rng.uniform(0, 6.28)
    dist = rng.uniform(38, 62)
    bx, by = 100 + dist * math.cos(ang), 100 + dist * math.sin(ang)
    d = hexpath + circle_path(bx, by, br)
    c1, c2 = rng.choice(BLUES), rng.choice(BLUES)
    return grad_def(idx, c1, c2), f'<path fill="url(#g{idx})" fill-rule="evenodd" d="{d}"/>'

def droplet(rng, idx):
    lean = rng.uniform(-12, 12)
    cut_r = rng.uniform(13, 24)
    d = (
        "M100,24 C120,80 158,112 158,148 A58,58 0 1,1 42,148 C42,112 80,80 100,24 Z "
        + circle_path(100, 150, cut_r)
    )
    c1, c2 = rng.choice(BLUES), rng.choice(BLUES)
    return grad_def(idx, c1, c2), f'<g transform="rotate({lean:.1f} 100 130)"><path fill="url(#g{idx})" fill-rule="evenodd" d="{d}"/></g>'

def atom(rng, idx):
    dia_c = rng.choice(BLUES)
    s = rng.uniform(20, 30)
    dia = [(100, 100 - s), (100 + s * 0.7, 100), (100, 100 + s), (100 - s * 0.7, 100)]
    parts = []
    for k, a in enumerate([0, 60, 120]):
        col = BLUES[(idx + k * 3) % len(BLUES)]
        parts.append(f'<ellipse cx="100" cy="100" rx="80" ry="31" fill="none" stroke="{col}" stroke-width="9" transform="rotate({a + rng.uniform(-8, 8):.1f} 100 100)"/>')
    parts.append(f'<polygon points="{P(dia)}" fill="{dia_c}"/>')
    return "", "".join(parts)

def crystal(rng, idx):
    pts = [(100, 26), (140, 76), (138, 142), (100, 184), (62, 142), (60, 76)]
    C = (100, 104)
    shades = rng.sample(BLUES, 6)
    faces = "".join(
        f'<polygon points="{P([C, pts[i], pts[(i+1) % 6]])}" fill="{shades[i]}"/>'
        for i in range(6)
    )
    rot = rng.choice([0, 0, -10, 10])
    return "", f'<g transform="rotate({rot} 100 100)">{faces}</g>'

def bridge_arcs(rng, idx):
    layers_n = rng.choice([2, 3, 4])
    shades = rng.sample(BLUES, layers_n)
    parts = []
    for li in range(layers_n):
        R = 82 - li * 24
        cy = 132 - li * 6
        outer = [(100 + R * math.cos(math.pi * i / 24), cy - R * math.sin(math.pi * i / 24)) for i in range(25)]
        inner_r = R - 17
        inner = [(100 + inner_r * math.cos(math.pi * i / 24), cy - inner_r * math.sin(math.pi * i / 24)) for i in range(24, -1, -1)]
        parts.append(f'<polygon points="{P(outer + inner)}" fill="{shades[li]}"/>')
    return "", "".join(parts)

FAMILIES = [diamond, layers, infinity_loop, origami, portal, hex_cut, droplet, atom, crystal, bridge_arcs]

rng = random.Random(2026)
marks = []
idx_counter = 0
for fam in FAMILIES:
    for _ in range(10):
        idx_counter += 1
        defs, body = fam(rng, idx_counter)
        marks.append((defs, body))

assert len(marks) == 100, len(marks)
shuffle_rng = random.Random(23)
order = list(range(100))
shuffle_rng.shuffle(order)

cells = []
for pos, oi in enumerate(order, start=1):
    defs, body = marks[oi]
    # every 4th tile: force mono white by replacing gradient refs
    if (oi + 1) % 4 == 0 and "url(#g" in body:
        body2 = re.sub(r"url\(#g\d+\)", "#f8fafc", body)
        cells.append(f'<figure><svg viewBox="0 0 200 200">{body2}</svg><figcaption>{pos}</figcaption></figure>')
    else:
        cells.append(f'<figure><svg viewBox="0 0 200 200"><defs>{defs}</defs>{body}</svg><figcaption>{pos}</figcaption></figure>')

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

with open(r"logo-concepts/contact-sheet-eth100.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote eth-inspired 100")
