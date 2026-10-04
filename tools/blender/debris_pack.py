# Builds the drifting-debris models (client/public/models/debris.glb) in Blender.
#
#   blender -b --factory-startup --python tools/blender/debris_pack.py -- [--preview out.png]
#
# Every asset is modelled from code, painted with per-corner vertex colors (wood grain, rust,
# peeling paint, algae at the waterline), then Cycles bakes real ambient occlusion into those
# colors. The game draws them with the same vertex-colored SOLID_MAT as its procedural props, so
# they sit in the same style. Faces on the "glow" material are drawn unlit (GLOW_MAT) in game.
# Blender is Z-up with the waterline at z = 0; the exporter turns that into three.js Y-up.

import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa: E402,F403

random.seed(7)

# ================================================================ assets


def make_plank():
    a = Asset('plank')
    # two weathered boards still joined by a batten: a piece of a broken pallet or fence
    b1 = xf(board(1.42, 0.25, 0.055, cuts=9, warp=0.012, jag1=0.09), loc=(0.02, -0.15, 0.015), rot=(0, 0, 0.03))
    a.add(b1, wood_fn(WOOD, 0, 1.0))
    b2 = xf(board(1.12, 0.23, 0.05, cuts=8, warp=-0.01, jag0=0.12), loc=(0.1, 0.15, 0.01), rot=(0.02, 0, -0.05))
    a.add(b2, wood_fn(hexc('#b48a5e'), 0, 4.0, paint=hexc('#4f8fa0'), paint_cut=0.05))
    bat = xf(board(0.62, 0.11, 0.045, cuts=3), loc=(-0.36, 0, 0.065), rot=(0, 0, pi / 2 + 0.06))
    a.add(bat, wood_fn(hexc('#8a6a48'), 1, 9.0))
    for y in (-0.15, 0.15):
        for dx in (-0.025, 0.025):
            nail = xf(lathe([(0.0, 0.0), (0.016, 0.0), (0.016, 0.006), (0.0, 0.008)], 6), loc=(-0.36 + dx, y, 0.087))
            a.add(nail, lambda co, n: mix(METAL_D, RUST, 0.6))
    # a bent nail sticking out of the broken end
    a.add(tube([V((0.62, -0.18, 0.04)), V((0.64, -0.18, 0.09)), V((0.68, -0.17, 0.11))], 0.006, 4)[0], RUST_D)
    return a.finish()


