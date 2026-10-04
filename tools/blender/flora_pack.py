# Builds the island palms and rocks (client/public/models/flora.glb) in Blender.
#
#   blender -b --factory-startup --python tools/blender/flora_pack.py -- [--preview out.png]
#
# Palms: a ringed, leaning trunk with a flared root collar, a crown shaft, a coconut cluster, live
# fronds of drooping triangular leaflets and a couple of dead brown fronds hanging under the crown.
# Rocks: icospheres cleaved by random planes into faceted stones, painted with lichen, moss and a
# sandy foot. The game places them with a random yaw and scale (world/flora.ts), so each variant is
# authored at a typical size: palms 4.5-6 m tall with the trunk base at z = -0.4, rocks about 2 m
# across sunk 0.3 m below z = 0.

import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa: E402,F403

random.seed(21)

TRUNK = hexc('#9a8668')
TRUNK_D = hexc('#6e5c45')
DEAD = hexc('#9c7a4a')
ROCK = hexc('#a9b1a7')
MOSS = hexc('#7a9a55')
LICHEN = hexc('#d8c27a')
SANDY = hexc('#cdb88a')


def frond(a, top, yaw, length, rise, droop, tone, pairs=19, dead=False, rnd=random):
    n = 7
    pts = []
    twist = rnd.uniform(-0.15, 0.15)
    for i in range(n):
        t = i / (n - 1)
        d = length * t
        y = length * (rise * t - droop * t * t)
        ang = yaw + twist * t
        pts.append(top + V((cos(ang) * d, sin(ang) * d, y)))
    rib = mix(hexc('#b9b25a'), DEAD, 0.8) if dead else hexc('#a7a24e')
    a.add(tube(pts, lambda t, _a: 0.05 * (1 - t) + 0.014, 3)[0], rib)
    fr = frames(pts)
    bm = bmesh.new()
    cols = []
    for k in range(pairs):
        t = 0.14 + 0.83 * k / (pairs - 1)
        fi = t * (n - 1)
        i0 = min(int(fi), n - 2)
        p = pts[i0].lerp(pts[i0 + 1], fi - i0)
        T = fr[i0][0]
        S = T.cross(V((0, 0, 1))).normalized()
        L = length * (0.33 * sin(pi * min(1.0, t * 1.05)) ** 0.6 + 0.05) * rnd.uniform(0.9, 1.1)
        for side in (1, -1):
            sweep = math.radians(rnd.uniform(45, 58))
            d = (T * cos(sweep) + S * side * sin(sweep)).normalized()
            tip = p + d * L + V((0, 0, -L * (0.75 if dead else 0.42)))
            b0, b1 = p - T * 0.075, p + T * 0.075
            c = jitter(mix(tone, DEAD, 0.85) if dead else tone, 0.08)
            for tri in ((b0, b1, tip), (b1, b0, tip)):
                f = bm.faces.new([bm.verts.new(q) for q in tri])
                cols.append((f, c, tip, p, L))
    bm.normal_update()
    # each leaflet keeps its own tone, yellowing toward the tip; faces stay in creation order
    me_colors = []
    for f, c, tip, p, L in cols:
        tipc = mix(c, hexc('#c2a852'), 0.55) if not dead else mul(c, 0.8)
        me_colors.append([mix(c, tipc, smooth(0.5, 1.0, min(1.0, (v.co - p).length / L))) for v in f.verts])
    ob = a.add(bm, (0.5, 0.5, 0.5))
    attr = ob.data.color_attributes['Col']
    for poly, vc in zip(ob.data.polygons, me_colors):
        for li, c in zip(poly.loop_indices, vc):
            attr.data[li].color = (*lin(c), 1.0)


