import math, random

# ---------- helpers ----------
def P(points):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in points)

def poly(points, fill, extra=""):
    return f'<polygon points="{P(points)}" fill="{fill}"{extra}/>'

def poly_d(points):
    return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in points) + " Z"

def path(d, fill, evenodd=False, extra=""):
    fr = ' fill-rule="evenodd"' if evenodd else ''
    return f'<path d="{d}" fill="{fill}"{fr}{extra}/>'

def circ(cx, cy, r, fill):
    return f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="{fill}"/>'

def rect(x, y, w, h, fill, rx=0, extra=""):
    r = f' rx="{rx}"' if rx else ''
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}"{r} fill="{fill}"{extra}/>'

def circle_d(cx, cy, r):
    return (f"M{cx-r:.1f},{cy:.1f} a{r:.1f},{r:.1f} 0 1,0 {2*r:.1f},0 "
            f"a{r:.1f},{r:.1f} 0 1,0 {-2*r:.1f},0 Z")

def ellipse_d(cx, cy, rx, ry):
    return (f"M{cx-rx:.1f},{cy:.1f} a{rx:.1f},{ry:.1f} 0 1,0 {2*rx:.1f},0 "
            f"a{rx:.1f},{ry:.1f} 0 1,0 {-2*rx:.1f},0 Z")

def rot(inner, deg, cx=100, cy=100):
    return f'<g transform="rotate({deg} {cx} {cy})">{inner}</g>'

def clip_group(inner, clip_d, uid):
    return (f'<defs><clipPath id="c{uid}"><path d="{clip_d}"/></clipPath></defs>'
            f'<g clip-path="url(#c{uid})">{inner}</g>')

def scale_pts(pts, s, cx=100, cy=100):
    return [(cx + (x - cx) * s, cy + (y - cy) * s) for x, y in pts]

def bar_pts(A, B, w):
    dx, dy = B[0] - A[0], B[1] - A[1]
    L = math.hypot(dx, dy)
    nx, ny = -dy / L * w / 2, dx / L * w / 2
    return [(A[0]+nx, A[1]+ny), (B[0]+nx, B[1]+ny), (B[0]-nx, B[1]-ny), (A[0]-nx, A[1]-ny)]

def sparkle_d(cx, cy, R, r, deg=0):
    outer, ctrl = [], []
    for k in range(4):
        a = math.radians(deg + 90 * k - 90)
        outer.append((cx + R * math.cos(a), cy + R * math.sin(a)))
        b = math.radians(deg + 90 * k - 45)
        ctrl.append((cx + r * math.cos(b), cy + r * math.sin(b)))
    d = f"M{outer[0][0]:.1f},{outer[0][1]:.1f} "
    for k in range(4):
        o = outer[(k+1) % 4]; q = ctrl[k]
        d += f"Q{q[0]:.1f},{q[1]:.1f} {o[0]:.1f},{o[1]:.1f} "
    return d + "Z"

def drop_d(cx, cy, r, tip_y):
    return (f"M{cx:.1f},{tip_y:.1f} "
            f"C{cx+0.38*r:.1f},{tip_y+0.5*(cy-tip_y):.1f} {cx+r:.1f},{cy-0.72*r:.1f} {cx+r:.1f},{cy:.1f} "
            f"A{r:.1f},{r:.1f} 0 1 1 {cx-r:.1f},{cy:.1f} "
            f"C{cx-r:.1f},{cy-0.72*r:.1f} {cx-0.38*r:.1f},{tip_y+0.5*(cy-tip_y):.1f} {cx:.1f},{tip_y:.1f} Z")

SHIELD = [(100,22),(162,46),(162,102),(152,136),(100,180),(48,136),(38,102),(38,46)]

