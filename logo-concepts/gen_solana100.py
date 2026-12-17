import math, random, re

def P(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)

def circle_path(cx, cy, r):
    return f"M{cx-r:.1f},{cy:.1f} a{r:.1f},{r:.1f} 0 1,0 {2*r:.1f},0 a{r:.1f},{r:.1f} 0 1,0 {-2*r:.1f},0 "

GRADS = [
    ("#9945FF", "#14F195"),
    ("#FF5CB8", "#00D4FF"),
    ("#7C3AED", "#06B6D4"),
    ("#A855F7", "#22D3EE"),
    ("#EC4899", "#8B5CF6"),
    ("#14F195", "#00C2FF"),
]

def grad_def(idx, rng):
    c1, c2 = GRADS[idx % len(GRADS)]
    horizontal = rng.random() < 0.5
    if horizontal:
        return f'<linearGradient id="g{idx}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>'
    return f'<linearGradient id="g{idx}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>'

FILL = "url(#g{idx})"

def orb(rng, idx):
    R = rng.uniform(58, 70)
    br = rng.uniform(28, 50)
    ang = rng.uniform(0, 6.28)
    dist = rng.uniform(40, 72)
    bx, by = 100 + dist * math.cos(ang), 100 + dist * math.sin(ang)
    d = circle_path(100, 100, R) + circle_path(bx, by, br)
    return f'<path fill-rule="evenodd" d="{d}"/>'

def cube(rng, idx):
    top_c, left_c, right_c = GRADS[idx % len(GRADS)][0], "#14F195", "#7C3AED"
    shades = [top_c, left_c, right_c]
    # derive facet shades from gradient pair + white/black mixes
    c1, c2 = GRADS[idx % len(GRADS)]
    shades = [c1, c2, "#111827"]
    rng.shuffle(shades)
    s = rng.uniform(0.85, 1.1)
    rot = rng.choice([0, 0, 0, 30, -30, 12])
    T, UR, LR, B, LL, UL = (100, 40), (157, 73), (157, 139), (100, 172), (43, 139), (43, 73)
    C = (100, 106)
    faces = [
        (f"{shades[0]}", [T, UR, C, UL]),
        (f"{shades[1]}", [UL, C, B, LL]),
        (f"{shades[2]}", [UR, LR, B, C]),
    ]
    polys = "".join(
        f'<polygon points="{P(face)}" fill="{col}"/>estructura' .replace("estructura", "")
        for col, face in faces
    )
    return f'<g transform="translate(100 106) rotate({rot}) scale({s:.2f}) translate(-100 -106)">{polys}</g>'

def pixel_cluster(rng, idx):
    n = rng.randint(10, 17)
    cells = {(0, 0)}
    frontier = [(1, 0), (-1, 0), (0, 1), (0, -1)]
    cellset = set(cells)
    while len(cells) < n and frontier:
        i = rng.randrange(len(frontier))
        c = frontier.pop(i)
        if c in cellset:
            continue
        cells.add(c); cellset.add(c)
        for dx, dy in [(1,0),(-1,0),(0,1),(0,-1)]:
            nb = (c[0]+dx, c[1]+dy)
            if nb not in cellset:
                frontier.append(nb)
    cell = 21
    rects = "".join(
        f'<rect x="{100+gx*cell-cell/2:.1f}" y="{100+gy*cell-cell/2:.1f}" width="{cell}" height="{cell}"/>'
        for gx, gy in sorted(cells)
    )
    return rects

def wave_blob(rng, idx):
    n1 = rng.choice([3, 4, 5])
    a1 = rng.uniform(0.10, 0.24)
    p1 = rng.uniform(0, 6.28)
    rot = rng.uniform(0, 6.28)
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72 + rot
        r = 64 * (1 + a1 * math.sin(n1 * t + p1))
        x = 100 + r * math.cos(t) * 1.18
        y = 100 + r * math.sin(t) * 0.72
        pts.append((x, y))
    return f'<polygon points="{P(pts)}"/>'

def prism(rng, idx):
    lean = rng.uniform(-22, 22)
    A = (100 + lean, 32)
    B = (36, 160)
    C = (164, 160)
    G = ((A[0]+B[0]+C[0])/3, (A[1]+B[1]+C[1])/3)
    def mid(p, q):
        return ((p[0]+q[0])/2, (p[1]+q[1])/2)
    Mab, Mac = mid(A, B), mid(A, C)
    c1, c2 = GRADS[idx % len(GRADS)]
    shades = [c1, c2, "#111827", c2, c1]
    rng.shuffle(shades)
    faces = [[A, Mab, G], [A, G, Mac], [Mab, B, G], [Mac, G, C], [B, C, G]]
    return "".join(f'<polygon points="{P(f)}" fill="{s}"/>' for f, s in zip(faces, shades))