def make_palm(name, H, lean, scurve, n_fronds, nuts, seed):
    rnd = random.Random(seed)
    a = Asset(name)
    N = 22
    yaw = rnd.uniform(0, 6.28)
    pts = []
    for i in range(N + 1):
        t = i / N
        off = lean * H * (t * t * 0.9) - scurve * H * 0.22 * sin(pi * t)
        side = 0.04 * H * sin(t * 4 + seed)
        pts.append(V((off, side, -0.4 + (H + 0.4) * t)))
    ring_h = (H + 0.4) / N

    def rad(t, ang):
        return (0.22 - 0.075 * t) + 0.22 * max(0.0, 1 - t * 9) ** 2

    def wob(t, ang, p):
        i = round(t * N)
        k = 1.06 if i % 2 == 0 else 0.96
        return k * (1 + 0.03 * nz(cos(ang) * 2, sin(ang) * 2, p.z * 0.7 + seed))

    def trunk_color(co, n):
        i = round((co.z + 0.4) / ring_h)
        c = mix(TRUNK, TRUNK_D, 0.15 if i % 2 == 0 else 0.6)
        c = mul(c, 1 + 0.08 * nz(atan2(co.y, co.x) * 2, co.z * 0.6 + seed))
        if co.z < 0.25:
            c = mix(c, hexc('#5e4c38'), smooth(0.25, -0.3, co.z))
        return c

    a.add(tube(pts, rad, 7, True, wobble=wob)[0], trunk_color)
    for r in range(6):
        ang = r / 6 * 2 * pi + rnd.uniform(-0.3, 0.3)
        p0 = V((cos(ang) * 0.3, sin(ang) * 0.3, -0.25))
        p1 = V((cos(ang) * 0.5, sin(ang) * 0.5, -0.5))
        a.add(tube([p0, (p0 + p1) / 2 + V((0, 0, 0.03)), p1], lambda t, _a: 0.09 * (1 - 0.7 * t), 5)[0], hexc('#6a5640'))
    top = pts[-1]
    a.add(xf(ico(0.24, 1, (1, 1, 1.5), 0.08, seed), loc=top + V((0, 0, 0.12))), hexc('#7d7a45'))
    for k in range(nuts):
        ang = k / nuts * 2 * pi + rnd.uniform(-0.3, 0.3)
        c = hexc('#7d8a3a') if rnd.random() < 0.6 else hexc('#6b4a2b')
        nut = lathe([(sin(pi * j / 4) * 0.13, -cos(pi * j / 4) * 0.14) for j in range(5)], 7)
        a.add(xf(nut, loc=top + V((cos(ang) * 0.24, sin(ang) * 0.24, -0.12 - 0.08 * (k % 2)))), c)
    scale = H / 5.5
    base_tone = LEAF[rnd.randrange(4)]
    for f in range(n_fronds):
        fy = f / n_fronds * 2 * pi + rnd.uniform(-0.25, 0.25)
        frond(a, top + V((0, 0, 0.18)), fy, rnd.uniform(2.5, 3.2) * scale, rnd.uniform(0.45, 0.8), rnd.uniform(1.05, 1.45),
              jitter(base_tone, 0.12), rnd=rnd)
    for f in range(1):  # a young frond still standing up in the middle
        frond(a, top + V((0, 0, 0.25)), rnd.uniform(0, 6.28), 1.6 * scale, 1.35, 0.6, mul(base_tone, 1.15), pairs=10, rnd=rnd)
    for f in range(2):  # old ones hanging dead along the trunk
        frond(a, top + V((0, 0, -0.05)), rnd.uniform(0, 6.28), 1.9 * scale, -0.4, 0.9, base_tone, pairs=9, dead=True, rnd=rnd)
    return a.finish(ao_strength=0.5, ao_dist=0.6)