def make_logs():
    a = Asset('logs')

    def log(length, r0, r1, loc, rz, seed, bend=0.06):
        n = 16
        pts = [V((-length / 2 + length * i / (n - 1), bend * sin(pi * i / (n - 1)), 0.015 * nz(i * 0.4 + seed))) for i in range(n)]

        def rad(t, ang):
            return r0 + (r1 - r0) * t

        def wob(t, ang, p):
            k = 1 + 0.09 * nz(p.x * 3 + seed, cos(ang) * 1.3, sin(ang) * 1.3)
            if t < 0.06 or t > 0.94:
                k *= 0.93  # weathered, rounded ends
            return k

        bm, caps = tube(pts, rad, 12, True, wobble=wob)
        grain_caps(bm, caps, 2)
        xf(bm, loc=loc, rot=(0, 0, rz))
        cx, cy = loc[0], loc[1]
        dirx, diry = cos(rz), sin(rz)

        def color(co, nrm):
            along = (co.x - cx) * dirx + (co.y - cy) * diry
            if abs(nrm.x * dirx + nrm.y * diry) > 0.75:  # end grain
                acx = co.x - (cx + along * dirx)
                acy = co.y - (cy + along * diry)
                rr = sqrt(acx * acx + acy * acy + (co.z - loc[2]) ** 2)
                c = mix(hexc('#ddc7a0'), hexc('#a8895f'), 0.5 + 0.5 * sin(rr * 95 + nz(co.x * 9) * 2))
                return mul(c, 0.8 if rr < 0.02 else 1.0)
            ang = atan2(co.z - loc[2], (co.y - cy) * dirx - (co.x - cx) * diry)
            c = mul(DRIFT, 1 + 0.1 * nz(along * 4, ang * 3 + seed) + 0.05 * sin(ang * 9 + nz(along * 2 + seed) * 4))
            crack = sin(ang * 6 + nz(along * 1.4 + seed, 0.3) * 3.5)
            if crack > 0.9:  # dark cracks running down the grain
                c = mix(c, hexc('#7d6a50'), smooth(0.9, 0.98, crack))
            if nz(along * 2.5 + 5, ang * 2 + seed) > 0.55:  # a last scrap of bark
                c = mix(c, hexc('#6b5038'), 0.8)
            return wet(c, co, 0.02, ALGAE)

        a.add(bm, color)
        return pts

    pts = log(1.62, 0.17, 0.135, (0, -0.17, 0.02), 0.0, 1.0)
    log(1.25, 0.12, 0.1, (0.08, 0.2, 0.0), 0.28, 6.0, -0.05)
    # branch stubs
    for (x, y, ang, L) in ((0.32, -0.17, 0.9, 0.22), (-0.45, -0.17, 2.3, 0.15)):
        p0 = V((x, y + 0.1 * sin(ang), 0.02 + 0.1 * cos(ang) * 0.5))
        d = V((0.5, sin(ang), cos(ang))).normalized()
        st = tube([p0 - d * 0.05, p0 + d * L * 0.5, p0 + d * L], lambda t, a_: 0.045 * (1 - 0.6 * t), 6)[0]
        a.add(st, lambda co, n: wet(mix(DRIFT, hexc('#9a8566'), 0.35), co, 0.02, ALGAE))
    # a forked stick
    twig = [V((-0.55 + 0.1 * i, 0.42 + 0.02 * sin(i), 0.03)) for i in range(9)]
    a.add(tube(twig, lambda t, a_: 0.035 * (1 - 0.5 * t), 5)[0], lambda co, n: wet(hexc('#a99474'), co))
    fork = [twig[4], twig[4] + V((0.12, 0.08, 0.01)), twig[4] + V((0.25, 0.13, 0.015))]
    a.add(tube(fork, 0.018, 5)[0], hexc('#a99474'))
    return a.finish()


def frond_into(a, root, yaw, length, dry, seed, droop=0.06, n_pairs=22):
    rnd = random.Random(seed)
    n = 14
    pts = []
    for i in range(n):
        t = i / (n - 1)
        d = length * t
        side = 0.1 * t * t
        pts.append(root + V((cos(yaw) * d - sin(yaw) * side, sin(yaw) * d + cos(yaw) * side, 0.04 + droop * sin(pi * t) - 0.02 * t)))
    rach = tube(pts, lambda t, ang: 0.03 * (1 - t) + 0.005, 5)[0]
    a.add(rach, lambda co, nr: mix(hexc('#b9b25a'), hexc('#8c7c3e'), dry))
    fr = frames(pts)
    base = LEAF[rnd.randrange(4)]
    for k in range(n_pairs):
        t = 0.1 + 0.88 * k / (n_pairs - 1)
        fi = t * (n - 1)
        i0 = min(int(fi), n - 2)
        f = fi - i0
        p = pts[i0].lerp(pts[i0 + 1], f)
        T = fr[i0][0]
        T2 = V((T.x, T.y, 0)).normalized()
        S = V((-T2.y, T2.x, 0))
        L = (0.44 * sin(pi * min(1, (t - 0.05) / 0.9)) ** 0.6 + 0.06) * (0.9 + 0.2 * rnd.random())
        for side in (1, -1):
            ang = math.radians(48 + rnd.uniform(-8, 8))
            dvec = (T2 * cos(ang) + S * side * sin(ang)).normalized()
            m = 4
            cl = [p + dvec * (L * s / m) + V((0, 0, 0.01 - 0.05 * (s / m) ** 2)) for s in range(m + 1)]
            leaf = strip(cl, lambda s: 0.034 * (1 - s) ** 0.6 + 0.004, fold=0.5)
            tone = jitter(mix(base, hexc('#b9a253'), dry * 0.9), 0.07)
            tip = mix(tone, hexc('#a88a4a'), 0.5 + 0.5 * dry)

            def color(co, nr, p=p, L=L, tone=tone, tip=tip):
                s = (co - p).length / max(L, 1e-3)
                return mix(tone, tip, smooth(0.55, 1.0, s) * (0.4 + 0.6 * dry))

            a.add(leaf, color)