# ---------- 1. VAULT SHIELDS ----------
def fam_shield(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # chevron notch + diamond
        return (poly(SHIELD, p0)
                + poly([(62,62),(100,92),(138,62),(138,88),(100,118),(62,88)], bg)
                + poly([(100,128),(116,146),(100,164),(84,146)], p1))
    if v == 1:  # split halves
        left = [(97,23.2),(38,46),(38,102),(48,136),(97,177.5)]
        right = [(103,23.3),(162,46),(162,102),(152,136),(103,177.4)]
        return poly(left, p1) + poly(right, p0)
    if v == 2:  # keyhole vault
        return (poly(SHIELD, p0) + circ(100, 88, 20, bg)
                + poly([(92,96),(108,96),(114,146),(86,146)], bg))
    if v == 3:  # diagonal facet
        body = (rect(0, 0, 200, 200, p0)
                + poly([(70,42),(170,120),(170,200),(40,200)], p1)
                + f'<line x1="70" y1="42" x2="166" y2="115" stroke="{bg}" stroke-width="6"/>')
        return clip_group(body, poly_d(SHIELD), uid)
    if v == 4:  # horizon split
        body = (rect(0, 0, 200, 100, p1) + rect(0, 100, 200, 100, p0)
                + rect(0, 96, 200, 8, bg))
        return clip_group(body, poly_d(SHIELD), uid)
    if v == 5:  # nested shields
        return (poly(SHIELD, p0) + poly(scale_pts(SHIELD, 0.66, 100, 101), bg)
                + poly(scale_pts(SHIELD, 0.42, 100, 101), p1))
    if v == 6:  # upward arrow cut
        arrow = [(100,56),(132,100),(114,100),(114,144),(86,144),(86,100),(68,100)]
        return poly(SHIELD, p0) + poly(arrow, bg)
    if v == 7:  # layered flank
        body = (rect(0, 0, 200, 200, p0) + rect(118, 0, 50, 200, p1)
                + rect(112, 0, 6, 200, bg))
        return clip_group(body, poly_d(SHIELD), uid)
    if v == 8:  # sparkle cut
        return poly(SHIELD, p0) + path(sparkle_d(100, 96, 34, 9), bg)
    # v == 9 upward peak cut
    return (poly(SHIELD, p0)
            + poly([(100,62),(133,118),(67,118)], bg)
            + poly([(100,86),(116,112),(84,112)], p1))

# ---------- 2. MONOLITH SHARDS ----------
CRYSTAL = [(100,24),(126,56),(120,118),(100,140),(80,118),(74,56)]
CRADLE = [(36,136),(100,168),(164,136),(164,158),(100,190),(36,158)]

def crystal(v=0, p0="#fff", p1="#aaa", p2="#777"):
    A, B, C, D, E, F = CRYSTAL
    return poly([A, B, C, D], p0) + poly([A, F, E, D], p1) + poly([A, F, (87, 60)], p2)

def fam_shard(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # classic
        return crystal(p0=p0, p1=p1, p2=p2) + poly(CRADLE, p0)
    if v == 1:  # tilted shard
        body = crystal(p0=p0, p1=p1, p2=p2)
        return rot(body, 16, 100, 84) + poly(CRADLE, p0)
    if v == 2:  # double cradle
        cr = scale_pts(CRYSTAL, 0.72, 100, 64)
        A, B, C, D, E, F = cr
        cbody = poly([A,B,C,D], p0) + poly([A,F,E,D], p1)
        b1 = [(50,116),(100,138),(150,116),(150,132),(100,154),(50,132)]
        b2 = [(38,134),(100,162),(162,134),(162,152),(100,180),(38,152)]
        return cbody + poly(b1, p1) + poly(b2, p0)
    if v == 3:  # twin-peak crystal
        outline = [(76,28),(100,62),(124,28),(130,64),(122,118),(100,140),(78,118),(70,64)]
        left = [(76,28),(70,64),(78,118),(100,140),(100,62)]
        right = [(100,62),(124,28),(130,64),(122,118),(100,140)]
        return poly(left, p1) + poly(right, p0) + poly(CRADLE, p0)
    if v == 4:  # fractured crystal
        A, B, C, D, E, F = [(100,22),(126,52),(120,114),(100,136),(80,114),(74,52)]
        body = (poly([A,B,C,D], p0) + poly([A,F,E,D], p1)
                + poly([(54,78),(146,90),(146,99),(54,87)], bg))
        return body + poly(CRADLE, p0)
    if v == 5:  # kite monolith
        T, R, B, L, C = (100,20),(138,84),(100,148),(62,84),(100,92)
        body = (poly([T,C,R], p0) + poly([T,L,C], p1)
                + poly([C,B,R], p1 if False else p2) + poly([L,B,C], p1))
        return body + poly([(36,140),(100,166),(164,140),(164,160),(100,188),(36,160)], p0)
    if v == 6:  # arch bowl cradle
        cr = crystal(p0=p0, p1=p1, p2=p2)
        cr = f'<g transform="translate(100 92) scale(0.94) translate(-100 -82)">{cr}</g>'
        bowl = path("M40,118 A60,60 0 0 0 160,118 L140,118 A40,40 0 0 1 60,118 Z", p0)
        return cr + bowl
    if v == 7:  # claw cradle
        cr = crystal(p0=p0, p1=p1, p2=p2)
        cr = f'<g transform="translate(100 76) scale(0.78) translate(-100 -76)">{cr}</g>'
        claw = poly([(34,110),(34,148),(100,188),(166,148),(166,110),(146,120),(146,138),(100,166),(54,138),(54,120)], p0)
        return cr + claw
    if v == 8:  # notched tail
        return (crystal(p0=p0, p1=p1, p2=p2)
                + poly([(100,152),(78,124),(122,124)], bg)
                + poly(CRADLE, p0))
    # v == 9 pedestal
    cr = crystal(p0=p0, p1=p1, p2=p2)
    cr = f'<g transform="translate(100 82) scale(1.0) translate(-100 -82)">{cr}</g>'
    ped = poly([(40,136),(160,136),(146,184),(54,184)], p0)
    cut = f'<path d="M62,166 L100,154 L138,166" fill="none" stroke="{bg}" stroke-width="8"/>'
    return cr + ped + cut

# ---------- 3. MONOGRAMS ----------
def k_solid(c, p_stem, p_up, p_low, bg=None, gap_x=None):
    p0, p1 = c["p0"], c["p1"]
    stem = rect(42, 36, 30, 128, p_stem)
    up = poly(bar_pts((60,104),(138,42),30), p_up)
    low = poly(bar_pts((70,98),(142,154),30), p_low)
    out = stem + up + low
    if gap_x is not None:
        out = stem + up + low + rect(gap_x, 20, 6, 165, bg)
    return out

def fam_mono(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # solid K two-tone
        return k_solid(c, p0, p0, p1)
    if v == 1:  # stencil K
        stem = rect(42, 36, 30, 128, p0)
        up = poly(bar_pts((60,104),(138,42),30), p1)
        low = poly(bar_pts((70,98),(142,154),30), p1)
        return stem + up + low + rect(75, 20, 5, 165, bg)
    if v == 2:  # diamond K cutout
        body = rect(0, 0, 200, 200, p0)
        k = (rect(72, 58, 15, 84, bg)
             + poly(bar_pts((85,100),(130,62),16), bg)
             + poly(bar_pts((88,94),(128,138),16), bg))
        dia = [(100,22),(178,100),(100,178),(22,100)]
        return clip_group(body + k, poly_d(dia), uid)
    if v == 3:  # disc K cutout
        body = (circ(100, 100, 72, p0)
                + rect(72, 58, 15, 84, bg)
                + poly(bar_pts((85,100),(132,62),16), bg)
                + poly(bar_pts((88,94),(130,140),16), bg))
        return body
    if v == 4:  # hex K cutout
        hexa = [(100,22),(168,61),(168,139),(100,178),(32,139),(32,61)]
        body = (rect(0, 0, 200, 200, p0)
                + rect(73, 62, 15, 76, bg)
                + poly(bar_pts((86,100),(131,64),16), bg)
                + poly(bar_pts((88,94),(129,136),16), bg))
        return clip_group(body, poly_d(hexa), uid)
    if v == 5:  # modular K blocks
        stem = rect(42, 38, 30, 124, p1)
        up = poly([(72,94),(132,36),(164,36),(104,94)], p0)
        low = poly([(72,106),(102,106),(164,164),(134,164)], p2)
        return stem + up + low
    if v == 6:  # angular wedge K
        stem = rect(42, 36, 30, 128, p0)
        up = poly([(72,104),(134,36),(164,36),(72,136)], p1)
        low = poly([(72,92),(72,128),(136,164),(162,164)], p1)
        return stem + up + low
    if v == 7:  # pointed pillar K
        stem = poly([(57,22),(72,38),(72,162),(57,178),(42,162),(42,38)], p0)
        up = poly(bar_pts((66,102),(138,42),28), p1)
        low = poly(bar_pts((72,96),(140,156),28), p0)
        return stem + up + low + f'<path d="M40,88 L84,88" stroke="{p1}" stroke-width="0"/>'
    if v == 8:  # F monogram
        stem = rect(50, 36, 32, 128, p0)
        top = poly([(50,36),(160,36),(160,66),(82,66),(82,82),(50,82)], p0)
        mid = poly([(82,82),(50,82),(50,98),(82,98)], p1)
        mbar = poly([(50,82),(136,82),(136,110),(50,110)], p1)
        return stem + top + mbar
    # v == 9 shield K cutout
    body = (rect(0, 0, 200, 200, p0)
            + rect(74, 62, 14, 80, bg)
            + poly(bar_pts((86,102),(128,66),15), bg)
            + poly(bar_pts((88,96),(126,136),15), bg))
    return clip_group(body, poly_d(SHIELD), uid)

# ---------- 4. LIQUID / WAVE ----------
def fam_liquid(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # layered drop
        return (path(drop_d(100, 126, 46, 24), p0)
                + path(drop_d(100, 130, 26, 82), bg)
                + path(drop_d(100, 133, 12, 110), p1))
    if v == 1:  # split two-tone drop
        d = drop_d(100, 126, 46, 24)
        body = (path(d, p0) + poly([(100,20),(100,190),(20,190),(20,20)], p1)
                + f'<line x1="100" y1="20" x2="100" y2="190" stroke="{bg}" stroke-width="6"/>')
        return clip_group(body, d, uid)
    if v == 2:  # bold wave band
        return (f'<path d="M30,120 C54,78 84,78 100,110 C116,142 148,142 170,100" '
                f'fill="none" stroke="{p0}" stroke-width="28" stroke-linecap="round"/>')
    if v == 3:  # horizon drop
        body = (path(drop_d(100, 126, 46, 24), p0) + path(drop_d(100, 126, 46, 24), p1))
        body = (path(drop_d(100, 126, 46, 24), p0)
                + poly([(40, 140), (160, 140), (160, 190), (40, 190)], p1)
                + f'<path d="M40,140 Q70,128 100,140 T160,140" fill="none" stroke="{bg}" stroke-width="6"/>')
        return clip_group(body, drop_d(100, 126, 46, 24), uid)
    if v == 4:  # twin drops fused
        big = path(drop_d(84, 128, 42, 34), p0)
        small = path(drop_d(140, 100, 22, 60), p0)
        cut = f'<path d="M109,68 C102,96 104,122 118,142" fill="none" stroke="{bg}" stroke-width="4"/>'
        return big + small + cut
    if v == 5:  # leaf lens
        lens = ("M100,20 C140,56 154,78 154,100 C154,122 140,144 100,180 "
                "C60,144 46,122 46,100 C46,78 60,56 100,20 Z")
        body = (path(lens, p0) + poly([(0,0),(100,20),(100,180),(0,200)], p1)
                + f'<line x1="98" y1="0" x2="98" y2="200" stroke="{bg}" stroke-width="0"/>')
        body = (path(lens, p1) + poly([(100,20),(200,0),(200,200),(100,180)], p0)
                + f'<rect x="97" y="0" width="6" height="200" fill="{bg}"/>')
        return clip_group(body, lens, uid)
    if v == 6:  # lotus fan
        def petal(deg, fill, s=1.0):
            d = "M100,168 C72,136 72,86 100,40 C128,86 128,136 100,168 Z"
            inner = f'<path d="{d}" fill="{fill}"/>'
            inner = f'<g transform="rotate({deg} 100 160) scale({s}) translate({100*(1-s):.2f} {160*(1-s):.2f})">{inner}</g>'
            return inner
        side_gap = f'<g transform="rotate(-42 100 164)"><path d="M100,168 C72,136 72,86 100,40 C128,86 128,136 100,168 Z" fill="{p1}"/></g>'
        left = rot(f'<path d="M100,160 C74,128 74,82 100,40 C126,82 126,128 100,160 Z" fill="{p1}"/>', -42, 100, 160)
        right = rot(f'<path d="M100,160 C74,128 74,82 100,40 C126,82 126,128 100,160 Z" fill="{p0}"/>', 42, 100, 160)
        center = f'<g transform="translate(100 172) scale(0.92) translate(-100 -172)"><path d="M100,166 C72,132 72,84 100,36 C128,84 128,132 100,166 Z" fill="{p0}"/></g>'
        base = poly([(86,160),(114,160),(106,178),(94,178)], p2)
        return left + right + base + center
    if v == 7:  # wave band two-tone
        wave = "M28,122 C52,80 82,80 100,112 C118,144 148,144 172,102"
        body = (f'<path d="{wave}" fill="none" stroke="{p1}" stroke-width="28" stroke-linecap="round"/>'
                + f'<path d="M100,112 C118,144 148,144 172,102" fill="none" stroke="{p0}" stroke-width="28" stroke-linecap="round"/>')
        return body
    if v == 8:  # liquid disc
        d = circle_d(100, 100, 64)
        wave = "M38,106 Q62,88 86,106 T134,106 T162,106"
        body = (circ(100, 100, 64, p0)
                + poly([(20, 118), (180, 118), (180, 180), (20, 180)], p1)
                + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="7"/>')
        return clip_group(body, d, uid)
    # v == 9 sparkle drop
    return (path(drop_d(100, 126, 46, 24), p0)
            + path(sparkle_d(100, 130, 26, 7), bg)
            + circ(100, 130, 7, p1))

# ---------- 5. CELESTIAL DISCS ----------
def fam_disc(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # crescent
        d = circle_d(100, 100, 68) + " " + circle_d(128, 86, 56)
        return rot(f'<path d="{d}" fill="{p0}" fill-rule="evenodd"/>', -16)
    if v == 1:  # eclipse core
        return (circ(100, 100, 66, p0) + circ(116, 84, 44, bg) + circ(66, 126, 18, p1))
    if v == 2:  # ringed planet
        ring_full = path(ellipse_d(100, 100, 84, 26) + " " + ellipse_d(100, 100, 58, 13), p1, evenodd=True)
        ring_front_d = ("M16,100 A84,26 0 0 0 184,100 L158,100 A58,13 0 0 1 42,100 Z")
        ring_front = path(ring_front_d, p1)
        return rot(ring_full + circ(100, 100, 48, bg) + circ(100, 100, 40, p0) + ring_front, -22)
    if v == 3:  # sunrise dome
        d = "M40,134 A60,60 0 0 1 160,134 Z"
        body = (path(d, p0) + rect(0, 108, 200, 30, p1))
        return clip_group(body, d, uid)
    if v == 4:  # target rings
        return (circ(100, 100, 66, p0) + circ(100, 100, 46, bg)
                + circ(100, 100, 34, p0) + circ(100, 100, 16, p1))
    if v == 5:  # two-tone capsule
        d = "M64,100 A36,36 0 0 1 136,100 A36,36 0 0 1 64,100 Z"
        d = ("M64,62 A36,36 0 0 1 136,62 L136,100 L64,100 Z "
             "M64,100 L136,100 L136,138 A36,36 0 0 1 64,138 Z")
        return (path("M64,100 L64,62 A36,36 0 0 1 136,62 L136,100 Z", p0)
                + path("M64,100 L136,100 L136,138 A36,36 0 0 1 64,138 Z", p1))
    if v == 6:  # vertical lens split
        lens = ("M100,22 C140,58 154,80 154,100 C154,120 140,142 100,178 "
                "C60,142 46,120 46,100 C46,80 60,58 100,22 Z")
        body = (path(lens, p0) + poly([(0,0),(100,22),(100,178),(0,200)], p1)
                + rect(97, 0, 6, 200, bg))
        return clip_group(body, lens, uid)
    if v == 7:  # orbital eclipse
        cres = circle_d(100, 100, 64) + " " + circle_d(107, 94, 51)
        return (f'<path d="{cres}" fill="{p1}" fill-rule="evenodd"/>' + circ(96, 104, 26, p0))
    if v == 8:  # pie cut
        d = circle_d(100, 100, 64)
        body = (circ(100, 100, 64, p0) + poly([(100,100),(100,20),(182,62)], bg)
                + circ(100, 100, 16, p1))
        return body
    # v == 9 spark coin
    return circ(100, 100, 64, p0) + path(sparkle_d(100, 100, 36, 9), bg)

# ---------- 6. CUT GEMS ----------
def fam_gem(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # brilliant diamond
        return (poly([(48,42),(72,42),(62,90),(26,90)], p1)
                + poly([(72,42),(128,42),(138,90),(62,90)], p0)
                + poly([(128,42),(152,42),(174,90),(138,90)], p2)
                + poly([(26,90),(100,90),(100,174)], p2)
                + poly([(100,90),(174,90),(100,174)], p1))
    if v == 1:  # hex gem
        outer = [(54,32),(146,32),(176,100),(146,168),(54,168),(24,100)]
        inner = scale_pts(outer, 0.5)
        tones = [p2, p1, p2, p1, p2, p1]
        body = poly(inner, p0)
        for i in range(6):
            a, b = outer[i], outer[(i+1) % 6]
            d, e = inner[(i+1) % 6], inner[i]
            body += poly([a, b, d, e], tones[i])
        body += poly(inner, p0)
        return body
    if v == 2:  # kite crystal
        T, R, B, L, C = (100,20),(148,92),(100,180),(52,92),(100,98)
        return (poly([T,L,C], p1) + poly([T,C,R], p0)
                + poly([L,B,C], p2) + poly([C,B,R], p1))
    if v == 3:  # crown cluster
        left = poly([(44,106),(64,56),(88,106),(64,160)], p1)
        right = poly([(136,56),(156,106),(136,160),(112,106)], p2)
        center = poly([(100,20),(126,104),(100,180),(74,104)], p0)
        cl = poly([(100,20),(74,104),(100,180)], p1)
        return left + right + center + cl
    if v == 4:  # emerald step cut
        outer = [(70,34),(130,34),(166,70),(166,130),(130,166),(70,166),(34,130),(34,70)]
        return (poly(outer, p0) + poly(scale_pts(outer, 0.74), p1)
                + poly(scale_pts(outer, 0.48), p2) + poly(scale_pts(outer, 0.24), p0))
    if v == 5:  # octahedron gem
        top, ur, lr, bot, ll, ul, C = (100,24),(152,66),(152,134),(100,176),(48,134),(48,66),(100,100)
        faces = [([top,ul,C], p1), ([top,C,ur], p0), ([ur,lr,C], p2),
                 ([lr,bot,C], p1), ([bot,ll,C], p0), ([ll,ul,C], p2)]
        return "".join(poly(f, col) for f, col in faces)
    if v == 6:  # trillion gem
        T, R, B, C = (100,34),(159,136),(41,136),(100,104)
        arcs = {"TB": ("A118,118 0 0 1", R), "BR": ("A118,118 0 0 1", B), "BT": ("A118,118 0 0 1", T)}
        r1 = f'M{T[0]},{T[1]} A118,118 0 0 1 {R[0]},{R[1]} L{C[0]},{C[1]} Z'
        r2 = f'M{R[0]},{R[1]} A118,118 0 0 1 {B[0]},{B[1]} L{C[0]},{C[1]} Z'
        r3 = f'M{B[0]},{B[1]} A118,118 0 0 1 {T[0]},{T[1]} L{C[0]},{C[1]} Z'
        return path(r1, p0) + path(r2, p1) + path(r3, p2)
    if v == 7:  # step lozenge
        outer = [(100,20),(142,100),(100,180),(58,100)]
        return (poly(outer, p0) + poly(scale_pts(outer, 0.68), p1)
                + poly(scale_pts(outer, 0.4), p2) + poly(scale_pts(outer, 0.16), p0))
    if v == 8:  # trilliant straight cut
        T, R, L, C = (100,26),(170,156),(30,156),(100,116)
        return (poly([T, R, C], p0) + poly([R, L, C], p1)
                + poly([L, T, C], p2))
    # v == 9 girdle diamond
    dia = [(100,20),(162,100),(100,180),(38,100)]
    body = (poly([(100,20),(162,100),(38,100)], p2)
            + poly([(38,100),(162,100),(100,180)], p1)
            + poly([(54,80),(146,80),(162,100),(146,120),(54,120),(38,100)], p0))
    return clip_group(body, poly_d(dia), uid)

# ---------- 7. GATEWAYS ----------
def fam_gate(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # round gateway
        d = ("M50,172 L50,94 A50,50 0 0 1 150,94 L150,172 L124,172 L124,98 "
             "A24,24 0 0 0 76,98 L76,172 Z")
        return path(d, p0)
    if v == 1:  # pointed gate
        pts = [(46,172),(46,108),(100,32),(154,108),(154,172),(126,172),
               (126,112),(100,64),(74,112),(74,172)]
        return poly(pts, p0)
    if v == 2:  # twin arches
        d = ("M32,172 V84 Q32,44 72,44 H128 Q168,44 168,84 V172 Z "
             "M54,172 V108 A17,17 0 0 1 88,108 V172 Z "
             "M112,172 V108 A17,17 0 0 1 146,108 V172 Z")
        return path(d, p0, evenodd=True)
    if v == 3:  # stepped ziggurat gate
        pts = [(32,172),(32,140),(58,140),(58,112),(84,112),(84,84),(116,84),
               (116,112),(142,112),(142,140),(168,140),(168,172)]
        door = "M86,172 V150 A14,14 0 0 1 114,150 V172 Z"
        return poly(pts, p0) + path(door, bg)
    if v == 4:  # keyhole monolith
        d = "M56,176 V78 A44,44 0 0 1 144,78 V176 Z"
        return (path(d, p0) + circ(100, 96, 18, bg)
                + poly([(92,102),(108,102),(114,150),(86,150)], bg))
    if v == 5:  # half-ring arch two-tone
        band = "M28,150 A72,72 0 0 1 172,150 L144,150 A44,44 0 0 0 56,150 Z"
        body = (rect(0, 0, 200, 200, p0) + rect(103, 0, 100, 200, p1)
                + rect(97, 0, 6, 200, bg))
        return clip_group(body, band, uid)
    if v == 6:  # trilithon pillars
        pillars = rect(40, 74, 26, 100, p0) + rect(87, 74, 26, 100, p0) + rect(134, 74, 26, 100, p0)
        lintel = rect(26, 46, 148, 36, p1, rx=10)
        return pillars + lintel
    if v == 7:  # faceted gateway
        d = ("M50,172 L50,94 A50,50 0 0 1 150,94 L150,172 L124,172 L124,98 "
             "A24,24 0 0 0 76,98 L76,172 Z")
        body = (path(d, p0) + poly([(100,200),(200,200),(200,56)], p1)
                + f'<line x1="100" y1="200" x2="200" y2="56" stroke="{bg}" stroke-width="5"/>')
        return clip_group(body, d, uid)
    if v == 8:  # gateway + keystone gem
        d = ("M56,176 L56,102 A44,44 0 0 1 144,102 L144,176 L120,176 L120,106 "
             "A20,20 0 0 0 80,106 L80,176 Z")
        dia = [(100,16),(126,50),(100,84),(74,50)]
        gem = poly([(100,16),(126,50),(100,84)], p0) + poly([(100,16),(74,50),(100,84)], p1)
        return path(d, p0) + gem
    # v == 9 bridge arch
    slab = rect(24, 62, 152, 110, p0, rx=16)
    arch = "M58,172 A42,42 0 0 1 142,172 Z"
    slit = f'<rect x="52" y="86" width="96" height="0" fill="{bg}"/>'
    body = clip_group(slab + rect(0, 84, 200, 8, bg), poly_d([(24,64),(176,64),(176,172),(24,172)]), uid)
    return slab + path(arch, bg)

# ---------- 8. SIGNALS / ARROWS ----------
def fam_arrow(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # bold check
        return (f'<polyline points="42,106 82,146 160,54" fill="none" stroke="{p0}" '
                f'stroke-width="32" stroke-linecap="round" stroke-linejoin="round"/>')
    if v == 1:  # up dart
        return (poly([(100,24),(100,138),(32,166)], p1)
                + poly([(100,24),(168,166),(100,138)], p0))
    if v == 2:  # staircase
        d = [(38,166),(38,128),(74,128),(74,94),(110,94),(110,60),(162,60),(162,166)]
        body = poly(d, p0) + poly([(110,60),(162,60),(162,94),(110,94)], p1)
        return clip_group(body, poly_d(d), uid)
    if v == 3:  # pulse band
        return (f'<polyline points="34,116 72,116 92,146 118,58 142,116 166,116" '
                f'fill="none" stroke="{p0}" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>')
    if v == 4:  # chevron two-tone
        full = [(100,34),(166,98),(166,130),(100,66),(34,130),(34,98)]
        right = [(100,34),(166,98),(166,130),(100,66)]
        return poly(full, p0) + poly(right, p1)
    if v == 5:  # bolt two-tone
        d = [(116,24),(52,110),(92,110),(72,176),(150,86),(108,86)]
        body = poly(d, p0) + poly([(100,10),(100,190),(30,190),(30,10)], p1)
        return clip_group(body, poly_d(d), uid)
    if v == 6:  # forward arrow
        shaft = rect(30, 84, 84, 32, p0)
        head = poly([(108,50),(170,100),(108,150)], p1)
        return shaft + head
    if v == 7:  # pivot V
        left = poly([(32,44),(58,44),(100,118),(100,166)], p0)
        right = poly([(100,118),(142,44),(168,44),(100,166)], p1)
        return left + right
    if v == 8:  # faceted sparkle
        d = sparkle_d(100, 100, 76, 17)
        body = path(d, p0) + poly([(0,200),(0,124),(180,78),(200,78),(200,200)], p1)
        return clip_group(body, d, uid)
    # v == 9 arrow block
    d = [(100,26),(156,100),(124,100),(124,150),(76,150),(76,100),(44,100)]
    left = [(100,26),(44,100),(76,100),(76,150),(100,150)]
    return poly(d, p0) + poly(left, p1)

# ---------- 9. ISO / HEX ----------
def fam_iso(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # classic iso cube
        T, UR, LR, B, LL, UL, C = (100,32),(160,66),(160,134),(100,168),(40,134),(40,66),(100,100)
        return (poly([T,UR,C,UL], p2) + poly([UL,C,B,LL], p0) + poly([UR,LR,B,C], p1))
    if v == 1:  # hex prism ingot
        top = [(54,70),(77,30),(123,30),(146,70),(123,110),(77,110)]
        left = poly([(54,70),(77,110),(77,162),(54,122)], p1)
        front = poly([(77,110),(123,110),(123,162),(77,162)], p2)
        right = poly([(123,110),(146,70),(146,122),(123,162)], p1)
        return left + front + right + poly(top, p0)
    if v == 2:  # hex nut
        hexa = [(30,100),(65,40),(135,40),(170,100),(135,160),(65,160)]
        return poly(hexa, p0) + circ(100, 100, 34, bg) + circ(100, 100, 17, p1)
    if v == 3:  # cube with diamond cutout
        T, UR, LR, B, LL, UL, C = (100,32),(160,66),(160,134),(100,168),(40,134),(40,66),(100,100)
        base = poly([T,UR,C,UL], p2) + poly([UL,C,B,LL], p0) + poly([UR,LR,B,C], p1)
        hole = [(70,105),(86,117),(70,129),(54,117)]
        return base + poly(hole, bg)
    if v == 4:  # iso tower prism
        top = [(100,26),(144,51),(100,76),(56,51)]
        left = poly([(56,51),(100,76),(100,164),(56,139)], p0)
        right = poly([(100,76),(144,51),(144,139),(100,164)], p1)
        return left + right + poly(top, p2)
    if v == 5:  # hex star seal
        hexa = [(30,100),(65,40),(135,40),(170,100),(135,160),(65,160)]
        hole = [(100,52),(140,76),(140,124),(100,148),(60,124),(60,76)]
        dia = [(100,78),(122,100),(100,122),(78,100)]
        return clip_group(rect(0,0,200,200,p0) + path(poly_d(hole), bg) + poly(dia, p1), poly_d(hexa), uid)
    if v == 6:  # honeycomb cluster
        def hex_p(cx, cy, r=36):
            return [(cx + r*math.cos(math.radians(60*k-90)), cy + r*math.sin(math.radians(60*k-90))) for k in range(6)]
        cells = [hex_p(100, 64), hex_p(67, 121), hex_p(133, 121)]
        def hex_d(pts):
            return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + " Z"
        out = "".join(f'<path d="{hex_d(h)}" fill="{p0}" stroke="{p1}" stroke-width="5"/>' for h in cells)
        return out
    if v == 7:  # open vault cube
        lid = poly([(100,28),(158,60),(100,92),(42,60)], p1)
        left = poly([(42,72),(97,103),(97,168),(42,136)], p0)
        right = poly([(103,103),(158,72),(158,136),(103,168)], p2)
        return lid + left + right
    if v == 8:  # hex target
        hexa = [(30,100),(65,40),(135,40),(170,100),(135,160),(65,160)]
        return (poly(hexa, p0) + poly(scale_pts(hexa, 0.70), bg)
                + poly(scale_pts(hexa, 0.44), p1))
    # v == 9 hex jewel
    hexa = [(30,100),(65,40),(135,40),(170,100),(135,160),(65,160)]
    dia = [(100,60),(140,100),(100,140),(60,100)]
    return (poly(hexa, p0) + poly(dia, bg) + poly(scale_pts(dia, 0.5), p1))

# ---------- 10. FOLDED RIBBONS ----------
def fam_ribbon(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # S ribbon
        return (f'<polyline points="140,54 72,54 72,100 128,100 128,146 60,146" '
                f'fill="none" stroke="{p0}" stroke-width="26" stroke-linejoin="miter" stroke-linecap="butt"/>')
    if v == 1:  # pinwheel aperture
        O = [(100,22),(178,100),(100,178),(22,100)]
        I = scale_pts(O, 0.38)
        tones = [p0, p1, p2, p1]
        out = "".join(poly([O[i], O[(i+1) % 4], I[(i+1) % 4], I[i]], tones[i]) for i in range(4))
        return out
    if v == 2:  # folded dart
        left = poly([(168,32),(36,90),(96,110)], p1)
        right = poly([(168,32),(96,110),(112,164)], p0)
        return left + right
    if v == 3:  # Z ribbon
        return (f'<polyline points="140,52 60,52 140,140 60,140" '
                f'fill="none" stroke="{p0}" stroke-width="26" stroke-linejoin="miter" stroke-linecap="butt"/>')
    if v == 4:  # infinity ribbon
        left = "M100,100 C78,62 34,66 34,100 C34,134 78,138 100,100"
        right = "M100,100 C122,62 166,66 166,100 C166,134 122,138 100,100"
        return (f'<path d="{left}" fill="none" stroke="{p0}" stroke-width="24" stroke-linecap="round"/>'
                + f'<path d="{right}" fill="none" stroke="{p1}" stroke-width="24" stroke-linecap="round"/>')
    if v == 5:  # squared spiral
        return (f'<polyline points="150,148 50,148 50,52 130,52 130,120 74,120 74,86" '
                f'fill="none" stroke="{p0}" stroke-width="22" stroke-linejoin="miter" stroke-linecap="butt"/>')
    if v == 6:  # folded sheet
        outline = [(42,42),(118,42),(158,82),(158,158),(42,158)]
        flap = poly([(118,42),(118,82),(158,82)], p1)
        lines = (f'<polyline points="118,42 118,82 158,82" fill="none" stroke="{bg}" stroke-width="5"/>')
        return poly(outline, p0) + flap + lines
    if v == 7:  # N ribbon
        return (f'<polyline points="56,150 56,52 144,148 144,50" '
                f'fill="none" stroke="{p0}" stroke-width="26" stroke-linejoin="miter" stroke-linecap="butt"/>')
    if v == 8:  # origami guardian
        outer = [(100,34),(132,72),(170,52),(156,130),(100,172),(44,130),(30,52),(68,72)]
        left = [(100,34),(68,72),(30,52),(44,130),(100,172)]
        right = [(100,34),(132,72),(170,52),(156,130),(100,172)]
        seam = f'<rect x="97" y="30" width="6" height="146" fill="{bg}"/>'
        body = poly(left, p1) + poly(right, p0)
        return clip_group(body + seam, poly_d(outer), uid)
    # v == 9 banner flag
    pole = rect(46, 34, 20, 138, p0, rx=4)
    flag = poly([(66,42),(156,42),(132,74),(156,106),(66,106)], p1)
    return pole + flag

# ---------- ASSEMBLE 100 ----------
FAMILIES = [fam_shield, fam_shard, fam_mono, fam_liquid, fam_disc,
            fam_gem, fam_gate, fam_arrow, fam_iso, fam_ribbon]
PAL_DARK = {"bg": "#11161d", "p0": "#f8fafc", "p1": "#a9b4c4", "p2": "#6b7787"}
PAL_LIGHT = {"bg": "#e8eaed", "p0": "#0b0d10", "p1": "#3a4250", "p2": "#6b7280"}

marks = [(fi, v) for fi in range(10) for v in range(10)]
rng = random.Random(20261216)
rng.shuffle(marks)

cells = []
for idx, (fi, v) in enumerate(marks, start=1):
    row, col = (idx - 1) // 10, (idx - 1) % 10
    light_tile = (row + col) % 2 == 0
    c = PAL_LIGHT if light_tile else PAL_DARK
    body = FAMILIES[fi](v, c, idx)
    cap_cls = "light" if light_tile else "dark"
    cells.append(
        f'<figure style="background:{c["bg"]}">'
        f'<svg viewBox="0 0 200 200">{body}</svg>'
        f'<figcaption class="{cap_cls}">{idx}</figcaption></figure>'
    )

html = f"""<!doctype html>
<html><head><meta charset="utf-8"><style>
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:#07090c; font-family:Arial,Helvetica,sans-serif; }}
  .grid {{ display:grid; grid-template-columns:repeat(10,1fr); gap:14px; padding:22px; width:1704px; }}
  figure {{ margin:0; text-align:center; border-radius:14px; padding:8px 0 4px; }}
  svg {{ width:136px; height:136px; display:block; margin:0 auto; }}
  figcaption {{ font-size:12px; line-height:14px; margin-top:2px; }}
  figcaption.dark {{ color:#6b7787; }}
  figcaption.light {{ color:#6b7280; }}
</style></head><body>
<div class="grid">
{''.join(cells)}
</div>
</body></html>"""

with open(r"logo-concepts/contact-sheet-mono100-v2.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote mono v2 100")