def rock_bm(seed, cuts, sq, bump=0.12, planes=()):
    rnd = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    pl = list(planes)
    for _ in range(cuts):
        n = V((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.3, 1))).normalized()
        pl.append((n, rnd.uniform(0.6, 0.86)))
    for v in bm.verts:
        p = v.co * (1 + bump * nz(v.co.x * 1.7 + seed, v.co.y * 1.7, v.co.z * 1.7))
        for n, d in pl:
            e = p.dot(n) - d
            if e > 0:
                p = p - n * e
        p = V((p.x * sq[0], p.y * sq[1], max(p.z, -0.5) * sq[2]))
        v.co = p
    zmin = min(v.co.z for v in bm.verts)
    bmesh.ops.translate(bm, vec=V((0, 0, -0.3 - zmin * 0.45 - 0.0)), verts=bm.verts)
    return bm


def rock_color(seed, base=ROCK):
    def f(co, n):
        c = mul(base, 1 + 0.09 * nz(co.x * 1.3 + seed, co.y * 1.3, co.z * 1.3) + 0.04 * nz(co.x * 6, co.y * 6, co.z * 6 + seed))
        c = mix(c, hexc('#c4b9a4'), 0.25 * smooth(0.2, 0.6, nz(co.x * 0.8, co.y * 0.8 + seed, 2)))  # warm and cool patches
        band = sin(co.z * 9 + nz(co.x * 1.5, co.y * 1.5, seed) * 2)
        c = mul(c, 1 - 0.07 * smooth(0.6, 1.0, band))  # faint strata
        if n.z > 0.45:
            m = nz(co.x * 2.2 + seed, co.y * 2.2, co.z)
            if m > 0.12:
                c = mix(c, MOSS, smooth(0.12, 0.4, m) * smooth(0.45, 0.8, n.z))
        sp = nz(co.x * 7 + seed, co.y * 7, co.z * 7)
        if sp > 0.42 and n.z > -0.2:
            c = mix(c, LICHEN, 0.75)
        if co.z < -0.12:
            c = mix(c, SANDY, 0.5 * smooth(-0.12, -0.32, co.z))
        return c
    return f


def make_rock(name, parts):
    a = Asset(name)
    for (seed, cuts, sq, loc, rz, planes) in parts:
        bm = rock_bm(seed, cuts, sq, planes=planes)
        xf(bm, loc=loc, rot=(0, 0, rz))
        a.add(bm, rock_color(seed))
    return a.finish(ao_strength=0.6, ao_dist=0.5, split=28)


make_palm('palm_0', 6.0, 0.35, 0.0, 10, 5, 1)
make_palm('palm_1', 5.4, 0.75, 0.0, 9, 4, 2)
make_palm('palm_2', 4.5, 0.15, 0.0, 10, 7, 3)
make_palm('palm_3', 5.8, 0.6, 0.35, 10, 5, 4)

make_rock('rock_0', [(1, 3, (1.0, 0.9, 0.75), (0, 0, 0), 0, ())])
make_rock('rock_1', [(2, 9, (1.0, 0.85, 0.85), (0, 0, 0), 0, ())])
make_rock('rock_2', [(3, 5, (1.1, 0.85, 0.42), (0, 0, 0), 0, ())])
make_rock('rock_3', [(4, 7, (0.7, 0.62, 1.3), (0, 0, 0.1), 0, ())])
make_rock('rock_4', [(5, 4, (0.95, 0.9, 0.8), (-0.1, 0, 0), 0.1, [(V((1, 0, 0)), 0.02)]),
                     (6, 4, (0.95, 0.85, 0.75), (0.12, 0.02, -0.03), -0.05, [(V((-1, 0, 0)), 0.02)])])
make_rock('rock_5', [(7, 6, (0.75, 0.7, 0.6), (0, 0, 0), 0, ()),
                     (8, 6, (0.38, 0.35, 0.3), (0.72, 0.35, -0.12), 0.5, ()),
                     (9, 5, (0.28, 0.3, 0.24), (-0.55, 0.6, -0.15), 1.1, ())])

export_pack('flora.glb', cols=5, spacing=5.5, cam=(0, -30, 22), lens=40)