def make_fronds():
    a = Asset('fronds')
    c = V((-0.05, 0, 0))
    frond_into(a, c + V((-0.65, -0.2, 0)), 0.18, 1.5, 0.05, 1)
    frond_into(a, c + V((0.6, -0.15, 0.01)), 2.55, 1.35, 0.75, 2)
    frond_into(a, c + V((-0.2, 0.45, 0.02)), -0.55, 1.05, 0.25, 3, n_pairs=17)
    # the fibrous boots where the fronds tore from the crown
    for (p, yaw) in ((c + V((-0.65, -0.2, 0.03)), 0.18), (c + V((0.6, -0.15, 0.04)), 2.55)):
        boot = xf(ico(0.07, 1, (1.6, 0.8, 0.5), 0.15, yaw), loc=p, rot=(0, 0, yaw))
        a.add(boot, lambda co, n: mix(hexc('#8c6b45'), hexc('#6b5038'), 0.5 + 0.5 * nz(co.x * 40, co.y * 40)))
    return a.finish(ao_strength=0.45)


def make_kelp():
    a = Asset('kelp')
    rnd = random.Random(11)
    hold = V((-0.55, -0.1, 0.03))
    a.add(xf(ico(0.13, 2, (1.2, 1.0, 0.55), 0.35, 2.0), loc=hold), lambda co, n: mix(hexc('#5b4a2a'), hexc('#3e3320'), 0.5 + nz(co.x * 30, co.y * 30)))
    for s in range(6):
        ang = -0.9 + 1.8 * s / 5 + rnd.uniform(-0.15, 0.15)
        pts = []
        p = hold.copy()
        heading = ang
        for i in range(12):
            pts.append(p.copy())
            heading += rnd.uniform(-0.28, 0.28)
            p += V((cos(heading), sin(heading), 0)) * 0.11
            p.z = 0.035 + 0.012 * sin(i * 1.3 + s)
        a.add(tube(pts, 0.016, 5)[0], hexc('#6b6a2e'))
        for i in range(3, 12, 2):
            q = pts[i]
            fr = frames(pts)[i][0]
            bd = (V((fr.x, fr.y, 0)).normalized() + V((-fr.y, fr.x, 0)) * rnd.uniform(-0.8, 0.8)).normalized()
            bl = 0.32 + rnd.random() * 0.22
            # gas bladder at the base of the blade
            a.add(xf(ico(0.032, 1, (1.5, 1, 1)), loc=q + bd * 0.03 + V((0, 0, 0.012)), rot=(0, 0, atan2(bd.y, bd.x))), hexc('#a8a04a'))
            m = 7
            cl = [q + bd * (0.06 + bl * k / m) + V((0, 0, 0.02)) for k in range(m + 1)]
            tone = jitter(rnd.choice([hexc('#7a8a35'), hexc('#6b7f30'), hexc('#8a8a3a')]), 0.06)
            ph = rnd.random() * 6
            leaf = strip(cl, lambda t: 0.05 * sin(pi * min(1, t * 1.15 + 0.08)) ** 0.5 + 0.005, fold=0.05,
                         ridge=lambda t, ph=ph: 0.012 * sin(t * 22 + ph))
            a.add(leaf, lambda co, n, q=q, tone=tone: mix(mul(tone, 1.12), mul(tone, 0.85), 0.5 + 0.5 * nz(co.x * 18, co.y * 18)))
    # a hitchhiking crab
    crab = V((0.12, 0.06, 0.07))
    orange, dark = hexc('#e0663a'), hexc('#2b2420')
    a.add(xf(ico(0.055, 2, (1.25, 1.0, 0.45)), loc=crab), lambda co, n: mix(orange, hexc('#f0a070'), smooth(0.0, -0.7, n.z)))
    for side in (1, -1):
        for k in range(3):
            leg = [crab + V((-0.03 + 0.03 * k, side * 0.03, 0)), crab + V((-0.04 + 0.035 * k, side * 0.08, 0.01)), crab + V((-0.05 + 0.04 * k, side * 0.1, -0.03))]
            a.add(tube(leg, 0.007, 4, True)[0], orange)
        arm = [crab + V((0.04, side * 0.035, 0.0)), crab + V((0.08, side * 0.06, 0.01))]
        a.add(tube(arm, 0.009, 4)[0], orange)
        a.add(xf(ico(0.022, 1, (1.4, 0.9, 0.7)), loc=crab + V((0.1, side * 0.065, 0.012))), orange)
        a.add(xf(ico(0.008, 1), loc=crab + V((0.05, side * 0.018, 0.03))), dark)
    return a.finish(ao_strength=0.5)


