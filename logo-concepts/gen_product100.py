import math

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

def arrow_head(end, ang, size=26, spread=0.5):
    a = math.radians(ang)
    ux, uy = math.cos(a), math.sin(a)
    px, py = -uy, ux
    tip = (end[0] + ux * size, end[1] + uy * size)
    b1 = (end[0] + px * size * 0.7, end[1] + py * size * 0.7)
    b2 = (end[0] - px * size * 0.7, end[1] - py * size * 0.7)
    return [tip, b1, b2]

SHIELD = [(100,22),(162,46),(162,102),(152,136),(100,180),(48,136),(38,102),(38,46)]
SHIELD_D = poly_d(SHIELD)

# ---------- 1. HEALTH-FACTOR RESCUE ----------
def fam_hf(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # shield with HF channel
        return (poly(SHIELD, p0)
                + f'<polyline points="58,110 84,110 100,140 118,76 142,76" fill="none" stroke="{bg}" stroke-width="16" stroke-linejoin="round"/>'
                + circ(100, 140, 7, p1))
    if v == 1:  # disc with HF channel
        return (circ(100, 100, 68, p0)
                + f'<polyline points="46,108 78,108 100,146 120,66 150,66" fill="none" stroke="{bg}" stroke-width="16" stroke-linejoin="round"/>'
                + circ(100, 146, 7, p1))
    if v == 2:  # filled recovery area
        area = [(34,164),(34,102),(76,146),(118,54),(166,54),(166,164)]
        body = (poly(area, p0) + rect(0, 130, 200, 80, p1)
                + rect(20, 126, 160, 5, bg))
        return clip_group(body, poly_d(area), uid)
    if v == 3:  # HF rescue arrow
        end = (132, 58)
        head = arrow_head(end, -70, 26, 0.55)
        return (f'<polyline points="42,98 78,98 100,144 132,58" fill="none" stroke="{p0}" stroke-width="22" stroke-linecap="butt" stroke-linejoin="round"/>'
                + poly(head, p0) + circ(100, 144, 7, p1))
    if v == 4:  # gauge ring with dip notch
        ring = f'<path d="{circle_d(100,100,64)} {circle_d(100,100,36)}" fill="{p0}" fill-rule="evenodd"/>'
        notch = poly([(86,176),(100,144),(114,176)], bg)
        return ring + notch + poly([(100,30),(112,48),(100,64),(88,48)], p1)
    if v == 5:  # check with trigger point
        return (f'<polyline points="42,104 82,146 160,52" fill="none" stroke="{p0}" stroke-width="32" stroke-linecap="round" stroke-linejoin="round"/>'
                + circ(82, 146, 12, p1))
    if v == 6:  # recovery ridge
        return (poly([(38,166),(58,66),(92,120),(138,42),(162,166)], p0)
                + poly([(138,42),(162,166),(92,120)], p1))
    if v == 7:  # gauge dome
        dome = "M36,150 A64,64 0 0 1 164,150 Z"
        wedge = poly([(100,150),(122,90),(160,128)], bg)
        return path(dome, p0) + wedge + circ(100, 150, 15, p1)
    if v == 8:  # pulse shield
        return (poly(SHIELD, p0)
                + f'<polyline points="56,110 78,110 88,132 104,84 118,110 144,110" fill="none" stroke="{bg}" stroke-width="14" stroke-linejoin="round"/>'
                + circ(104, 84, 6, p1))
    # v == 9 recovery steps
    pts = [(38,166),(38,100),(62,100),(62,128),(86,128),(86,148),(110,148),(110,110),(134,110),(134,70),(150,70),(150,166)]
    return poly(pts, p0) + poly([(134,70),(150,70),(150,110),(134,110)], p1)

# ---------- 2. RESERVE BUFFER ----------
def fam_reserve(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    wave = "M26,120 C52,104 78,134 104,118 C126,105 148,118 174,106"
    if v == 0:  # shield with reserve level
        body = (poly(SHIELD, p0)
                + f'<path d="{wave} L174,200 L26,200 Z" fill="{p1}"/>'
                + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="5"/>')
        return clip_group(body, SHIELD_D, uid)
    if v == 1:  # shield with layered drop
        return (poly(SHIELD, p0) + path(drop_d(100, 116, 30, 62), bg)
                + path(drop_d(100, 122, 16, 94), p1))
    if v == 2:  # reserve bands in shield
        body = (poly(SHIELD, p0) + rect(0, 108, 200, 28, p1)
                + rect(0, 136, 200, 44, p2))
        return clip_group(body, SHIELD_D, uid)
    if v == 3:  # reserve tank
        tank = "M64,28 H136 V136 A36,36 0 0 1 64,136 Z"
        body = (path(tank, p0) + rect(0, 108, 200, 100, p1)
                + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="5"/>'
                + path(drop_d(100, 78, 20, 46), bg))
        return clip_group(body, tank, uid)
    if v == 4:  # buffer stack capsule
        body = (rect(0, 0, 200, 200, p0) + rect(0, 92, 200, 34, p1)
                + rect(0, 126, 200, 74, p2)
                + path(drop_d(100, 72, 22, 40), bg))
        return clip_group(body, "M64,64 A36,36 0 0 1 136,64 V136 A36,36 0 0 1 64,136 Z", uid)
    if v == 5:  # reserve vault block
        block = "M48,44 H152 A24,24 0 0 1 176,68 V132 A24,24 0 0 1 152,156 H48 A24,24 0 0 1 24,132 V68 A24,24 0 0 1 48,44 Z"
        body = (path(block, p0) + rect(0, 112, 200, 100, p1)
                + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="5"/>'
                + path(drop_d(100, 82, 20, 52), bg))
        return clip_group(body, block, uid)
    if v == 6:  # reserve lens
        lens = ("M100,20 C140,56 154,78 154,100 C154,122 140,144 100,180 "
                "C60,144 46,122 46,100 C46,78 60,56 100,20 Z")
        body = (path(lens, p0) + rect(0, 116, 200, 100, p1)
                + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="5"/>')
        return clip_group(body, lens, uid)
    if v == 7:  # reserve chevron
        chev = [(100,28),(168,94),(168,128),(100,62),(32,128),(32,94)]
        body = poly(chev, p0) + rect(0, 112, 200, 100, p1)
        return clip_group(body, poly_d(chev), uid)
    if v == 8:  # reserve basin
        bowl = "M34,96 A66,66 0 0 0 166,96 Z"
        body = path(bowl, p0) + path(drop_d(100, 124, 19, 100), p1)
        return clip_group(body, bowl, uid)
    # v == 9 reserve column
    col = "M70,24 H130 V170 A30,30 0 0 1 70,170 Z"
    body = (path(col, p0) + rect(0, 112, 200, 100, p1)
            + f'<path d="{wave}" fill="none" stroke="{bg}" stroke-width="5"/>'
            + path(drop_d(100, 78, 20, 46), bg))
    return clip_group(body, col, uid)

# ---------- 3. DUAL ORACLE GUARD ----------
def fam_dual(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # twin round gates
        d = ("M32,172 V84 Q32,44 72,44 H128 Q168,44 168,84 V172 Z "
             "M54,172 V108 A17,17 0 0 1 88,108 V172 Z "
             "M112,172 V108 A17,17 0 0 1 146,108 V172 Z")
        return path(d, p0, evenodd=True)
    if v == 1:  # twin pointed gates
        slab = rect(30, 44, 140, 128, p0, rx=18)
        left = path("M50,172 L50,112 L70,84 L90,112 L90,172 Z", bg)
        right = path("M110,172 L110,112 L130,84 L150,112 L150,172 Z", bg)
        return slab + left + right
    if v == 2:  # twin lens
        return (circ(78, 100, 48, p1) + circ(122, 100, 48, p0)
                + path("M100,58 C112,78 112,122 100,142 C88,122 88,78 100,58 Z", bg))
    if v == 3:  # dual orbit
        left = "M100,100 C78,62 34,66 34,100 C34,134 78,138 100,100"
        right = "M100,100 C122,62 166,66 166,100 C166,134 122,138 100,100"
        return (f'<path d="{left}" fill="none" stroke="{p0}" stroke-width="24" stroke-linecap="round"/>'
                + f'<path d="{right}" fill="none" stroke="{p1}" stroke-width="24" stroke-linecap="round"/>'
                + poly([(100,84),(116,100),(100,116),(84,100)], p2))
    if v == 4:  # twin pillars + lintel
        pillars = rect(40, 74, 26, 100, p0) + rect(87, 74, 26, 100, p0) + rect(134, 74, 26, 100, p0)
        return pillars + rect(26, 46, 148, 36, p1, rx=10)
    if v == 5:  # double diamond
        left = poly([(100,24),(52,100),(100,176)], p1)
        right = poly([(100,24),(148,100),(100,176)], p0)
        return left + right + f'<line x1="100" y1="24" x2="100" y2="176" stroke="{bg}" stroke-width="5"/>'
    if v == 6:  # dual-pupil eye
        return (path("M72,100 C96,58 156,58 180,100 C156,142 96,142 72,100 Z", p0)
                + circ(114, 100, 13, bg) + circ(150, 100, 13, bg)
                + circ(114, 100, 5, p1) + circ(150, 100, 5, p1))
    if v == 7:  # stacked twin gates
        d = ("M42,176 V76 Q42,44 74,44 H126 Q158,44 158,76 V176 Z "
             "M62,176 V120 A15,15 0 0 1 92,120 V176 Z "
             "M108,176 V120 A15,15 0 0 1 138,120 V176 Z "
             "M82,96 A18,18 0 0 1 118,96 V104 H82 Z")
        return path(d, p0, evenodd=True)
    if v == 8:  # split shield with two cores
        left = [(97,23.2),(38,46),(38,102),(48,136),(97,177.5)]
        right = [(103,23.3),(162,46),(162,102),(152,136),(103,177.4)]
        return (poly(left, p1) + poly(right, p0)
                + poly([(74,90),(88,104),(74,118),(60,104)], bg)
                + poly([(126,90),(140,104),(126,118),(112,104)], bg))
    # v == 9 twin keyholes
    return (rect(34, 54, 132, 112, p0, rx=24)
            + circ(76, 98, 15, bg) + poly([(69,104),(83,104),(88,142),(64,142)], bg)
            + circ(124, 98, 15, bg) + poly([(117,104),(131,104),(136,142),(112,142)], bg))

# ---------- 4. KEEPER WATCH ----------
def fam_keeper(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # keeper eye
        return (path("M70,100 C96,54 158,54 184,100 C158,146 96,146 70,100 Z", p0)
                + path(sparkle_d(127, 100, 26, 7), bg) + circ(127, 100, 6, p1))
    if v == 1:  # ringed watcher
        return (circ(100, 100, 46, p0)
                + path(ellipse_d(100, 100, 84, 28) + " " + ellipse_d(100, 100, 62, 16), p1, evenodd=True)
                + circ(100, 100, 16, bg))
    if v == 2:  # radar sector
        sector = "M100,100 L100,28 A72,72 0 0 1 166,72 Z"
        return (path(sector, p0) + path(sector, p1, extra=' transform="scale(0.62) translate(61 61)"')
                + circ(100, 100, 10, p1))
    if v == 3:  # beacon tower
        tower = poly([(70,176),(78,128),(86,68),(100,34),(114,68),(122,128),(130,176)], p0)
        cap = poly([(100,22),(118,54),(100,82),(82,54)], p1)
        return tower + cap + rect(88, 96, 24, 6, bg) + rect(84, 120, 32, 6, bg)
    if v == 4:  # keeper pulse
        return (f'<polyline points="34,116 72,116 92,146 118,58 142,116 166,116" '
                f'fill="none" stroke="{p0}" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>'
                + poly([(118,38),(132,58),(118,78),(104,58)], p1))
    if v == 5:  # 5s watch ring
        ring = f'<path d="{circle_d(100,100,64)} {circle_d(100,100,38)}" fill="{p0}" fill-rule="evenodd"/>'
        ticks = ""
        for k in range(5):
            a = math.radians(-90 + 72 * k)
            x1, y1 = 100 + 64 * math.cos(a), 100 + 64 * math.sin(a)
            x2, y2 = 100 + 53 * math.cos(a), 100 + 53 * math.sin(a)
            ticks += f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{bg}" stroke-width="5"/>'
        return ring + ticks + rect(96, 44, 8, 58, p0) + circ(100, 100, 10, p1)
    if v == 6:  # shield eye
        return (poly(SHIELD, p0)
                + path("M64,100 C86,66 132,66 154,100 C132,134 86,134 64,100 Z", bg)
                + circ(109, 100, 12, p1))
    if v == 7:  # sensor block
        return (rect(38, 48, 124, 112, p0, rx=24)
                + rect(58, 94, 84, 14, bg, rx=7)
                + circ(100, 130, 12, p1)
                + circ(70, 72, 7, bg) + circ(88, 72, 7, bg) + circ(106, 72, 7, bg) + circ(124, 72, 7, bg))
    if v == 8:  # satellite watcher
        ring = f'<path d="{circle_d(100,100,64)} {circle_d(100,100,46)}" fill="{p0}" fill-rule="evenodd"/>'
        return (ring + rect(96, 100, 8, 46, p0) + circ(100, 146, 18, p1)
                + f'<line x1="34" y1="100" x2="12" y2="100" stroke="{p1}" stroke-width="10" stroke-linecap="round"/>')
    # v == 9 sentinel
    body = poly([(58,178),(64,104),(78,54),(100,30),(122,54),(136,104),(142,178)], p0)
    slit = path("M84,92 C92,80 108,80 116,92 C108,104 92,104 84,92 Z", bg)
    base = poly([(48,178),(152,178),(142,156),(58,156)], p1)
    return body + slit + circ(100, 92, 5, p1) + base

# ---------- 5. ITERATIVE UNWIND ----------
def fam_unwind(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # segmented ring
        ring = f'<path d="{circle_d(100,100,64)} {circle_d(100,100,40)}" fill="{p0}" fill-rule="evenodd"/>'
        cuts = ""
        for k in range(3):
            a = math.radians(-90 + 120 * k)
            x1, y1 = 100 + 70 * math.cos(a), 100 + 70 * math.sin(a)
            x2, y2 = 100 + 34 * math.cos(a), 100 + 34 * math.sin(a)
            cuts += f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{bg}" stroke-width="6"/>'
        return ring + cuts + poly([(146,34),(170,58),(140,66)], p0)
    if v == 1:  # u-turn unwind arrow
        return (f'<path d="M148,52 V108 A40,40 0 0 1 68,108 V70" fill="none" stroke="{p0}" '
                f'stroke-width="28" stroke-linecap="butt"/>'
                + poly([(68,22),(100,68),(36,68)], p1))
    if v == 2:  # squared spiral
        return (f'<polyline points="150,148 50,148 50,52 130,52 130,120 74,120 74,86" '
                f'fill="none" stroke="{p0}" stroke-width="22" stroke-linejoin="miter" stroke-linecap="butt"/>'
                + poly([(58,64),(84,50),(84,78)], p1))
    if v == 3:  # chevron stack + spine
        chevs = poly([(100,34),(166,98),(166,128),(100,64),(34,128),(34,98)], p0)
        chevs2 = poly([(100,84),(166,148),(166,170),(100,106),(34,170),(34,148)], p1)
        return chevs + chevs2 + rect(94, 34, 12, 136, p0)
    if v == 4:  # notched ring + arrow
        ring = f'<path d="{circle_d(100,100,62)} {circle_d(100,100,38)}" fill="{p0}" fill-rule="evenodd"/>'
        notch = poly([(100,100),(140,36),(160,58)], bg)
        return ring + notch + poly([(138,26),(166,44),(136,68)], p0)
    if v == 5:  # double arrow cycle
        top = "M56,84 C74,52 132,52 152,84"
        bot = "M144,116 C126,148 68,148 48,116"
        return (f'<path d="{top}" fill="none" stroke="{p0}" stroke-width="24" stroke-linecap="round"/>'
                + poly(arrow_head((152, 84), 48, 26, 0.6), p0)
                + f'<path d="{bot}" fill="none" stroke="{p1}" stroke-width="24" stroke-linecap="round"/>'
                + poly(arrow_head((48, 116), -132, 26, 0.6), p1))
    if v == 6:  # unwind cascade
        return (rect(36, 46, 128, 28, p0, rx=8)
                + rect(58, 86, 106, 28, p0, rx=8)
                + rect(80, 126, 84, 28, p1, rx=8))
    if v == 7:  # offset layers
        return (poly([(38,166),(38,126),(84,126),(84,86),(130,86),(130,46),(162,46),(162,166)], p0)
                + poly([(130,46),(162,46),(162,86),(130,86)], p1)
                + poly(arrow_head((130, 46), -45, 24, 0.6), p0))
    if v == 8:  # shield with unwind cut
        ringcut = (circle_d(100,100,38) + " " + circle_d(100,100,22))
        return (poly(SHIELD, p0)
                + f'<path d="{ringcut}" fill="{bg}" fill-rule="evenodd"/>'
                + poly([(126,72),(150,86),(122,100)], p1))
    # v == 9 capsule steps
    body = rect(44, 36, 112, 132, p0, rx=28)
    steps = (rect(64, 58, 72, 12, bg, rx=6) + rect(64, 88, 52, 12, bg, rx=6)
             + rect(64, 118, 32, 12, bg, rx=6))
    return body + steps + poly([(108,126),(128,140),(104,154)], p1)

# ---------- 6. BLEND POSITION ----------
def fam_blend(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # pool lens
        return (circ(76, 100, 48, p1) + circ(124, 100, 48, p0)
                + path("M100,58 C118,78 118,122 100,142 C82,122 82,78 100,58 Z", bg)
                + circ(100, 100, 12, p1))
    if v == 1:  # collateral stack
        body = (rect(0, 0, 200, 200, p0) + rect(0, 108, 200, 30, p1)
                + rect(0, 138, 200, 62, p2)
                + poly([(110,176),(156,126),(156,176)], bg))
        return clip_group(body, "M46,88 A54,44 0 0 1 154,88 V126 A54,44 0 0 1 46,126 Z", uid)
    if v == 2:  # pool basin
        bowl = "M32,90 A68,68 0 0 0 168,90 Z"
        body = (path(bowl, p0) + rect(0, 88, 200, 28, p1)
                + path(drop_d(100, 74, 20, 38), bg))
        return clip_group(body, bowl, uid)
    if v == 3:  # position frame
        outer = rect(38, 44, 124, 112, p0, rx=20)
        return (outer + rect(62, 68, 76, 64, bg, rx=12)
                + poly([(100,64),(136,100),(100,136),(64,100)], p1))
    if v == 4:  # linked pools
        return (circ(78, 74, 40, p1)
                + f'<circle cx="124" cy="126" r="40" fill="{p0}" stroke="{bg}" stroke-width="8"/>')
    if v == 5:  # lenticular core
        lens = ("M100,20 C140,56 156,80 156,100 C156,120 140,144 100,180 "
                "C60,144 44,120 44,100 C44,80 60,56 100,20 Z")
        body = (path(lens, p0) + path(drop_d(100, 102, 26, 52), bg)
                + path(drop_d(100, 110, 14, 80), p1))
        return body
    if v == 6:  # blend columns
        return (rect(40, 72, 34, 100, p0) + rect(126, 52, 34, 120, p1)
                + rect(40, 48, 120, 24, p0))
    if v == 7:  # pool drop
        return (path(drop_d(100, 122, 48, 22), p0)
                + path("M100,54 C124,86 124,118 100,140 C76,118 76,86 100,54 Z", bg)
                + path(drop_d(100, 118, 20, 74), p1))
    if v == 8:  # blended drop
        drop = drop_d(100, 122, 52, 20)
        s_curve = "M100,20 C122,62 78,96 100,128 C112,148 102,168 94,180"
        body = (path(drop, p1)
                + path("M100,20 C122,62 78,96 100,128 C112,148 102,168 94,180 L40,200 L40,0 Z", p0)
                + f'<path d="{s_curve}" fill="none" stroke="{bg}" stroke-width="6"/>')
        return clip_group(body, drop, uid)
    # v == 9 position shield
    d = "M40,104 A52,52 0 1 1 144,104 A52,52 0 1 1 40,104 Z"
    return (poly(SHIELD, p0) + path("M72,100 C84,72 116,72 128,100 C116,128 84,128 72,100 Z", bg)
            + path(drop_d(100, 104, 16, 68), p1))

# ---------- 7. TRIGGER / THRESHOLD ----------
def fam_trigger(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # bar + breakout spike
        return (rect(32, 112, 136, 24, p0, rx=6)
                + poly([(100,34),(142,112),(58,112)], p1)
                + poly([(100,62),(120,112),(80,112)], p0))
    if v == 1:  # threshold disc
        return (circ(100, 100, 66, p0) + rect(54, 96, 92, 8, bg)
                + poly([(100,60),(130,96),(70,96)], p1))
    if v == 2:  # latch gate
        d = ("M50,172 L50,94 A50,50 0 0 1 150,94 L150,172 L124,172 L124,98 "
             "A24,24 0 0 0 76,98 L76,172 Z")
        return (path(d, p0) + poly([(70,74),(142,120),(132,136),(60,90)], p1))
    if v == 3:  # breach arrow onto threshold
        return (poly([(100,128),(146,70),(117,70),(117,30),(83,30),(83,70),(54,70)], p0)
                + rect(32, 146, 136, 24, p1, rx=6))
    if v == 4:  # toggle switch
        return (rect(34, 80, 132, 40, p0, rx=20) + circ(132, 100, 30, p1)
                + rect(54, 95, 78, 10, bg, rx=5) + circ(132, 100, 10, bg))
    if v == 5:  # threshold ridge
        ridge = [(34,166),(64,70),(94,118),(136,42),(168,166)]
        body = poly(ridge, p0) + rect(26, 112, 148, 16, p1)
        return clip_group(body, poly_d(ridge), uid)
    if v == 6:  # trigger chevron
        return (poly([(100,38),(166,102),(166,132),(100,68),(34,132),(34,102)], p0)
                + rect(42, 132, 116, 20, p1, rx=4))
    if v == 7:  # threshold bolt
        bolt = [(116,24),(52,110),(92,110),(72,176),(150,86),(108,86)]
        body = poly(bolt, p0) + rect(30, 96, 140, 16, p1)
        return clip_group(body, poly_d(bolt), uid)
    if v == 8:  # trigger ring
        ring = f'<path d="{circle_d(100,100,62)} {circle_d(100,100,38)}" fill="{p0}" fill-rule="evenodd"/>'
        return ring + rect(78, 94, 44, 12, p1, rx=4) + poly([(100,28),(122,52),(100,72),(78,52)], p1)
    # v == 9 breach shield
    return poly(SHIELD, p0) + poly([(100,54),(136,104),(116,104),(116,148),(84,148),(84,104),(64,104)], bg)

# ---------- 8. NON-CUSTODIAL SMART ACCOUNT ----------
def fam_vault(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # vault door
        d = "M56,176 V78 A44,44 0 0 1 144,78 V176 Z"
        return (path(d, p0) + circ(100, 96, 18, bg)
                + poly([(92,102),(108,102),(114,148),(86,148)], bg))
    if v == 1:  # safe dial
        ring = circ(100, 100, 66, p0)
        ticks = ""
        for k in range(8):
            a = math.radians(45 * k)
            x1, y1 = 100 + 60 * math.cos(a), 100 + 60 * math.sin(a)
            x2, y2 = 100 + 48 * math.cos(a), 100 + 48 * math.sin(a)
            ticks += f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{bg}" stroke-width="5"/>'
        return ring + ticks + circ(100, 100, 26, p1) + rect(94, 40, 12, 120, p0, rx=6) + circ(100, 100, 10, bg)
    if v == 2:  # bold key
        return (f'<path d="{circle_d(66,100,34)} {circle_d(66,100,14)}" fill="{p0}" fill-rule="evenodd"/>'
                + rect(82, 90, 86, 20, p0, rx=4)
                + rect(128, 110, 14, 28, p0) + rect(150, 110, 14, 22, p0))
    if v == 3:  # padlock
        return (f'<path d="M70,96 V74 A30,30 0 0 1 130,74 V96" fill="none" stroke="{p0}" stroke-width="20"/>'
                + rect(44, 90, 112, 84, p0, rx=22)
                + circ(100, 122, 15, bg) + poly([(91,128),(109,128),(116,156),(84,156)], bg))
    if v == 4:  # custody shield + keyhole
        return (poly(SHIELD, p0) + circ(100, 86, 20, bg)
                + poly([(92,94),(108,94),(116,146),(84,146)], bg))
    if v == 5:  # vault cube
        T, UR, LR, B, LL, UL, C = (100,32),(160,66),(160,134),(100,168),(40,134),(40,66),(100,100)
        return (poly([T,UR,C,UL], p2) + poly([UL,C,B,LL], p0) + poly([UR,LR,B,C], p1)
                + circ(70, 118, 13, bg) + poly([(64,124),(76,124),(82,152),(58,152)], bg))
    if v == 6:  # fingerprint block
        body = rect(38, 40, 124, 120, p0, rx=26)
        arcs = (f'<path d="M70,140 V104 A30,30 0 0 1 130,104 V140" fill="none" stroke="{bg}" stroke-width="8" stroke-linecap="round"/>'
                + f'<path d="M84,140 V106 A16,16 0 0 1 116,106 V140" fill="none" stroke="{bg}" stroke-width="8" stroke-linecap="round"/>'
                + f'<line x1="100" y1="112" x2="100" y2="140" stroke="{bg}" stroke-width="8" stroke-linecap="round"/>')
        return body + arcs
    if v == 7:  # policy frame
        return (rect(36, 44, 128, 112, p0, rx=22)
                + poly([(100,60),(136,100),(100,140),(64,100)], bg)
                + rect(92, 88, 16, 24, p1, rx=6))
    if v == 8:  # account gate
        d = "M50,176 L50,96 A50,50 0 0 1 150,96 L150,176 L124,176 L124,100 A24,24 0 0 0 76,100 L76,176 Z"
        return (path(d, p0) + circ(100, 96, 16, bg)
                + poly([(93,102),(107,102),(112,138),(88,138)], bg))
    # v == 9 vault monolith
    return (rect(58, 24, 84, 152, p0, rx=30) + circ(100, 82, 26, p1)
            + rect(78, 112, 44, 10, bg, rx=5) + rect(78, 134, 44, 10, bg, rx=5)
            + circ(100, 82, 10, bg))

# ---------- 9. KYROOS MONOGRAM ----------
def k_parts(fill_stem, fill_up, fill_low):
    return (rect(42, 36, 30, 128, fill_stem)
            + poly(bar_pts((60,104),(138,42),30), fill_up)
            + poly(bar_pts((70,98),(142,154),30), fill_low))

def k_clip(uid, inner):
    clip = (rect(42, 36, 30, 128, "#000")
            + poly(bar_pts((60,104),(138,42),30), "#000")
            + poly(bar_pts((70,98),(142,154),30), "#000"))
    return (f'<defs><clipPath id="k{uid}">'
            f'<rect x="42" y="36" width="30" height="128"/>'
            f'<polygon points="{P(bar_pts((60,104),(138,42),30))}"/>'
            f'<polygon points="{P(bar_pts((70,98),(142,154),30))}"/>'
            f'</clipPath></defs><g clip-path="url(#k{uid})">{inner}</g>')

def fam_k(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # solid two-tone K
        return k_parts(p0, p0, p1)
    if v == 1:  # shield K cutout
        return (poly(SHIELD, p0)
                + rect(74, 60, 14, 80, bg)
                + poly(bar_pts((85,100),(128,64),15), bg)
                + poly(bar_pts((88,94),(126,136),15), bg))
    if v == 2:  # hex K cutout
        hexa = [(100,22),(168,61),(168,139),(100,178),(32,139),(32,61)]
        return (poly(hexa, p0)
                + rect(73, 62, 15, 76, bg)
                + poly(bar_pts((86,100),(131,64),16), bg)
                + poly(bar_pts((88,94),(129,136),16), bg))
    if v == 3:  # diamond K cutout
        dia = [(100,22),(178,100),(100,178),(22,100)]
        return (poly(dia, p0)
                + rect(72, 58, 15, 84, bg)
                + poly(bar_pts((85,100),(130,62),16), bg)
                + poly(bar_pts((88,94),(128,138),16), bg))
    if v == 4:  # faceted K
        return k_parts(p1, p0, p2)
    if v == 5:  # reserve K
        body = k_parts(p0, p0, p0)
        wave_fill = (f'<path d="M20,122 C48,106 76,134 104,118 C128,104 152,122 180,110 '
                     f'L180,200 L20,200 Z" fill="{p1}"/>')
        return k_clip(uid, body + wave_fill)
    if v == 6:  # keeper K (eye on stem)
        return (k_parts(p0, p0, p1)
                + path("M48,82 C56,68 72,68 80,82 C72,96 56,96 48,82 Z", bg)
                + circ(64, 82, 5, p1))
    if v == 7:  # trigger K (threshold bar)
        body = k_parts(p0, p0, p0)
        return k_clip(uid, body + rect(20, 94, 170, 10, p1))
    if v == 8:  # unwind K (lower leg split into tranches)
        A, B = (70.0, 98.0), (142.0, 154.0)
        def lerp(t):
            return (A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t)
        parts = rect(42, 36, 30, 128, p0) + poly(bar_pts((60, 104), (138, 42), 30), p0)
        for t0, t1 in [(0.0, 0.44), (0.52, 0.80), (0.88, 1.0)]:
            parts += poly(bar_pts(lerp(t0), lerp(t1), 30), p1)
        return parts
    # v == 9 shard K
    stem = poly([(57,22),(72,38),(72,162),(57,178),(42,162),(42,38)], p0)
    return (stem + poly(bar_pts((66,102),(138,42),28), p1)
            + poly(bar_pts((72,96),(140,156),28), p0))

# ---------- 10. TWO-STAGE DEFENSE ----------
def fam_twostage(v, c, uid):
    p0, p1, p2, bg = c["p0"], c["p1"], c["p2"], c["bg"]
    if v == 0:  # nested shields
        return (poly(SHIELD, p0) + poly(scale_pts(SHIELD, 0.66, 100, 101), bg)
                + poly(scale_pts(SHIELD, 0.52, 100, 101), p1))
    if v == 1:  # two-stage steps
        pts = [(38,166),(38,120),(78,120),(78,74),(118,74),(118,48),(150,48),(150,166)]
        return poly(pts, p0) + poly([(118,48),(150,48),(150,74),(118,74)], p1)
    if v == 2:  # linked stages
        top = f'<path d="{circle_d(100,74,40)} {circle_d(100,74,20)}" fill="{p0}" fill-rule="evenodd"/>'
        bot = (f'<path d="{circle_d(100,126,40)} {circle_d(100,126,20)}" fill="{p1}" fill-rule="evenodd" '
               f'stroke="{bg}" stroke-width="8"/>')
        return top + bot
    if v == 3:  # stage chevrons + spine
        return (poly([(100,32),(166,96),(166,126),(100,62),(34,126),(34,96)], p0)
                + poly([(100,78),(166,142),(166,166),(100,102),(34,166),(34,142)], p1)
                + rect(94, 32, 12, 136, p0))
    if v == 4:  # walls + recovery arrow
        return (rect(34, 156, 132, 22, p0, rx=6)
                + rect(42, 66, 30, 96, p0, rx=8)
                + rect(128, 48, 30, 114, p0, rx=8)
                + poly([(100,64),(126,98),(110,98),(110,136),(90,136),(90,98),(74,98)], p1))
    if v == 5:  # twin drops
        return (path(drop_d(84, 128, 44, 32), p0) + path(drop_d(140, 94, 26, 54), p1))
    if v == 6:  # layered shield
        return (poly(SHIELD, p0)
                + f'<line x1="56" y1="94" x2="144" y2="94" stroke="{bg}" stroke-width="8"/>'
                + f'<line x1="56" y1="118" x2="144" y2="118" stroke="{bg}" stroke-width="8"/>')
    if v == 7:  # two-phase arrow
        return (f'<polyline points="38,142 74,142 74,104 108,104 108,66 132,66" fill="none" stroke="{p0}" stroke-width="24" stroke-linejoin="miter" stroke-linecap="butt"/>'
                + poly(arrow_head((132, 66), -38, 28, 0.6), p1))
    if v == 8:  # offset shields
        return (poly(scale_pts(SHIELD, 0.8, 88, 96), p1)
                + poly(scale_pts(SHIELD, 0.8, 112, 112), p0))
    # v == 9 protection stack
    return (rect(34, 48, 132, 34, p0, rx=12) + rect(34, 88, 132, 34, p1, rx=12)
            + rect(34, 128, 132, 34, p2, rx=12)
            + circ(100, 106, 14, bg) + poly([(93,112),(107,112),(112,148),(88,148)], bg))

# ---------- ASSEMBLE ----------
FAMS = [
    ("01", "HEALTH-FACTOR RESCUE", "dip below threshold · trigger · recovery", fam_hf),
    ("02", "RESERVE BUFFER", "Stage 1 reserve-first USDC repay", fam_reserve),
    ("03", "DUAL ORACLE GUARD", "two independent checks must agree", fam_dual),
    ("04", "KEEPER WATCH", "24/7 monitoring · 5-second checks", fam_keeper),
    ("05", "ITERATIVE UNWIND", "Stage 2 withdraw · swap · repay", fam_unwind),
    ("06", "BLEND POSITION", "collateral + debt in Blend V2", fam_blend),
    ("07", "TRIGGER / THRESHOLD", "breach detection · policy latch", fam_trigger),
    ("08", "SMART ACCOUNT", "non-custodial vault · policy bound", fam_vault),
    ("09", "KYROOS MONOGRAM", "K carrying each protection mechanic", fam_k),
    ("10", "TWO-STAGE DEFENSE", "reserve first · unwind fallback", fam_twostage),
]

PAL_DARK = {"bg": "#11161d", "p0": "#f8fafc", "p1": "#a9b4c4", "p2": "#6b7787"}
PAL_LIGHT = {"bg": "#e8eaed", "p0": "#0b0d10", "p1": "#3a4250", "p2": "#6b7280"}

sections = []
idx = 0
for row, (num, name, desc, fn) in enumerate(FAMS):
    cells = []
    for col in range(10):
        idx += 1
        light_tile = (row + col) % 2 == 0
        c = PAL_LIGHT if light_tile else PAL_DARK
        body = fn(col, c, idx)
        cells.append(
            f'<figure style="background:{c["bg"]}"><svg viewBox="0 0 200 200">{body}</svg>'
            f'<figcaption class="{"light" if light_tile else "dark"}">{idx:02d}</figcaption></figure>'
        )
    sections.append(
        f'<section><div class="rowhead"><span class="num">{num}</span>'
        f'<span class="name">{name}</span><span class="desc">{desc}</span></div>'
        f'<div class="grid">{"".join(cells)}</div></section>'
    )

html = f"""<!doctype html>
<html><head><meta charset="utf-8"><style>
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:#07090c; font-family:Arial,Helvetica,sans-serif; }}
  .sheet {{ padding:22px; width:1704px; }}
  section {{ margin-bottom:12px; }}
  .rowhead {{ height:18px; display:flex; align-items:baseline; gap:10px; color:#8b97a8; }}
  .rowhead .num {{ font-size:10px; letter-spacing:1px; color:#5f6b7c; }}
  .rowhead .name {{ font-size:11px; font-weight:700; letter-spacing:2px; color:#c9d2df; }}
  .rowhead .desc {{ font-size:10px; color:#5f6b7c; letter-spacing:0.5px; }}
  .grid {{ display:grid; grid-template-columns:repeat(10,1fr); gap:12px; }}
  figure {{ margin:0; text-align:center; border-radius:12px; padding:6px 0 2px; }}
  svg {{ width:128px; height:128px; display:block; margin:0 auto; }}
  figcaption {{ font-size:11px; line-height:14px; margin-top:2px; }}
  figcaption.dark {{ color:#6b7787; }}
  figcaption.light {{ color:#6b7280; }}
</style></head><body>
<div class="sheet">
{''.join(sections)}
</div>
</body></html>"""

with open(r"logo-concepts/contact-sheet-product100.html", "w", encoding="utf-8") as f:
    f.write(html)
print("wrote product-aligned 100")