def drip_blob(rng, idx):
    cx, cy, r = 100, 116, 54
    pts = []
    for i in range(25):
        t = math.pi - math.pi * i / 24
        pts.append((cx + r * math.cos(t) * 1.25, cy - r * math.sin(t)))
    phase = rng.uniform(0, 6.28)
    drips = [rng.uniform(0, 6.28) for _ in range(3)]
    for i in range(25):
        x = cx + r * 1.25 - (2 * r * 1.25) * i / 24
        y = 158 + 13 * abs(math.sin(x / 24 + phase))
        for d in drips:
            y += 16 * math.exp(-((x - (52 + 108 * (d / 6.28))) ** 2) / 220)
        pts.append((x, min(y, 196)))
    return f'<polygon points="{P(pts)}"/>'

def planet(rng, idx):
    rot = rng.uniform(-32, 32)
    front = []
    for i in range(21):
        t = math.pi * i / 20
        front.append((100 + 86 * math.cos(t), 100 + 27 * math.sin(t)))
    front_s = " ".join(f"{x:.1f},{y:.1f}" for x, y in front)
    return (
        f'<g transform="rotate({rot:.1f} 100 100)">'
        f'<ellipse cx="100" cy="100" rx="86" ry="27" fill="none" stroke="url(#g{idx})" stroke-width="11"/>'
        f'<circle cx="100" cy="100" r="47" fill="url(#g{idx})"/>'
        f'<polyline points="{front_s}" fill="none" stroke="url(#g{idx})" stroke-width="11" stroke-linecap="round"/>'
        f'</g>'
    )

def chevrons(rng, idx):
    layers = rng.choice([2, 3, 3, 4])
    gap = rng.uniform(28, 36)
    y0 = 118 - layers * gap / 2
    polys = []
    for i in range(layers):
        y = y0 + i * gap
        polys.append(f'<polygon points="48,{y+40:.1f} 100,{y:.1f} 152,{y+40:.1f} 152,{y+64:.1f} 100,{y+24:.1f} 48,{y+64:.1f}"/>')
    return "".join(polys)

def sparkle(rng, idx):
    R = rng.uniform(64, 80)
    r = R * rng.uniform(0.16, 0.34)
    rot = rng.uniform(0, 90)
    outer, inner = [], []
    for k in range(4):
        a = math.radians(rot + 90 * k - 90)
        outer.append((100 + R * math.cos(a), 100 + R * math.sin(a)))
        b = a + math.pi / 4
        inner.append((100 + r * math.cos(b), 100 + r * math.sin(b)))
    d = f"M{outer[0][0]:.1f},{outer[0][1]:.1f} "
    for k in range(4):
        o_next = outer[(k + 1) % 4]
        ci = inner[k]
        d += f"Q{ci[0]:.1f},{ci[1]:.1f} {o_next[0]:.1f},{o_next[1]:.1f} "
    d += "Z"
    return f'<path d="{d}"/>'

def droplet(rng, idx):
    lean = rng.uniform(-14, 14)
    cut_r = rng.uniform(14, 26)
    cut_y = rng.uniform(140, 160)
    d = (
        f"M100,24 C120,80 158,112 158,148 A58,58 0 1,1 42,148 "
        f"C42,112 80,80 100,24 Z "
        + circle_path(100, cut_y, cut_r)
    )
    return f'<g transform="rotate({lean:.1f} 100 130)"><path fill-rule="evenodd" d="{d}"/></g>'

FAMILIES = [orb, cube, pixel_cluster, wave_blob, prism, drip_blob, planet, chevrons, sparkle, droplet]

rng = random.Random(99)
marks = []
for fam in FAMILIES:
    for _ in range(10):
        marks.append(fam)

# build with idx-aware fill: regenerate properly
marks = []
idx_counter = 0
for fam in FAMILIES:
    for _ in range(10):
        idx_counter += 1
        body = fam(rng, idx_counter)
        if idx_counter % 4 == 0:
            fill_attr = '#f8fafc'
            defs = ''
            # for multi-fill families (cube/prism) body already carries fills; skip override
            if fam in (cube, prism):
                marks.append((body, defs))
            else:
                marks.append((body, defs, fill_attr))
        else:
            defs = grad_def(idx_counter, rng)
            if fam in (cube, prism):
                marks.append((body, defs))
            else:
                marks.append((body, defs))

assert len(marks) == 100, len(marks)
shuffle_rng = random.Random(11)
order = list(range(100))
shuffle_rng.shuffle(order)

cells = []
for pos, oi in enumerate(order, start=1):
    entry = marks[oi]
    body, defs = entry[0], entry[1]
    fill_attr = entry[2] if len(entry) > 2 else None
    gid = oi + 1
    if fill_attr:
        if "url(#g" in body:
            svg_inner = re.sub(r"url\(#g\d+\)", fill_attr, body)
        else:
            svg_inner = f'<g fill="{fill_attr}">{body}</g>'
    elif "url(#g" in body:
        # planet family: body already references its own gradient id (g{gid}), defs match
        svg_inner = body
    else:
        svg_inner = f'<g fill="url(#g{gid})">{body}</g>'
    cells.append(
        f'<figure><svg viewBox="0 0 200 200"><defs>{defs}</defs>{svg_inner}</svg><figcaption>{pos}</figcaption></figure>'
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

with open(r"logo-concepts/contact-sheet-solana100.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote solana-inspired 100")