def make_barrel():
    a = Asset('barrel')
    R = 0.3
    # a steel drum lying on its side: rolled rims, two rolling hoops, recessed heads
    prof = []
    xs = [-0.45, -0.44, -0.43, -0.4, -0.3, -0.18, -0.165, -0.15, -0.135, -0.12, 0.0, 0.12, 0.135, 0.15, 0.165, 0.18, 0.3, 0.4, 0.43, 0.44, 0.45]
    for x in xs:
        r = R
        if abs(x) >= 0.43:
            r = R + 0.014
        for hx in (-0.15, 0.15):
            r += 0.012 * max(0, 1 - abs(x - hx) / 0.03)
        prof.append((x, r))
    segs = 20
    rings = []
    for x, r in prof:
        ring = []
        for j in range(segs):
            a_ = 2 * pi * j / segs
            rr = r * (1 + 0.018 * nz(x * 4, cos(a_) * 2, sin(a_) * 2))
            ring.append(V((x, rr * cos(a_), rr * sin(a_))))
        rings.append(ring)
    # recessed heads
    for sgn in (-1, 1):
        inner = [V((sgn * 0.45, (R - 0.012) * cos(2 * pi * j / segs), (R - 0.012) * sin(2 * pi * j / segs))) for j in range(segs)]
        recess = [V((sgn * 0.425, p.y, p.z)) for p in inner]
        if sgn < 0:
            rings = [recess, inner] + rings
        else:
            rings = rings + [inner, recess]
    bm, caps = loft(rings)
    grain_caps(bm, caps, 2)
    xf(bm, loc=(0, 0, 0.03))
    blue = hexc('#3f7f93')

    def color(co, n):
        z = co.z - 0.03
        r = sqrt(co.y ** 2 + z ** 2)
        c = mul(blue, 1 + 0.05 * nz(co.x * 3, co.y * 3, z * 3))
        if abs(co.x) > 0.42 and r > R - 0.02:  # bare steel on the worn rims
            c = mix(hexc('#8f9b9d'), RUST, 0.5 + 0.5 * nz(co.y * 20, z * 20))
        rs = nz(co.x * 3.2 + 2, co.y * 3.2, z * 3.2) + 0.35 * nz(co.x * 11, co.y * 11, z * 11)
        if abs(co.x) < 0.41 and abs(abs(co.x) - 0.15) < 0.03:
            rs += 0.35  # paint chips off the hoops first
        if rs > 0.32:
            c = mix(c, mix(RUST, RUST_D, smooth(0.4, 0.75, rs)), smooth(0.32, 0.42, rs))
        if abs(n.x) > 0.8 and abs(co.x) < 0.44:  # painted heads, a white stencil ring on one
            c = mul(blue, 0.92)
            if co.x > 0 and 0.15 < r < 0.2:
                c = hexc('#e8e4d6')
        return wet(c, co, 0.0, ALGAE)

    a.add(bm, color)
    # bung caps on the +x head
    for (y, z) in ((0.17, 0.05), (-0.17, 0.05)):
        bung = xf(lathe([(0, 0), (0.035, 0), (0.035, 0.018), (0.028, 0.024), (0, 0.024)], 8), loc=(0.425, y, z + 0.03), rot=(0, pi / 2, 0))
        a.add(bung, lambda co, n: mix(hexc('#8f9b9d'), RUST, 0.3))
    return a.finish()


def make_buoy():
    a = Asset('buoy')
    prof = [(0.0, -0.3), (0.17, -0.285), (0.27, -0.2), (0.33, -0.08), (0.345, 0.0), (0.343, 0.066), (0.342, 0.074), (0.335, 0.1), (0.326, 0.126), (0.322, 0.134), (0.29, 0.2), (0.2, 0.27), (0.1, 0.3), (0.0, 0.305)]
    red, white = hexc('#d9493a'), hexc('#f2efe6')

    def body(co, n):
        ang = atan2(co.y, co.x)
        c = white if 0.07 < co.z < 0.13 else red
        c = mul(c, 1 + 0.04 * nz(co.x * 6, co.y * 6, co.z * 6))
        streak = nz(ang * 4.0, 0.3) * 0.8 + nz(ang * 13, 1.7) * 0.4
        if co.z > -0.02 and streak > 0.35:  # rust running down from the cage
            c = mix(c, RUST, smooth(0.35, 0.65, streak) * smooth(-0.02, 0.25, co.z))
        return wet(c, co, 0.0, hexc('#3f5a2c'))

    a.add(lathe(prof, 20), body)
    fender = tube([V((0.358 * cos(2 * pi * i / 24), 0.358 * sin(2 * pi * i / 24), 0.0)) for i in range(24)], 0.032, 6, False, True)[0]
    a.add(fender, lambda co, n: wet(hexc('#2f3234'), co, -0.01, hexc('#3f5a2c')))
    a.add(xf(lathe([(0, 0), (0.12, 0), (0.12, 0.035), (0, 0.04)], 12), loc=(0, 0, 0.29)), METAL_D)
    # the cage around the lamp
    for i in range(4):
        ang = pi / 4 + i * pi / 2
        p0 = V((0.1 * cos(ang), 0.1 * sin(ang), 0.32))
        p1 = V((0.075 * cos(ang), 0.075 * sin(ang), 0.74))
        a.add(tube([p0, p1], 0.012, 5)[0], lambda co, n: mix(METAL_D, RUST, 0.5 * smooth(0.6, 0.35, co.z)))
    ring = tube([V((0.078 * cos(2 * pi * i / 12), 0.078 * sin(2 * pi * i / 12), 0.74)) for i in range(12)], 0.012, 5, False, True)[0]
    a.add(ring, METAL_D)
    a.add(tube([V((0, 0, 0.32)), V((0, 0, 0.6))], 0.024, 8)[0], METAL_D)
    a.add(xf(lathe([(0, 0), (0.05, 0), (0.06, 0.05), (0.055, 0.1), (0, 0.11)], 10), loc=(0, 0, 0.6)), hexc('#ffe7a0'), 'glow')
    a.add(xf(lathe([(0, 0), (0.065, 0), (0.05, 0.03), (0, 0.035)], 10), loc=(0, 0, 0.71)), METAL_D)
    # mooring eye under the hull
    eye = tube([V((0.0, 0.05 * cos(2 * pi * i / 10), -0.33 + 0.05 * sin(2 * pi * i / 10))) for i in range(10)], 0.012, 5, False, True)[0]
    a.add(eye, RUST_D)
    return a.finish()


def make_crate():
    a = Asset('crate')
    rnd = random.Random(5)
    S, Z = 0.72, 0.12  # size, center height
    h = S / 2

    def wfn(seed, axis):
        base = jitter(WOOD_L, 0.07)
        return wood_fn(base, axis, seed)

    # dark inside so the gaps between slats read
    a.add(xf(rbox(S - 0.07, S - 0.07, S - 0.07, 0), loc=(0, 0, Z)), hexc('#3a2c20'), smooth_shade=False)
    for (sx, sy) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        post = xf(board(S, 0.075, 0.075, cuts=1, segs=8), loc=(sx * (h - 0.035), sy * (h - 0.035), Z), rot=(0, pi / 2, 0))
        a.add(post, wfn(rnd.random() * 9, 2))
    gap = 0.05
    slat_h = (S - 2 * gap) / 3
    for face in range(4):
        ang = face * pi / 2
        for k in range(3):
            if face == 1 and k == 2:
                continue  # a missing slat
            z = Z - h + slat_h / 2 + k * (slat_h + gap) + 0.005
            jag = 0.18 if face == 1 and k == 1 else 0.0
            b = board(S - 0.02, slat_h, 0.035, cuts=2, jag1=jag)
            xf(b, rot=(pi / 2, rnd.uniform(-0.02, 0.02), 0))
            xf(b, loc=(0, -(h + 0.004), z))
            xf(b, rot=(0, 0, ang))
            a.add(b, wfn(rnd.random() * 9, 0 if face % 2 == 0 else 1))
    # a diagonal brace on one face
    br = board(S * 1.25, 0.09, 0.03, cuts=3)
    xf(br, rot=(pi / 2, -pi / 4, 0))
    xf(br, loc=(0, -(h + 0.024), Z))
    a.add(br, wfn(3.3, 0))
    # lid boards, one pried loose
    for k in range(4):
        w = (S - 3 * 0.035) / 4
        y = -h + w / 2 + k * (w + 0.035)
        lid = board(S + 0.02, w, 0.035, cuts=3)
        if k == 3:
            xf(lid, rot=(0.0, -0.22, 0.12), loc=(0.06, y + 0.03, Z + h + 0.07))
        else:
            xf(lid, loc=(0, y, Z + h + 0.018))
        a.add(lid, wfn(rnd.random() * 9, 0))
    # a burlap sack visible through the gap
    a.add(xf(ico(0.2, 2, (1.2, 0.9, 0.8), 0.18, 4.0), loc=(0.05, 0.12, Z + 0.1)),
          lambda co, n: mul(hexc('#b9a27a'), 1 + 0.08 * sin(co.x * 160) * sin(co.y * 160)))
    # rope tied round the middle
    pts = []
    for i in range(32):
        t = i / 32 * 2 * pi
        c, s = cos(t), sin(t)
        r = (h + 0.025) / max(abs(c), abs(s)) ** 0.95
        pts.append(V((r * c * 0.98, r * s * 0.98, Z + 0.06 + 0.012 * sin(t * 3))))
    rope = tube(pts, 0.018, 6, False, True)[0]
    a.add(rope, lambda co, n: wet(mul(ROPE, 1 + 0.12 * sin((co.x + co.y) * 120 + co.z * 200)), co))

    return a.finish()


def make_chest():
    a = Asset('chest')
    W, D, H = 0.85, 0.55, 0.4
    z0 = -0.16
    body_c = WOOD_D

    def plank_lines(base, seed):
        def f(co, n):
            c = mul(base, 1 + 0.07 * nz(co.x * 4 + seed, co.y * 4, co.z * 4))
            if (co.z - z0) % 0.1 < 0.012 and abs(n.z) < 0.5:
                c = mul(c, 0.65)
            return wet(c, co, 0.0, ALGAE)
        return f

    body = xf(rbox(W, D, H, 0.025), loc=(0, 0, z0 + H / 2))
    a.add(body, plank_lines(body_c, 0.0))
    # gold heap inside, glowing in the gap of the open lid
    heap = xf(ico(1, 2, (0.38, 0.22, 0.055), 0.25, 3.0), loc=(0, 0, z0 + H - 0.01))
    a.add(heap, lambda co, n: mix(hexc('#ffd65a'), hexc('#ffb52e'), 0.5 + nz(co.x * 30, co.y * 30)), 'glow')
    hinge = V((0, D / 2, z0 + H))
    open_ang = math.radians(20)
    # lid: a half-barrel shell hinged at the back
    segs = 12
    rings = []
    for xx in (-W / 2, W / 2):
        rings.append([V((xx, -cos(pi * j / (segs - 1)) * D / 2, sin(pi * j / (segs - 1)) * D * 0.42 + z0 + H)) for j in range(segs)])
    lid, caps = loft(rings)
    xf(lid, rot=(-open_ang, 0, 0), pivot=hinge)
    a.add(lid, lambda co, n: wet(mul(hexc('#8a5a3c'), 1 + 0.06 * nz(co.x * 5, co.y * 5, co.z * 5)), co), smooth_shade=True)
    gold = lambda co, n: mix(GOLD, hexc('#8a6a2a'), smooth(0.2, 0.6, nz(co.x * 15, co.y * 15, co.z * 15)))
    for bx in (-0.3, 0.3):
        a.add(xf(rbox(0.06, D + 0.02, H + 0.01, 0.008), loc=(bx, 0, z0 + H / 2)), gold)
        rings = []
        for xx in (bx - 0.03, bx + 0.03):
            rings.append([V((xx, -cos(pi * j / (segs - 1)) * (D / 2 + 0.012), sin(pi * j / (segs - 1)) * (D * 0.42 + 0.012) + z0 + H)) for j in range(segs)])
        band, _ = loft(rings)
        xf(band, rot=(-open_ang, 0, 0), pivot=hinge)
        a.add(band, gold)
        for zz in (z0 + 0.06, z0 + 0.2, z0 + 0.33):
            a.add(xf(ico(0.012, 1), loc=(bx, -D / 2 - 0.012, zz)), hexc('#f0d070'))
    lock = xf(rbox(0.14, 0.03, 0.16, 0.01), loc=(0, -D / 2 - 0.012, z0 + H - 0.07))
    a.add(lock, lambda co, n: hexc('#1e1a14') if n.y < -0.8 and abs(co.x) < 0.012 and abs(co.z - (z0 + H - 0.07)) < 0.035 else GOLD)
    for sx in (-1, 1):
        for sy in (-1, 1):
            a.add(xf(rbox(0.07, 0.07, 0.07, 0.01), loc=(sx * (W / 2 - 0.02), sy * (D / 2 - 0.02), z0 + 0.025)), gold)
    # barnacles crusted on the lower front and sides
    rnd = random.Random(3)
    for _ in range(22):
        side = rnd.choice(((0, -1), (1, 0), (-1, 0)))
        u = rnd.uniform(-0.35, 0.35)
        zz = rnd.uniform(z0 + 0.02, z0 + 0.14)
        if side[1]:
            p, nrm = V((u, -D / 2 - 0.002, zz)), V((0, -1, 0))
        else:
            p, nrm = V((side[0] * (W / 2 + 0.002), u * 0.6, zz)), V((side[0], 0, 0))
        r = rnd.uniform(0.012, 0.026)
        b = cone(r, r * 1.3, 6)
        rot = nrm.to_track_quat('Z', 'Y').to_euler()
        xf(b, loc=p, rot=(rot.x, rot.y, rot.z))
        a.add(b, lambda co, n: mix(hexc('#ddd6c4'), hexc('#a59d88'), 0.5 + nz(co.x * 60, co.z * 60)))
    # seaweed draped over the front
    for (x0, L) in ((-0.18, 0.32), (0.12, 0.25), (0.34, 0.2)):
        cl = []
        for k in range(8):
            t = k / 7
            lid_top = V((x0, -D / 2 * cos(open_ang * 0.6) - 0.02, z0 + H + D * 0.32))
            cl.append(lid_top + V((0.03 * sin(t * 5), -0.02 - 0.05 * min(1, t * 3), -L * t * 1.6)))
        leaf = strip(cl, lambda t: 0.03 * (1 - t * 0.6), up=V((0, -1, 0)), fold=0.0)
        bmesh.ops.recalc_face_normals(leaf, faces=leaf.faces)
        for f in leaf.faces:
            if f.normal.y > 0:
                f.normal_flip()
        a.add(leaf, lambda co, n: mix(hexc('#4f7f3f'), hexc('#6e9f4a'), 0.5 + nz(co.x * 20, co.z * 20)))
    return a.finish(ao_strength=0.55)

# ================================================================ build


for fn in (make_plank, make_logs, make_fronds, make_kelp, make_barrel, make_buoy, make_crate, make_chest):
    fn()
export_pack('debris.glb')
