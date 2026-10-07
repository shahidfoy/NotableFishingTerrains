# Builds the sea creatures that need their own shape (client/public/models/creatures.glb) in Blender:
# everything that isn't a fish, plus the sharks and the odd-shaped fish.
#
#   blender -b --factory-startup --python tools/blender/creature_pack.py -- [--preview out.png]
#
# One node per species id, used for the hooked creature in a fight (fishing/Creatures.ts) and for
# the ocean-legend sightings (world/SeaLife.ts). They're modelled in game axes (x, y up, z forward)
# with the head toward +z, then normalised so the longest horizontal extent is 1, like the fish
# silhouette they replace. The game animates each with a body-wave style picked per species.
# Extra parts for the sightings: kraken_body / kraken_arm / kraken_tip (the kraken's rising arms
# are chains of arm segments), and turtle_shell / turtle_flipper_l / turtle_flipper_r, authored in
# metres with the head toward +x to match the island turtle's rig.

import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa: E402,F403

random.seed(33)

INK = hexc('#15110e')
CREAM = hexc('#efe3cc')


def gn(n):
    return V((n.x, n.z, -n.y))


def gfn(fn):
    """A color function written in game axes."""
    return lambda co, n: fn(V(gco(co)), gn(n))


def gtube(pts, radius, segs=6, caps=True, wobble=None):
    return tube([G(*p) for p in pts], radius, segs, caps, wobble=wobble)[0]


def gico(r, at, scale=(1, 1, 1), sub=2, bump=0.0, seed=0.0, ry=0.0):
    bm = ico(r, sub, (scale[0], scale[2], scale[1]), bump, seed)
    return xf(bm, loc=G(*at), rot=(0, 0, -ry))


def slab(pts, y=0.0, thick=0.012):
    """A flat fin from a polygon in the horizontal plane (game x, z), given some thickness."""
    bm = bmesh.new()
    top = [bm.verts.new(G(x, y + thick / 2, z)) for (x, z) in pts]
    bot = [bm.verts.new(G(x, y - thick / 2, z)) for (x, z) in pts]
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((top[j], top[i], bot[i], bot[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def two_sided(bm):
    """Give a thin sheet a back face (the game's material draws front faces only)."""
    for f in list(bm.faces):
        bm.faces.new([bm.verts.new(v.co) for v in reversed(f.verts)])
    bm.normal_update()
    return bm


def body(sections, segs=14):
    """Loft along z: sections of (z, half width, half height, centre y, squareness)."""
    rings = []
    for (z, w, h, yc, n) in sections:
        rings.append([G(u, yc + v, z) for (u, v) in superellipse(max(w, 1e-3), max(h, 1e-3), segs, n)])
    return loft(rings)[0]


def wing(sections, k=10):
    """Loft across x: sections of (x, leading z, trailing z, half thickness, centre y)."""
    rings = []
    for (x, lead, trail, th, yc) in sections:
        zc, hc = (lead + trail) / 2, (lead - trail) / 2
        rings.append([G(x, yc + th * sin(2 * pi * j / k), zc + hc * cos(2 * pi * j / k)) for j in range(k)])
    return loft(rings)[0]


def eye(a, at, r, iris=INK, ring=None):
    a.add(gico(r, at, sub=2), (lambda co, n: ring if ring and n.y < 0.2 else iris) if ring else iris)
    x, y, z = at
    a.add(gico(r * 0.3, (x + math.copysign(r * 0.55, x), y + r * 0.55, z + r * 0.45), sub=1), hexc('#ffffff'))


def legs(a, pairs, color, tip=INK):
    for (base, knee, foot, r0) in pairs:
        for s in (1, -1):
            pts = [(s * base[0], base[1], base[2]), (s * knee[0], knee[1], knee[2]), (s * foot[0], foot[1], foot[2])]
            a.add(gtube(pts, lambda t, _a, r0=r0: r0 * (1 - 0.6 * t), 5),
                  gfn(lambda co, n, f=foot: mix(color, tip, smooth(0.8, 0.98, 1 - abs(co.y - f[1]) / 0.2)) if co.y < f[1] + 0.03 else color))


def spots(base, dark, freq=14.0, cut=0.35, belly=None, seed=0.0):
    def f(co, n):
        c = mul(base, 1 + 0.07 * nz(co.x * 5 + seed, co.y * 5, co.z * 5))
        s = nz(co.x * freq + seed, co.y * freq, co.z * freq)
        if s > cut:
            c = mix(c, dark, smooth(cut, cut + 0.15, s))
        if belly and n.y < -0.25:
            c = mix(c, belly, smooth(-0.25, -0.7, n.y))
        return c
    return f

# ================================================================ crustaceans


def tail_fan(a, end, d, color, spread=0.55, L=0.14):
    """Telson and uropods fanning out from `end` along direction `d` (game axes)."""
    for k in (-2, -1, 0, 1, 2):
        ang = k * spread / 2
        dx = d[0] * cos(ang) - d[2] * sin(ang)
        dz = d[0] * sin(ang) + d[2] * cos(ang)
        ln = L * (1.15 if k == 0 else 1.0)
        cl = [G(end[0] + dx * ln * t, end[1] + d[1] * ln * t, end[2] + dz * ln * t) for t in (0, 0.33, 0.66, 1)]
        a.add(strip(cl, lambda t: 0.035 * sin(pi * min(1, t * 0.8 + 0.25)) + 0.004, fold=0.1), gfn(lambda co, n: mix(color, mul(color, 1.25), 0.4)))


def make_shrimp():
    a = Asset('shrimp')
    pink, band = hexc('#eda48c'), hexc('#c8604c')
    n = 18
    pts = []
    for i in range(n):
        s = i / (n - 1)
        pts.append((0, 0.03 - 0.2 * s ** 2.2, 0.36 - 0.78 * s + 0.12 * s ** 3))

    def rad(t, ang):
        r = 0.085 if t < 0.38 else 0.085 - 0.055 * ((t - 0.38) / 0.62) ** 0.9
        if t > 0.38:
            r *= 1 + 0.07 * cos(2 * pi * (t - 0.38) / 0.103)
        return r * (0.82 + 0.35 * abs(sin(ang)))

    def col(co, nrm):
        s = (0.36 - co.z) / 0.72
        c = mix(pink, hexc('#f6cdb8'), 0.3 + 0.2 * nz(co.x * 20, co.y * 20, co.z * 20))
        if s > 0.38 and cos(2 * pi * (s - 0.38) / 0.103) < -0.7:
            c = mix(c, band, 0.6)
        if nz(co.x * 40, co.y * 40, co.z * 40) > 0.45:
            c = mix(c, band, 0.7)
        if nrm.y < -0.4:
            c = mix(c, hexc('#f8e0d0'), 0.5)
        return c

    a.add(tube([G(*p) for p in pts], rad, 10, True)[0], gfn(col))
    end, prev = pts[-1], pts[-2]
    d = V((end[0] - prev[0], end[1] - prev[1], end[2] - prev[2])).normalized()
    tail_fan(a, end, d, pink, 0.6, 0.15)
    a.add(gtube([(0, 0.07, 0.3), (0, 0.1, 0.42), (0, 0.11, 0.52)], lambda t, _a: 0.016 * (1 - t) + 0.002, 4), band)
    for s in (1, -1):
        a.add(gtube([(s * 0.03, 0.05, 0.36), (s * 0.09, 0.08, 0.55), (s * 0.24, 0.05, 0.78), (s * 0.4, -0.02, 0.88)], 0.005, 3), band)
        a.add(gtube([(s * 0.02, 0.06, 0.37), (s * 0.05, 0.1, 0.5)], 0.006, 3), band)
        eye(a, (s * 0.05, 0.075, 0.33), 0.022)
    legs(a, [((0.035, -0.04, 0.3 - i * 0.05), (0.08, -0.07, 0.31 - i * 0.05), (0.1, -0.16, 0.33 - i * 0.05), 0.008) for i in range(5)], pink, band)
    legs(a, [((0.025, -0.08 - i * 0.03, 0.05 - i * 0.07), (0.05, -0.12 - i * 0.03, 0.04 - i * 0.07), (0.05, -0.15 - i * 0.03, 0.02 - i * 0.07), 0.007) for i in range(4)], pink, pink)
    return a.finish(ao_strength=0.5, ao_dist=0.08, normalize=1.0)


def make_crab(name, shell, dark, legL=1.0, spiky=False, big_claw=False):
    a = Asset(name)
    cw, cd = (0.26, 0.24) if spiky else (0.32, 0.22)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    for v in bm.verts:
        x, y, z = gco(v.co)
        ang = atan2(x, z)
        k = 1.0
        if z > 0 and abs(ang) < 1.3:
            k += 0.07 * max(0, sin(ang * 9)) * (1 if not spiky else 0.4)  # serrated front edge
        if spiky:
            k *= 1 + 0.12 * max(0.0, z)  # a more triangular shell
        x, z = x * cw * k, z * cd * k
        y = max(y, -0.3) * (0.1 if y > 0 else 0.07) + 0.01 * nz(x * 20, z * 20)
        v.co = G(x, y, z)

    def shell_col(co, n):
        c = mul(shell, 1 + 0.08 * nz(co.x * 9, co.z * 9))
        if nz(co.x * 18, co.z * 18, 3) > 0.3:
            c = mix(c, dark, 0.6)
        if abs(co.x) > cw * 0.85 or co.z > cd * 0.85:
            c = mix(c, hexc('#f09a62'), 0.35)
        if n.y < -0.3:
            c = CREAM
        return c

    a.add(bm, gfn(shell_col))
    if spiky:
        rnd = random.Random(4)
        for _ in range(18):
            x, z = rnd.uniform(-0.8, 0.8) * cw, rnd.uniform(-0.7, 0.9) * cd
            if (x / cw) ** 2 + (z / cd) ** 2 > 0.8:
                continue
            y = 0.1 * sqrt(max(0, 1 - (x / cw) ** 2 - (z / cd) ** 2))
            c = cone(0.018, 0.05, 5)
            xf(c, loc=G(x, y - 0.005, z))
            a.add(c, hexc('#e88a5a'))
    for s in (1, -1):
        a.add(gtube([(s * 0.05, 0.03, cd * 0.85), (s * 0.06, 0.07, cd + 0.01)], 0.008, 4), shell)
        eye(a, (s * 0.06, 0.08, cd + 0.015), 0.018)
        # cheliped: arm, palm, fixed finger and the moving one
        k = 1.35 if big_claw and s > 0 else 1.0
        sh = (s * cw * 0.7, 0.0, cd * 0.6)
        el = (s * (cw * 0.95), 0.02, cd * 0.95)
        wr = (s * cw * 0.75, 0.03, cd * 1.45)
        a.add(gtube([sh, el, wr], lambda t, _a: 0.03 * (1 - 0.3 * t) * k, 6), gfn(spots(shell, dark, 20, 0.35, CREAM)))
        palm = (s * cw * 0.62, 0.035, cd * 1.45 + 0.07 * k)
        a.add(gico(0.075 * k, palm, (0.75, 0.6, 1.1), 2, 0.05, s, ry=-s * 0.35), gfn(spots(shell, dark, 22, 0.3, CREAM)))
        tipz = palm[2] + 0.07 * k
        f1 = cone(0.028 * k, 0.11 * k, 6)
        xf(f1, loc=G(palm[0] - s * 0.025 * k, 0.02, tipz), rot=(pi / 2 + 0.1, 0, -s * 0.35))
        a.add(f1, gfn(lambda co, n, z0=tipz, k=k: mix(shell, INK, smooth(z0 + 0.03, z0 + 0.09 * k, co.z))))
        f2 = cone(0.024 * k, 0.1 * k, 6)
        xf(f2, loc=G(palm[0] + s * 0.02 * k, 0.06, tipz - 0.01), rot=(pi / 2 - 0.35, 0, -s * 0.2))
        a.add(f2, gfn(lambda co, n, z0=tipz, k=k: mix(shell, INK, smooth(z0 + 0.03, z0 + 0.09 * k, co.z))))
    L = legL
    pairs = []
    for i in range(4):
        z = cd * (0.35 - i * 0.35)
        pairs.append(((cw * 0.85, 0.0, z), (cw + 0.15 * L, 0.09 * L, z - 0.03 * i), (cw + 0.3 * L, -0.08, z - 0.06 * i - 0.04), 0.022 if not spiky else 0.02))
    legs(a, pairs, shell, INK if not spiky else hexc('#5a1a14'))
    return a.finish(ao_strength=0.5, ao_dist=0.08, normalize=1.0)


def make_lobster():
    a = Asset('lobster')
    red, cream = hexc('#c0442f'), hexc('#f2c48a')
    secs = [(0.34, 0.02, 0.02, 0.02, 2), (0.31, 0.07, 0.07, 0.03, 2), (0.24, 0.09, 0.085, 0.03, 2.4), (0.12, 0.095, 0.09, 0.03, 2.4), (0.04, 0.09, 0.085, 0.025, 2.4)]
    for i in range(6):
        z0 = 0.02 - i * 0.065
        w = 0.085 - i * 0.008
        secs += [(z0, w * 0.93, w * 0.8, 0.02, 2.8), (z0 - 0.04, w, w * 0.85, 0.02, 2.8)]
    secs.append((-0.39, 0.035, 0.03, 0.015, 2.5))
    secs.append((-0.395, 0.002, 0.002, 0.015, 2))

    def col(co, n):
        c = spots(red, cream, 16, 0.42, None, 2)(co, n)
        if co.z < 0.03 and (co.z - 0.02) % 0.065 < 0.012:
            c = mix(c, cream, 0.5)
        if n.y < -0.3:
            c = mix(c, hexc('#e8a070'), 0.6)
        return c

    a.add(body(secs, 14), gfn(col))
    tail_fan(a, (0, 0.015, -0.39), (0, -0.1, -1), red, 0.7, 0.13)
    rnd = random.Random(2)
    for _ in range(12):
        z = rnd.uniform(0.06, 0.3)
        ang = rnd.uniform(-1.2, 1.2)
        c = cone(0.012, 0.035, 4)
        xf(c, loc=G(sin(ang) * 0.085, 0.03 + cos(ang) * 0.08, z), rot=(0, ang, 0))
        a.add(c, cream)
    for s in (1, -1):
        a.add(gtube([(s * 0.04, 0.05, 0.3), (s * 0.1, 0.08, 0.5), (s * 0.18, 0.06, 0.75), (s * 0.3, 0.02, 1.0)], lambda t, _a: 0.028 * (1 - t) + 0.004, 6),
              gfn(lambda co, n: cream if (co.z * 30) % 1 < 0.25 else red))
        a.add(gtube([(s * 0.02, 0.06, 0.33), (s * 0.05, 0.1, 0.45), (s * 0.06, 0.09, 0.52)], 0.007, 3), cream)
        eye(a, (s * 0.04, 0.09, 0.31), 0.02)
    legs(a, [((0.08, -0.03, 0.24 - i * 0.05), (0.15, 0.03, 0.25 - i * 0.055), (0.19, -0.11, 0.25 - i * 0.06), 0.012) for i in range(5)], red, cream)
    return a.finish(ao_strength=0.5, ao_dist=0.08, normalize=1.0)

# ================================================================ jelly


def make_jelly():
    a = Asset('jelly')
    prof = [(0.0, 0.05), (0.15, 0.035), (0.3, 0.005), (0.38, -0.015), (0.415, 0.0), (0.39, 0.08), (0.3, 0.155), (0.16, 0.2), (0.0, 0.215)]
    bm = lathe(prof, 32)
    for v in bm.verts:
        r = sqrt(v.co.x ** 2 + v.co.y ** 2)
        if r > 0.3:
            th = atan2(v.co.y, v.co.x)
            k = 1 + 0.045 * cos(16 * th) * smooth(0.3, 0.41, r)
            v.co.x *= k
            v.co.y *= k
    lilac, gonad = hexc('#dccaf0'), hexc('#b77fcf')

    def col(co, n):
        r = sqrt(co.x ** 2 + co.z ** 2)
        th = atan2(co.z, co.x)
        c = mix(lilac, hexc('#f4ecfb'), smooth(0.3, 0.42, r))
        if co.y > 0.12 and 0.05 < r < 0.16 and abs(sin(2 * th)) > 0.55:
            c = gonad
        if cos(16 * th) > 0.93 and r > 0.12:
            c = mix(c, gonad, 0.4)
        if n.y < -0.2 and r < 0.3:
            c = mix(c, hexc('#c9b3e0'), 0.5)
        return c

    a.add(bm, gfn(col))
    for k in range(4):
        ph = k * pi / 2 + 0.4
        cl = []
        for i in range(10):
            t = i / 9
            cl.append(G(0.04 * cos(ph + t * 1.2) * (1 + t), -0.005 - 0.55 * t, 0.04 * sin(ph + t * 1.2) * (1 + t)))
        up = V((cos(ph + 1.57), sin(ph + 1.57), 0))
        rib = two_sided(strip(cl, lambda t: 0.04 * (1 - 0.6 * t), up=up, fold=0.0, ridge=lambda t, k=k: 0.025 * sin(t * 26 + k)))
        a.add(rib, gfn(lambda co, n: mix(hexc('#e7c6ea'), gonad, 0.3 + 0.3 * nz(co.y * 20, co.x * 20))))
    for k in range(28):
        th = k / 28 * 2 * pi
        pts = [(0.4 * cos(th), -0.01 - 0.07 * j, 0.4 * sin(th)) for j in range(5)]
        pts = [(x * (1 - 0.06 * j), y, z * (1 - 0.06 * j)) for j, (x, y, z) in enumerate(pts)]
        a.add(gtube(pts, 0.005, 3, False), hexc('#efe2f6'))
    return a.finish(ao_strength=0.35, ao_dist=0.1, normalize=1.0)

# ================================================================ cephalopods


def arm_path(start, direction, length, curl, n=7, droop=0.0, wave=0.0, seed=0.0):
    d = V(direction).normalized()
    side = V((d.z, 0, -d.x)).normalized() if abs(d.y) < 0.95 else V((1, 0, 0))
    pts = []
    for i in range(n):
        t = i / (n - 1)
        p = V(start) + d * length * t + side * (curl * length * t ** 3 + wave * sin(t * 6 + seed) * t) + V((0, -droop * t * t, 0))
        pts.append(tuple(p))
    return pts


def sucker_arm(base, belly, ring=CREAM):
    def f(co, n):
        c = mul(base, 1 + 0.08 * nz(co.x * 12, co.y * 12, co.z * 12))
        if n.y < -0.15:
            c = mix(c, belly, 0.7)
            if sin(co.x * 90) * sin(co.z * 90) > 0.35:
                c = ring
        return c
    return f


def make_squid(name, color, eye_r=0.03, arm_r=0.02, arm_len=0.32, tent_len=0.48, hooks=False, fins=True):
    a = Asset(name)
    secs = [(0.0, 0.07, 0.065, 0, 2), (0.08, 0.085, 0.08, 0, 2), (0.2, 0.085, 0.08, 0, 2), (0.32, 0.07, 0.065, 0, 2), (0.42, 0.045, 0.04, 0, 2), (0.5, 0.008, 0.008, 0, 2)]
    belly = mix(color, hexc('#f3e4e0'), 0.6)
    a.add(body(secs, 14), gfn(spots(color, mul(color, 0.6), 30, 0.32, belly, 1)))
    if fins:
        for s in (1, -1):
            a.add(slab([(s * 0.04, 0.5), (s * 0.19, 0.38), (s * 0.05, 0.26)], 0.005, 0.012), gfn(lambda co, n: mix(color, belly, 0.35)))
    a.add(gico(0.075, (0, 0.0, -0.04), (1, 0.85, 0.9), 2, 0.04), gfn(spots(color, mul(color, 0.6), 30, 0.32, belly, 2)))
    for s in (1, -1):
        eye(a, (s * 0.06, 0.012, -0.03), eye_r, INK, hexc('#d8c070') if hooks else None)
    rnd = random.Random(len(name))
    for i in range(8):
        ph = i / 8 * 2 * pi
        st = (0.045 * cos(ph), 0.04 * sin(ph), -0.08)
        dirv = (0.25 * cos(ph), 0.2 * sin(ph), -1)
        pts = arm_path(st, dirv, arm_len * rnd.uniform(0.85, 1.1), rnd.uniform(-0.3, 0.3), 7, 0.0, 0.03, i)
        a.add(gtube(pts, lambda t, _a: arm_r * (1 - 0.85 * t) + 0.002, 6), gfn(sucker_arm(color, belly)))
        if hooks:
            for t in (0.4, 0.6, 0.8):
                p = pts[int(t * 6)]
                c = cone(arm_r * 0.35, arm_r * 0.9, 4)
                xf(c, loc=G(*p), rot=(pi, 0, 0))
                a.add(c, hexc('#e8dcc0'))
    for s in (1, -1):
        pts = arm_path((s * 0.02, -0.02, -0.08), (s * 0.12, -0.05, -1), tent_len, s * 0.1, 9, 0.02, 0.02, s)
        a.add(gtube(pts, lambda t, _a: arm_r * 0.55 * (1 - 0.5 * t), 5), gfn(sucker_arm(color, belly)))
        a.add(gico(arm_r * 1.4, pts[-1], (0.8, 0.5, 2.2), 1), gfn(sucker_arm(color, belly)))
    return a.finish(ao_strength=0.45, ao_dist=0.08, normalize=1.0)


def make_cuttle():
    a = Asset('cuttle')
    base, dark = hexc('#b0a2c8'), hexc('#5f507a')

    def zebra(co, n):
        c = mul(base, 1 + 0.08 * nz(co.x * 10, co.z * 10))
        if n.y > 0.2 and sin(co.x * 55 + nz(co.z * 6, 0, 1) * 3 + co.z * 10) > 0.35:
            c = mix(c, dark, 0.65)
        if n.y < -0.3:
            c = mix(c, hexc('#ece6f0'), 0.6)
        return c

    a.add(gico(1.0, (0, 0.0, 0.14), (0.15, 0.065, 0.28), 3, 0.03), gfn(zebra))
    bm = bmesh.new()
    K = 40
    inner, outer = [], []
    for k in range(K):
        th = k / K * 2 * pi
        cx, cz = sin(th), cos(th)
        inner.append(bm.verts.new(G(0.14 * cx, 0.0, 0.14 + 0.27 * cz)))
        wave = 0.012 * sin(th * 14)
        outer.append(bm.verts.new(G(0.2 * cx, wave - 0.008, 0.14 + 0.33 * cz)))
    for k in range(K):
        j = (k + 1) % K
        f = bm.faces.new((inner[k], inner[j], outer[j], outer[k]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.008)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    a.add(bm, gfn(lambda co, n: mix(base, hexc('#f0eaf8'), 0.55)))
    a.add(gico(0.09, (0, 0.005, -0.12), (1, 0.75, 0.85), 2, 0.03), gfn(zebra))
    for s in (1, -1):
        def eyec(co, n, s=s):
            # a W-shaped pupil on a pale iris
            u, v = co.z + 0.11, co.y - 0.02
            return INK if abs(v - 0.006 * cos(u * 280)) < 0.006 and abs(u) < 0.022 else hexc('#d8cf9a')
        a.add(gico(0.03, (s * 0.075, 0.02, -0.11), sub=2), gfn(eyec))
    rnd = random.Random(9)
    for i in range(8):
        ph = i / 8 * 2 * pi
        pts = arm_path((0.03 * cos(ph), 0.025 * sin(ph), -0.18), (0.25 * cos(ph), 0.2 * sin(ph), -1), 0.14, rnd.uniform(-0.2, 0.2), 5)
        a.add(gtube(pts, lambda t, _a: 0.022 * (1 - 0.8 * t), 5), gfn(sucker_arm(base, hexc('#ece6f0'))))
    return a.finish(ao_strength=0.45, ao_dist=0.08, normalize=1.0)


def octo_body(a, color, mantle=(0.13, 0.12, 0.17), eye_c=INK, ring=None, eye_r=0.026, seed=0.0, squidlike=False):
    belly = mix(color, hexc('#f2d8d6'), 0.55)
    skin = spots(color, mul(color, 0.62), 26, 0.3, belly, seed)
    mz = 0.24 if not squidlike else 0.28
    a.add(gico(1.0, (0, 0.06, mz), mantle, 3, 0.06, seed), gfn(skin))
    a.add(gico(0.1, (0, 0.0, 0.06), (1.05, 0.8, 0.95), 2, 0.05, seed), gfn(skin))
    for s in (1, -1):
        a.add(gico(eye_r * 1.4, (s * 0.075, 0.05, 0.07), (1, 0.8, 1), 1), gfn(skin))  # brow
        eye(a, (s * 0.08, 0.045, 0.085), eye_r, eye_c, ring)
    return belly


def octo_arms(a, color, belly, n=8, length=0.6, r=0.034, spread=1.25, seed=0, tentacles=0):
    rnd = random.Random(seed)
    for i in range(n):
        ang = pi + (i - (n - 1) / 2) / ((n - 1) / 2) * spread
        dirv = (sin(ang), rnd.uniform(-0.12, 0.02), cos(ang))
        st = (0.07 * sin(ang), -0.03, 0.04 + 0.06 * cos(ang))
        curl = rnd.uniform(0.25, 0.5) * (1 if i % 2 else -1)
        pts = arm_path(st, dirv, length * rnd.uniform(0.85, 1.1), curl, 10, rnd.uniform(0.0, 0.05), 0.02, i)
        a.add(gtube(pts, lambda t, _a: r * (1 - 0.88 * t) + 0.002, 7), gfn(sucker_arm(color, belly)))
    for s in range(tentacles):
        sd = 1 if s % 2 else -1
        pts = arm_path((sd * 0.03, -0.03, -0.0), (sd * 0.1, -0.02, -1), length * 1.5, sd * 0.25, 12, 0.03, 0.03, s)
        a.add(gtube(pts, lambda t, _a: r * 0.5 * (1 - 0.6 * t), 6), gfn(sucker_arm(color, belly)))
        a.add(gico(r * 1.3, pts[-1], (0.9, 0.6, 2.4), 1, ry=0), gfn(sucker_arm(color, belly)))


def make_octopus():
    a = Asset('octopus')
    color = hexc('#b0617a')
    belly = octo_body(a, color, seed=1.0)
    octo_arms(a, color, belly, 8, 0.6, 0.034, 1.3, 3)
    return a.finish(ao_strength=0.45, ao_dist=0.1, normalize=1.0)


def make_seakraken():
    a = Asset('seakraken')
    color = hexc('#9a2f45')
    belly = octo_body(a, color, (0.15, 0.13, 0.26), hexc('#ffcf40'), INK, 0.03, 5.0, True)
    octo_arms(a, color, belly, 8, 0.62, 0.042, 1.35, 8, tentacles=2)
    return a.finish(ao_strength=0.45, ao_dist=0.12, normalize=1.0)


def make_kraken_parts():
    color = hexc('#9a2f45')
    a = Asset('kraken_body')
    octo_body(a, color, (0.15, 0.13, 0.26), hexc('#ffcf40'), INK, 0.03, 5.0, True)
    a.finish(ao_strength=0.45, ao_dist=0.12, normalize=1.0)
    belly = mix(color, hexc('#f2d8d6'), 0.55)
    top = mul(color, 0.85)

    def armcol(co, n):
        c = mul(top, 1 + 0.08 * nz(co.x * 3, co.y * 3, co.z * 3))
        if nz(co.x * 2.2, co.y * 5, co.z * 2.2) > 0.28:  # dark mottling over the top
            c = mul(c, 0.7)
        if co.z > 0.25:  # the sucker side faces +z
            c = mix(c, belly, smooth(0.25, 0.7, co.z))
        return c

    def keel(t, ang):
        """A slightly flattened sucker face (+z) and a ridged back, so arms aren't plain pipes."""
        return 1.0 - 0.08 * max(0.0, sin(ang)) ** 3 + 0.05 * max(0.0, -sin(ang)) ** 8

    def sucker(a, x, y, z, r, rx):
        """A cupped sucker: a cream rim round a dark pink hollow, standing off the +z face."""
        cup = lathe([(0, 0.03), (0.45, 0.06), (0.62, 0.14), (0.95, 0.14), (1.0, 0.05), (0.92, 0.0)], 12)
        xf(cup, loc=G(x, y, z), rot=(pi / 2 + rx, 0, 0), scale=(r, r, r))
        a.add(cup, lambda co, n_, r=r: CREAM if sqrt((co.x - x) ** 2 + (co.y + z) ** 2 + (co.z - y) ** 2) > r * 0.6 else hexc('#7a2a3c'))

    # one segment: y 0..1, radius 1 at the base tapering to 0.83, suckers on the +z face
    a = Asset('kraken_arm')
    pts = [G(0, y / 8, 0) for y in range(9)]
    a.add(tube(pts, lambda t, _a: 1.0 - 0.17 * t, 18, True, wobble=lambda t, ang, p: keel(t, ang))[0], gfn(armcol))
    for k, y in enumerate((0.12, 0.37, 0.62, 0.87)):
        r = 1.0 - 0.17 * y
        side = 0.42 if k % 2 else -0.42
        sucker(a, sin(side) * r * 0.9, y, cos(side) * r * 0.9, 0.24 - 0.03 * y, -side * 0.4)
    a.finish(ao_strength=0.4, ao_dist=0.6)
    a = Asset('kraken_tip')
    pts = [G(0, y / 12, -0.3 * (y / 12) ** 2.5) for y in range(13)]
    a.add(tube(pts, lambda t, _a: 1.0 * (1 - t) ** 1.2 + 0.03, 16, True, wobble=lambda t, ang, p: keel(t, ang))[0], gfn(armcol))
    for k in range(8):
        t = 0.08 + k * 0.1
        r = (1 - t) ** 1.2 + 0.03
        side = 0.4 if k % 2 else -0.4
        sucker(a, sin(side) * r * 0.85, t, -0.3 * t ** 2.5 + cos(side) * r * 0.85, 0.22 * r + 0.02, -side * 0.4)
    a.finish(ao_strength=0.4, ao_dist=0.6)

# ================================================================ rays


def ray_disc(width, length, thick, nose=0.05, tip_pull=0.0):
    secs = []
    n = 18
    for i in range(n + 1):
        x = -width + 2 * width * i / n
        u = abs(x) / width
        u = min(u, 0.995)
        lead = length * 0.55 * (1 - u ** 1.7) ** 0.65 + nose * max(0, 1 - u * 6) - tip_pull * u ** 3
        trail = -length * 0.45 * (1 - u ** 2.0) ** 0.6 - tip_pull * u ** 3
        th = thick * (1 - u ** 2) ** 0.8 + 0.003
        secs.append((x, lead, trail, th, th * 0.35))
    return wing(secs, 12)


def make_stingray():
    a = Asset('ray')
    top, belly = hexc('#6c7a80'), hexc('#ece9e2')

    def col(co, n):
        if n.y < -0.1:
            return belly
        c = mul(top, 1 + 0.1 * nz(co.x * 8, co.z * 8))
        c = mix(c, hexc('#a39274'), 0.35 * smooth(0.0, 0.5, nz(co.x * 4, co.z * 4, 2)))
        if nz(co.x * 22, co.z * 22, 5) > 0.42:
            c = mix(c, hexc('#3b4448'), 0.7)
        return c

    a.add(ray_disc(0.3, 0.6, 0.05), gfn(col))
    for s in (1, -1):
        a.add(gico(0.022, (s * 0.05, 0.045, 0.1), (1, 0.7, 1.2), 1), top)
        eye(a, (s * 0.05, 0.06, 0.11), 0.012)
        a.add(gico(0.012, (s * 0.06, 0.045, 0.06), (1, 0.4, 1.4), 1), INK)  # spiracles
        a.add(slab([(s * 0.03, -0.22), (s * 0.12, -0.26), (s * 0.09, -0.32), (s * 0.02, -0.3)], 0.0, 0.015), gfn(col))
    a.add(gtube([(0, 0.01, -0.25), (0, 0.02, -0.45), (0, 0.015, -0.7), (0, 0.0, -0.98)], lambda t, _a: 0.025 * (1 - t) + 0.002, 6), gfn(col))
    barb = cone(0.01, 0.12, 5)
    xf(barb, loc=G(0, 0.035, -0.48), rot=(-(pi / 2 - 0.15), 0, 0))
    a.add(barb, hexc('#d9d0b8'))
    return a.finish(ao_strength=0.45, ao_dist=0.1, normalize=1.0)


def manta_wings(span=0.5, root=0.21):
    secs = []
    n = 22
    for i in range(n + 1):
        x = -span + 2 * span * i / n
        u = min(abs(x) / span, 0.995)
        lead = root - 0.32 * u ** 1.15
        trail = -root + 0.08 * u - 0.06 * sin(pi * u) ** 2
        th = 0.055 * (1 - u) ** 1.6 + 0.004
        secs.append((x, lead, trail, th, th * 0.3 + 0.03 * u ** 2))
    return wing(secs, 10)


def make_manta(name, top, belly, patch, glow=None, ribbons=False):
    a = Asset(name)

    def col(co, n):
        if n.y < -0.1:
            c = belly
            if not glow and nz(co.x * 18, co.z * 18, 3) > 0.45:
                c = hexc('#3a4247')
            if co.z > 0.05 and abs(co.x) < 0.1 and abs(sin(co.z * 120)) > 0.9:
                c = mul(c, 0.6)  # gill slits
            return c
        c = mul(top, 1 + 0.06 * nz(co.x * 6, co.z * 6))
        u, v = abs(co.x), co.z
        if 0.07 < u < 0.3 and 0.0 < v + u * 0.55 < 0.15:
            c = mix(c, patch, 0.85)  # the pale shoulder chevrons
        if glow:
            if nz(co.x * 26, co.z * 26, 7) > 0.38 or abs(sin(u * 30 + v * 12)) > 0.97:
                c = glow
        return c

    a.add(manta_wings(), gfn(col))
    for s in (1, -1):
        horn = [(s * 0.07, 0.02, 0.18), (s * 0.08, 0.02, 0.25), (s * 0.06, 0.04, 0.3), (s * 0.04, 0.03, 0.31)]
        a.add(gtube(horn, lambda t, _a: 0.022 * (1 - 0.6 * t), 5), gfn(col))
        eye(a, (s * 0.075, 0.03, 0.16), 0.012)
        if ribbons:
            cl = [G(s * (0.48 + 0.12 * t), 0.02 - 0.02 * t, -0.08 - 0.42 * t + 0.08 * sin(t * 5)) for t in (0, 0.2, 0.4, 0.6, 0.8, 1)]
            a.add(two_sided(strip(cl, lambda t: 0.018 * (1 - 0.6 * t), fold=0.0)), glow or top)
    a.add(gtube([(0, 0.02, -0.18), (0, 0.025, -0.32), (0, 0.02, -0.42)], lambda t, _a: 0.012 * (1 - t) + 0.002, 5), top)
    return a.finish(ao_strength=0.45, ao_dist=0.1, normalize=1.0)

# ================================================================ whales


def flukes(a, z, span, color, y=0.0, sweep=0.12, chord=0.075, notch=0.6):
    """Horizontal tail flukes lofted across x like a wing: rounded leading edge, swept tips, a
    curved trailing edge with a notch in the middle, thick at the root and thin at the tips."""
    secs = []
    n = 16
    for i in range(n + 1):
        x = -span + 2 * span * i / n
        u = abs(x) / span
        lead = z + 0.02 - sweep * u ** 1.5
        c = chord * (1 - u) ** 0.55 * (0.62 + 0.38 * sin(pi * min(1.0, u * 1.25))) + 0.004
        c *= 1 - (1 - notch) * smooth(0.12, 0.0, u)  # the notch
        secs.append((x, lead, lead - c, 0.011 * (1 - u) + 0.0018, y + 0.012 * u * u))
    a.add(wing(secs, 12), color)


def paddle(a, s, root, tip, chord0, chord1, thick, color, sweep=0.0, k=7):
    """A pectoral flipper from `root` out to `tip` (game axes, x outward on side `s`), lofted with
    an oval cross-section, widest near the root and rounding off at the tip."""
    secs = []
    for i in range(k + 1):
        t = i / k
        x = s * (root[0] + (tip[0] - root[0]) * t)
        yc = root[1] + (tip[1] - root[1]) * t
        zc = root[2] + (tip[2] - root[2]) * t - sweep * t * t
        c = (chord0 + (chord1 - chord0) * t) * (0.35 + 0.65 * sqrt(max(0.0, 1 - t ** 3))) + 0.003
        secs.append((x, zc + c * 0.45, zc - c * 0.55, thick * (1 - 0.7 * t) + 0.0015, yc))
    if s < 0:
        secs.reverse()
    a.add(wing(secs, 10), color)


def interp(prof, z, j):
    """Column `j` of a body profile at `z`."""
    for i in range(len(prof) - 1):
        if prof[i][0] <= z <= prof[i + 1][0]:
            t = (z - prof[i][0]) / (prof[i + 1][0] - prof[i][0])
            return prof[i][j] + (prof[i + 1][j] - prof[i][j]) * t
    return prof[-1][j] if z > prof[-1][0] else prof[0][j]


def harpoon(a, base, d, length):
    """A broken old harpoon stuck in the hide, iron head buried, a frayed rope end trailing."""
    dv = V(d).normalized()
    tip = (base[0] + dv.x * length, base[1] + dv.y * length, base[2] + dv.z * length)
    a.add(gtube([base, tip], lambda t, _a: 0.0045, 6), hexc('#6f4b31'))
    a.add(gtube([(base[0] + dv.x * 0.01, base[1] + dv.y * 0.01, base[2] + dv.z * 0.01),
                 (base[0] + dv.x * 0.03, base[1] + dv.y * 0.03, base[2] + dv.z * 0.03)], 0.007, 6), hexc('#5a4a3e'))
    rope = [tip, (tip[0] + 0.01, tip[1] - 0.02, tip[2] - 0.04), (tip[0] + 0.02, tip[1] - 0.045, tip[2] - 0.075), (tip[0] + 0.015, tip[1] - 0.06, tip[2] - 0.1)]
    a.add(gtube(rope, lambda t, _a: 0.0028, 5), ROPE)


def make_whitewhale():
    """The white whale: a sperm whale with the blunt, boxy head over a narrow underslung jaw, the
    S-shaped blowhole off to the left, a hump and a row of knuckles down the tail stock, wrinkled
    flanks, old scars, whale lice on the head and a couple of broken harpoons from old fights."""
    a = Asset('whitewhale')
    white, scar = hexc('#eef0ea'), hexc('#a7aeac')
    prof = [(-0.47, 0.018, 0.03, 0.0, 2), (-0.42, 0.025, 0.045, 0.005, 2), (-0.32, 0.05, 0.07, 0.01, 2), (-0.18, 0.085, 0.1, 0.015, 2.1),
            (-0.04, 0.115, 0.13, 0.01, 2.3), (0.1, 0.13, 0.145, 0.005, 2.8), (0.24, 0.13, 0.145, 0.014, 3.6), (0.36, 0.125, 0.126, 0.04, 4.2),
            (0.44, 0.115, 0.112, 0.048, 4.2), (0.49, 0.09, 0.092, 0.05, 3.4), (0.505, 0.04, 0.05, 0.05, 2.4), (0.51, 0.005, 0.005, 0.05, 2)]
    secs = refine(prof, 3)
    # wrinkles ripple down the flanks behind the head
    secs = [(z, w * (1 + 0.014 * sin(z * 150) * smooth(0.3, 0.0, z)), h, yc, n) for (z, w, h, yc, n) in secs]

    def col(co, n):
        c = mul(white, 1 - 0.08 * nz(co.x * 6, co.y * 6, co.z * 6))
        c = mix(c, hexc('#c6d0d0'), 0.45 * smooth(0.2, 0.95, n.y) + 0.25 * smooth(-0.1, -0.6, n.y))  # cool grey back
        if abs(n.x) > 0.35 and co.z < 0.3:  # wrinkle creases down the flanks
            w = sin(co.y * 120 + nz(co.z * 8, co.x * 3) * 5 + co.z * 24)
            if w > 0.72:
                c = mul(c, 0.8)
        r = abs(nz(co.x * 3 + 1, co.y * 3, co.z * 9))
        if r < 0.03:
            c = mix(c, scar, 0.85)
        if abs(nz(co.x * 2 + 7, co.y * 9, co.z * 2.5)) < 0.018:  # long rake scars
            c = mix(c, hexc('#c7cccb'), 0.9)
        if n.y < -0.4:
            c = mix(c, hexc('#e2ddcc'), 0.5)
        return c

    a.add(body(secs, 18), gfn(col))
    # the narrow lower jaw, tucked under the head, with the dark line of the mouth along it
    jaw = [(0.02, 0.05, 0.022, -0.126, 2), (0.12, 0.042, 0.019, -0.123, 2), (0.28, 0.033, 0.016, -0.116, 2.2), (0.4, 0.026, 0.014, -0.108, 2.2),
           (0.45, 0.019, 0.011, -0.104, 2), (0.47, 0.004, 0.004, -0.103, 2)]
    a.add(body(refine(jaw, 2), 12), gfn(lambda co, n: mix(hexc('#f6f3ea'), hexc('#d9d3c0'), smooth(0.0, -0.8, n.y))))
    for s in (1, -1):
        mouth = [(s * interp(jaw, z, 1) * 0.92, interp(jaw, z, 3) + interp(jaw, z, 2) * 0.55, z) for z in (0.08, 0.2, 0.32, 0.42, 0.46)]
        a.add(gtube(mouth, 0.0032, 4, False), hexc('#4a4440'))
        # the eye, low and far back, in a wrinkled socket
        ex, ey, ez = s * 0.127, -0.048, 0.25
        a.add(gico(0.019, (ex - s * 0.004, ey, ez), (0.7, 0.75, 1.15), 2), white)
        arc = [(ex + s * 0.003, ey + 0.019 * sin(t), ez + 0.024 * cos(t)) for t in (0.5, 1.2, 1.9, 2.6)]
        a.add(gtube(arc, 0.0016, 4, False), mul(white, 0.78))
        eye(a, (ex + s * 0.009, ey, ez), 0.01)
        paddle(a, s, (0.115, -0.085, 0.17), (0.23, -0.135, 0.1), 0.075, 0.045, 0.012, gfn(col), sweep=0.03)
    # S-shaped blowhole on the front-left of the head
    bh = [(-0.055, 0.137, 0.472), (-0.045, 0.139, 0.462), (-0.05, 0.139, 0.452), (-0.04, 0.138, 0.443)]
    a.add(gtube(bh, 0.005, 5, False), hexc('#5c5650'))
    # the dorsal hump and the knuckles down the tail stock, then a keel underneath
    for z, r in ((-0.11, 0.034), (-0.19, 0.022), (-0.245, 0.018), (-0.29, 0.015), (-0.33, 0.012), (-0.365, 0.009)):
        top = interp(prof, z, 3) + interp(prof, z, 2)
        a.add(gico(r, (0, top - r * 0.35, z), (0.7, 0.55, 1.35), 2), gfn(col))
    a.add(vslab([(-0.24, -0.06), (-0.33, -0.075), (-0.43, -0.03), (-0.43, -0.015), (-0.24, -0.04)], 0, 0.012), gfn(col))
    # whale lice and barnacles crusting the front of the head
    rnd = random.Random(5)
    for _ in range(26):
        th = rnd.uniform(-1.2, 1.2)
        z = rnd.uniform(0.38, 0.5)
        hw, hh, yc = interp(prof, z, 1), interp(prof, z, 2), interp(prof, z, 3)
        x, y = sin(th) * hw * 0.98, yc + cos(th) * hh * 0.98
        a.add(gico(rnd.uniform(0.003, 0.0065), (x, y, z + 0.004), (1, 1, 0.6), 1), hexc('#d8cf9e') if rnd.random() < 0.6 else hexc('#b9b39a'))
    harpoon(a, (0.095, 0.105, -0.02), (0.25, 0.45, -0.85), 0.075)
    harpoon(a, (-0.118, 0.035, 0.07), (-0.45, 0.3, -0.85), 0.06)
    flukes(a, -0.455, 0.175, gfn(col), 0.0, 0.11, 0.08, 0.55)
    return a.finish(ao_strength=0.45, ao_dist=0.1, normalize=1.0)


def make_narwhal():
    """The narwhal: a mottled grey-brown back fading to a pale belly, a low dorsal ridge instead
    of a fin, small upturned flippers, convex flukes, and the long spiralled tusk."""
    a = Asset('narwhal')
    back, belly, dark = hexc('#5d6a72'), hexc('#cfd4d2'), hexc('#2e363c')
    prof = [(-0.47, 0.014, 0.02, 0, 2), (-0.4, 0.025, 0.035, 0, 2), (-0.28, 0.05, 0.06, 0, 2), (-0.12, 0.08, 0.085, 0, 2),
            (0.02, 0.095, 0.1, 0, 2), (0.14, 0.095, 0.1, 0, 2), (0.24, 0.085, 0.09, 0.005, 2), (0.31, 0.07, 0.072, 0.01, 2.1),
            (0.35, 0.05, 0.05, 0.01, 2.1), (0.37, 0.02, 0.02, 0.01, 2), (0.375, 0.003, 0.003, 0.01, 2)]

    def col(co, n):
        t = smooth(-0.6, 0.6, n.y)
        c = mix(belly, back, t)
        spot = nz(co.x * 32, co.y * 32, co.z * 32)
        if spot > 0.22:
            c = mix(c, dark, 0.75 * (0.3 + t))
        elif spot < -0.35:
            c = mix(c, belly, 0.35)
        if co.z > 0.3:  # the head darkens toward the snout
            c = mix(c, dark, 0.35 * smooth(0.3, 0.37, co.z))
        return c

    a.add(body(refine(prof, 3), 18), gfn(col))
    for s in (1, -1):
        paddle(a, s, (0.075, -0.05, 0.2), (0.15, -0.065, 0.14), 0.05, 0.03, 0.009, gfn(col), sweep=0.02)
        eye(a, (s * 0.073, 0.0, 0.29), 0.009)
        a.add(gtube([(s * 0.035, -0.035, 0.335), (s * 0.05, -0.03, 0.315), (s * 0.062, -0.022, 0.29)], 0.0025, 4, False), hexc('#2a2f33'))
    for k in range(9):  # the ridge of little bumps where a dorsal fin would be
        z = -0.02 - k * 0.035
        top = interp(prof, z, 3) + interp(prof, z, 2)
        a.add(gico(0.012 - k * 0.0008, (0, top - 0.003, z), (0.6, 0.5, 1.4), 1), gfn(col))
    a.add(gtube([(0, 0.08, 0.27), (0, 0.082, 0.262)], 0.006, 5, False), dark)  # blowhole
    flukes(a, -0.455, 0.135, gfn(col), 0.0, 0.035, 0.07, 0.7)
    tusk = [(0.015, 0.012, 0.36), (0.02, 0.016, 0.6), (0.02, 0.02, 0.85), (0.018, 0.022, 1.05)]

    def tuskc(co, n):
        ang = atan2(co.y - 0.016, co.x - 0.018)
        return mul(hexc('#efe6cf'), 0.82 if sin(ang + co.z * 120) > 0.3 else 1.0)

    a.add(gtube(tusk, lambda t, _a: 0.016 * (1 - t) + 0.002, 10), gfn(tuskc))
    return a.finish(ao_strength=0.45, ao_dist=0.1, normalize=1.0)

# ================================================================ island turtle


SCUTES = [(0.0, 0.0), (1.5, 0.0), (-1.5, 0.0), (2.9, 0.0), (-2.9, 0.0), (0.75, 1.6), (-0.75, 1.6), (2.2, 1.45), (-2.2, 1.45),
          (0.75, -1.6), (-0.75, -1.6), (2.2, -1.45), (-2.2, -1.45)]


def scute_d(x, z):
    ds = sorted(math.hypot(x - sx, (z - sz) * 1.1) for sx, sz in SCUTES)
    return ds[0], ds[1] - ds[0]


def _h3(i, j, k, s):
    return (sin(i * 127.1 + j * 311.7 + k * 74.7 + s * 19.3) * 43758.5453) % 1.0


def cells(x, y, z, f=1.0):
    """Worley cells: (distance to the nearest point, gap to the second nearest, a random value for
    that cell), for scale plates."""
    px, py, pz = x * f, y * f, z * f
    ix, iy, iz = math.floor(px), math.floor(py), math.floor(pz)
    d1 = d2 = 9.0
    own = 0.0
    for i in (ix - 1, ix, ix + 1):
        for j in (iy - 1, iy, iy + 1):
            for k in (iz - 1, iz, iz + 1):
                d = math.dist((px, py, pz), (i + _h3(i, j, k, 1), j + _h3(i, j, k, 2), k + _h3(i, j, k, 3)))
                if d < d1:
                    d1, d2, own = d, d1, _h3(i, j, k, 4)
                elif d < d2:
                    d2 = d
    return d1, d2 - d1, own


SKIN, SKIN_D, SKIN_L = hexc('#6f8f4a'), hexc('#4f6a36'), hexc('#d8d6a8')


def scaly(freq, belly=True):
    """Sea-turtle skin: dark plates split by pale seams, paler underneath."""
    def f(co, n):
        d1, gap, own = cells(co.x, co.y, co.z, freq)
        # each plate its own shade, darkening toward its edges, pale skin showing between
        c = mix(SKIN_D, SKIN, own)
        c = mix(c, SKIN_L, 0.5 * smooth(0.12, 0.0, gap))
        if belly and n.y < -0.3:
            c = mix(c, hexc('#e3dcb0'), 0.65 * smooth(-0.3, -0.8, n.y))
        return c
    return f


def turtle_head(a, at):
    """The head: a broad skull narrowing to a hooked horn beak, a lower jaw under it, heavy brows,
    big gold-ringed eyes, nostrils, and plates over the crown. Lofted forward along +z, then turned
    to face +x and set at `at` (game axes)."""
    up = [(0.0, 0.62, 0.55, 0.0, 2), (0.35, 0.78, 0.66, 0.06, 2.2), (0.85, 0.84, 0.7, 0.1, 2.3), (1.3, 0.76, 0.6, 0.08, 2.2),
          (1.7, 0.56, 0.46, 0.02, 2.1), (1.98, 0.36, 0.32, -0.08, 2), (2.14, 0.16, 0.16, -0.2, 2), (2.2, 0.03, 0.03, -0.3, 2)]
    lo = [(0.6, 0.62, 0.22, -0.42, 2), (1.2, 0.56, 0.2, -0.42, 2), (1.65, 0.4, 0.16, -0.4, 2), (1.95, 0.2, 0.1, -0.38, 2), (2.05, 0.03, 0.03, -0.36, 2)]
    turn = Matrix.Rotation(pi / 2, 4, 'Z')
    place = Matrix.Translation(G(*at)) @ turn

    def put(bm):
        bmesh.ops.transform(bm, matrix=place, verts=bm.verts)
        return bm

    horn, horn_l = hexc('#4f4a33'), hexc('#8a8256')
    skin = scaly(5.0)

    def headc(co, n):
        fwd = co.x - at[0]
        if fwd > 1.62:  # the horny beak
            return mix(horn, horn_l, 0.35 + 0.3 * nz(co.y * 9, co.z * 9))
        return skin(co, n)

    a.add(put(body(refine(up, 3), 18)), gfn(headc))
    a.add(put(body(refine(lo, 2), 14)), gfn(headc))
    for s in (1, -1):
        # the mouth line, curving down to the hook
        line = [(s * 0.62, -0.25, 0.75), (s * 0.55, -0.27, 1.3), (s * 0.36, -0.3, 1.72), (s * 0.16, -0.33, 1.98), (0.0, -0.36, 2.08)]
        a.add(put(gtube(line, 0.035, 5, False)), hexc('#2b2618'))
        # heavy brow, then the eye under it
        a.add(put(gico(0.26, (s * 0.62, 0.36, 1.05), (0.75, 0.42, 1.25), 2)), gfn(skin))
        a.add(put(gico(0.2, (s * 0.7, 0.18, 1.08), (0.6, 0.85, 1.0), 2)), gfn(skin))  # socket
        eye_bm = gico(0.15, (s * 0.76, 0.2, 1.1), sub=2)
        a.add(put(eye_bm), (lambda co, n: hexc('#c9a227') if abs(n.x) < 0.75 else INK))
        a.add(put(gico(0.045, (s * 0.86, 0.27, 1.17), sub=1)), hexc('#ffffff'))
        a.add(put(gico(0.035, (s * 0.12, 0.08, 2.12), (1, 0.6, 1), 1)), INK)  # nostril


def flipper_bm(side):
    """A paddle flipper reaching out along +z (game) from its root at the origin, swept back, its
    trailing edge rippled into scalloped scales."""
    secs = []
    n = 12
    for i in range(n + 1):
        t = i / n
        zc = 0.15 + 2.5 * t
        xc = -0.9 * t ** 1.4
        chord = 0.55 * (1 - t) ** 0.5 * (0.7 + 0.6 * sin(pi * min(1, t * 1.4))) + 0.05
        th = 0.14 * (1 - t) + 0.02
        secs.append((xc, zc, chord, th))
    rings = []
    k = 14
    for (xc, zc, chord, th) in secs:
        ring = []
        for j in range(k):
            ang = 2 * pi * j / k
            c = chord * (1 + (0.06 * sin(zc * 9) if cos(ang) < -0.3 else 0.0))  # scalloped trailing edge
            ring.append(G(xc + c * cos(ang), th * sin(ang), side * zc))
        rings.append(ring)
    bm, _ = loft(rings)
    return bm


flipper_col = scaly(4.2)


def flipper(a, side, loc=(0, 0, 0), s=1.0):
    """A flipper and the hooked claw on its leading edge."""
    bm = flipper_bm(side)
    xf(bm, loc=G(*loc), scale=(s, s, s))
    a.add(bm, gfn(flipper_col))
    t = 0.32
    zc, xc = 0.15 + 2.5 * t, -0.9 * t ** 1.4
    chord = 0.55 * (1 - t) ** 0.5 * (0.7 + 0.6 * sin(pi * min(1, t * 1.4))) + 0.05
    c = cone(0.07, 0.24, 6)
    xf(c, loc=G(loc[0] + (xc + chord) * s, loc[1], loc[2] + side * zc * s), rot=(0, pi / 2, 0), scale=(s, s, s))
    a.add(c, hexc('#3f3a2a'))


def turtle_shell_into(a):
    shell, ridge = hexc('#5f7a4a'), hexc('#2c3f22')
    # the dome as a dense polar grid over the top only (the plastron closes the underside), fine
    # enough that the seams between the scutes can be painted and grooved
    rings = []
    for i in range(1, 23):
        r = (i / 22) ** 0.8
        ring = []
        for j in range(96):
            th = 2 * pi * j / 96
            x, z = cos(th) * 4.4 * r, sin(th) * 3.6 * r
            y = 1.5 * sqrt(max(0.0, 1 - r * r))
            d1, gap = scute_d(x, z)
            if y > 0.25:
                y -= 0.08 * smooth(0.3, 0.0, gap)
                y += 0.035 * sin(d1 * 9)
                y += 0.12 * smooth(0.8, 0.0, abs(z)) * smooth(4.0, 2.0, abs(x))  # the keel down the spine
            ring.append(G(x, y, z))
        rings.append(ring)
    bm, _ = loft(rings, True, False)

    def col(co, n):
        d1, gap = scute_d(co.x, co.z)
        own = min(range(len(SCUTES)), key=lambda i: math.hypot(co.x - SCUTES[i][0], (co.z - SCUTES[i][1]) * 1.1))
        c = mul(shell, 0.72 + 0.45 * ((own * 0.618) % 1.0))  # each scute its own shade
        c = mix(c, hexc('#a3b067'), 0.4 * smooth(1.0, 0.0, d1))  # paler at the centre
        c = mul(c, 1 + 0.09 * sin(d1 * 9))  # growth rings
        c = mul(c, 1 - 0.25 * smooth(0.45, 0.12, gap))  # darkening into the seams
        if 0.3 < (sin(atan2(co.z, co.x) * 7 + d1 * 4) + 1) / 2 < 0.36:  # radiating streaks
            c = mul(c, 0.9)
        if gap < 0.13:
            c = ridge
        if co.y < 0.55:  # weed and barnacles on the old waterline
            c = mix(c, hexc('#4d6b35'), 0.6 * smooth(0.55, 0.15, co.y))
        if n.y < -0.5:
            c = hexc('#d9c99a')
        return c

    a.add(bm, gfn(col))
    # the marginal scutes: a scalloped rim round the edge of the carapace
    rings = []
    N = 72
    for i in range(N):
        th = 2 * pi * i / N
        sc = abs(sin(th * 12))
        out = 1.035 + 0.04 * sqrt(sc)
        prof = [(0.985, 0.32), (out, 0.08), (out - 0.01, -0.02), (0.97, -0.1)]
        rings.append([G(cos(th) * 4.4 * r, y, sin(th) * 3.6 * r) for (r, y) in prof])
    rim, _ = loft(rings, False, False, closed_path=True)

    def rimc(co, n):
        th = atan2(co.z / 3.6, co.x / 4.4)
        c = mul(shell, 0.95 + 0.1 * nz(th * 4, 2))
        if abs(sin(th * 12)) < 0.12:
            c = ridge
        if n.y < -0.4:
            c = hexc('#d9c99a')
        return mix(c, hexc('#4d6b35'), 0.35)

    a.add(rim, gfn(rimc))
    rnd = random.Random(12)
    for _ in range(46):
        th = rnd.uniform(0, 2 * pi)
        y = rnd.uniform(0.15, 0.7)
        k = sqrt(max(0.0, 1 - (y / 1.5) ** 2))
        x, z = cos(th) * 4.4 * k, sin(th) * 3.6 * k
        r = rnd.uniform(0.06, 0.13)
        b = cone(r, r * 1.2, 6)
        nrm = V((x / 4.4 ** 2, y / 1.5 ** 2, z / 3.6 ** 2)).normalized()
        q = G(*nrm).to_track_quat('Z', 'Y').to_euler()
        xf(b, loc=G(x, y, z), rot=(q.x, q.y, q.z))
        a.add(b, gfn(lambda co, n: mix(hexc('#ddd6c4'), hexc('#a59d88'), 0.5 + nz(co.x * 9, co.z * 9))))
    # coral heads and starfish on the lower slopes, kelp trailing from the rim
    for _ in range(9):
        th = rnd.uniform(0, 2 * pi)
        y = rnd.uniform(0.35, 0.8)
        k = sqrt(max(0.0, 1 - (y / 1.5) ** 2))
        x, z = cos(th) * 4.4 * k, sin(th) * 3.6 * k
        cc = rnd.choice([hexc('#ef6f8f'), hexc('#f2a65a'), hexc('#c36fd9'), hexc('#ffd166')])
        for j in range(5):
            ang = j * 1.26 + rnd.random()
            tip = (x + cos(ang) * 0.18 + cos(th) * 0.15, y + 0.28 + rnd.uniform(0, 0.12), z + sin(ang) * 0.18 + sin(th) * 0.15)
            a.add(gtube([(x, y - 0.03, z), ((x + tip[0]) / 2, (y + tip[1]) / 2 + 0.04, (z + tip[2]) / 2), tip], lambda t, _a: 0.05 * (1 - 0.6 * t), 5), cc)
    for _ in range(4):
        th = rnd.uniform(0, 2 * pi)
        y = rnd.uniform(0.5, 0.9)
        k = sqrt(max(0.0, 1 - (y / 1.5) ** 2))
        x, z = cos(th) * 4.4 * k, sin(th) * 3.6 * k
        nrm = V((x / 4.4 ** 2, y / 1.5 ** 2, z / 3.6 ** 2)).normalized()
        q = G(*nrm).to_track_quat('Z', 'Y').to_euler()
        star = bmesh.new()
        ctr = star.verts.new((0, 0, 0.03))
        ring = []
        for j in range(10):
            ang = 2 * pi * j / 10
            r = 0.24 if j % 2 == 0 else 0.09
            ring.append(star.verts.new((cos(ang) * r, sin(ang) * r, 0.0)))
        for j in range(10):
            star.faces.new((ctr, ring[j], ring[(j + 1) % 10]))
        xf(star, loc=G(x, y + 0.02, z), rot=(q.x, q.y, q.z))
        a.add(star, rnd.choice([hexc('#e2743c'), hexc('#d9534f'), hexc('#f2c14e')]))
    for _ in range(18):
        th = rnd.uniform(0, 2 * pi)
        x, z = cos(th) * 4.5, sin(th) * 3.7
        L = rnd.uniform(0.6, 1.3)
        pts = [(x, 0.05, z)]
        for j in range(1, 5):
            t = j / 4
            pts.append((x + cos(th) * 0.25 * t + 0.08 * sin(j * 2.1), 0.05 - L * t, z + sin(th) * 0.25 * t + 0.08 * cos(j * 1.7)))
        a.add(gtube(pts, lambda t, _a: 0.05 * (1 - 0.7 * t), 4), rnd.choice([hexc('#4d6b35'), hexc('#6b7d2f'), hexc('#3f5f3a')]))
    # the little island: a sandy mound, grass and rocks
    sand = lathe([(0.0, -0.1), (2.3, -0.1), (2.2, 0.05), (1.6, 0.18), (0.8, 0.26), (0.0, 0.28)], 20)
    for v in sand.verts:
        r = sqrt(v.co.x ** 2 + v.co.y ** 2)
        k = 1 + 0.12 * nz(v.co.x * 0.8, v.co.y * 0.8, 3) * min(1, r)
        v.co.x *= k * 1.1
        v.co.y *= k * 0.9
    xf(sand, loc=G(0.0, 1.38, 0.0))
    a.add(sand, gfn(lambda co, n: mix(hexc('#e2c78f'), hexc('#7dbb5b'), smooth(0.0, 0.3, nz(co.x * 0.7, co.z * 0.7, 1)) * smooth(1.45, 1.6, co.y))))
    for _ in range(26):
        x, z = rnd.uniform(-1.6, 1.6), rnd.uniform(-1.2, 1.2)
        if x * x / 2.6 + z * z / 1.4 > 1:
            continue
        for j in range(3):
            g = cone(0.06, rnd.uniform(0.25, 0.45), 4)
            xf(g, loc=G(x + rnd.uniform(-0.1, 0.1), 1.6, z + rnd.uniform(-0.1, 0.1)), rot=(rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), 0))
            a.add(g, rnd.choice(LEAF))
    for (x, z, s) in ((1.4, 0.7, 0.35), (-1.2, -0.6, 0.45), (0.3, -1.0, 0.25)):
        a.add(gico(s, (x, 1.55, z), (1.1, 0.7, 0.9), 2, 0.2, x), gfn(lambda co, n: mul(hexc('#a9b1a7'), 1 + 0.1 * nz(co.x * 4, co.z * 4))))
    # plastron, with its seams
    pl = lathe([(0.0, -0.25), (3.6, -0.15), (4.0, 0.0), (0.0, 0.0)], 22)
    for v in pl.verts:
        v.co.y *= 3.3 / 4.0
    a.add(pl, gfn(lambda co, n: hexc('#b9a978') if min(abs(co.z % 1.3 - 0.65), abs(co.x)) < 0.06 else hexc('#d9c99a')))
    # a wrinkled neck, the head, and the tail
    a.add(gtube([(3.6, 0.12, 0), (4.0, 0.16, 0), (4.4, 0.2, 0), (4.75, 0.2, 0)], lambda t, _a: 0.78 - 0.18 * t, 16,
                wobble=lambda t, _a, p: 1 + 0.05 * sin(t * 26)), gfn(scaly(4.0)))
    turtle_head(a, (4.55, 0.16, 0.0))
    tq = G(-1, -0.2, 0).normalized().to_track_quat('Z', 'Y').to_euler()
    tail = cone(0.35, 0.9, 10)
    xf(tail, loc=G(-4.1, 0.0, 0), rot=(tq.x, tq.y, tq.z))
    a.add(tail, gfn(scaly(5.0)))


def make_turtle():
    a = Asset('turtle_shell')
    turtle_shell_into(a)
    a.finish(ao_strength=0.5, ao_dist=0.6)
    for side, name in ((1, 'turtle_flipper_r'), (-1, 'turtle_flipper_l')):
        a = Asset(name)
        flipper(a, side)
        a.finish(ao_strength=0.4, ao_dist=0.4)
    # the hooked one: the whole animal turned head-first toward +z
    a = Asset('islandturtle', pre=Matrix.Rotation(-pi / 2, 4, 'Z'))
    turtle_shell_into(a)
    for (fx, fz, s) in ((2.6, 2.4, 1.0), (2.6, -2.4, 1.0), (-2.8, 2.2, 0.65), (-2.8, -2.2, 0.65)):
        flipper(a, 1 if fz > 0 else -1, (fx, -0.1, fz), s)
    a.finish(ao_strength=0.5, ao_dist=0.08, normalize=1.0)


# ================================================================ sharks and odd fish


def vslab(pts, x=0.0, thick=0.012):
    """A flat vertical fin from a polygon in the side plane (game z, y), given some thickness."""
    bm = bmesh.new()
    a_ = [bm.verts.new(G(x + thick / 2, y, z)) for (z, y) in pts]
    b_ = [bm.verts.new(G(x - thick / 2, y, z)) for (z, y) in pts]
    bm.faces.new(a_)
    bm.faces.new(list(reversed(b_)))
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a_[j], a_[i], b_[i], b_[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def refine(prof, k=3):
    """Linearly interpolate body sections so a long body bends smoothly."""
    out = []
    for i in range(len(prof) - 1):
        a0, a1 = prof[i], prof[i + 1]
        for j in range(k):
            t = j / k
            out.append(tuple(a0[m] + (a1[m] - a0[m]) * t for m in range(5)))
    out.append(prof[-1])
    return out


def countershade(top, belly, line=0.0, jag=0.0, seed=0.0, scars=None):
    """Dark above, pale below, with a ragged boundary along the flanks."""
    def f(co, n):
        edge = line + jag * nz(co.z * 12 + seed, co.x * 3, 0.5)
        c = mix(belly, mul(top, 1 + 0.06 * nz(co.x * 8, co.y * 8, co.z * 8 + seed)), smooth(edge - 0.1, edge + 0.1, n.y))
        if scars and abs(nz(co.x * 4 + seed, co.y * 4, co.z * 10)) < 0.03:
            c = mix(c, scars, 0.7)
        return c
    return f


def make_shark(name, top, belly, bulk=1.0, hammer=False, teeth=False, jag=0.25, scars=None, lunate=False):
    a = Asset(name)
    prof = [(-0.42, 0.012, 0.02, 0.01, 2), (-0.36, 0.022, 0.032, 0.01, 2), (-0.24, 0.05, 0.062, 0.005, 2),
            (-0.08, 0.08, 0.092, 0.0, 2), (0.08, 0.092, 0.102, 0.0, 2), (0.22, 0.085, 0.092, 0.0, 2),
            (0.34, 0.066, 0.07, -0.005, 2), (0.43, 0.042, 0.045, -0.008, 2), (0.48, 0.02, 0.022, -0.006, 2), (0.5, 0.004, 0.004, -0.004, 2)]
    secs = []
    for (z, w, h, yc, n) in refine(prof, 3):
        k = 0.78 if hammer and z > 0.3 else 1.0
        secs.append((z, w * bulk * k, h * bulk * k, yc * bulk, n))
    skin = countershade(top, belly, -0.05, jag, len(name), scars)
    a.add(body(secs, 16), gfn(skin))
    B = bulk
    a.add(vslab([(0.12, 0.08 * B), (0.02, 0.25 * B), (-0.05, 0.245 * B), (-0.03, 0.09 * B)], 0, 0.014), gfn(skin))
    a.add(vslab([(-0.25, 0.04 * B), (-0.29, 0.085 * B), (-0.31, 0.08 * B), (-0.3, 0.035 * B)], 0, 0.01), gfn(skin))
    a.add(vslab([(-0.24, -0.04 * B), (-0.28, -0.08 * B), (-0.3, -0.075 * B), (-0.29, -0.035 * B)], 0, 0.01), gfn(skin))
    low = -0.17 if lunate else -0.1
    a.add(vslab([(-0.38, 0.0), (-0.5, 0.19 * B), (-0.545, 0.2 * B), (-0.47, 0.02), (-0.5, low * B), (-0.46, low * B - 0.006), (-0.38, -0.012)], 0, 0.014), gfn(skin))
    for s in (1, -1):
        a.add(slab([(s * 0.07 * B, 0.2), (s * 0.31 * B, 0.0), (s * 0.29 * B, -0.04), (s * 0.075 * B, 0.1)], -0.05 * B, 0.014), gfn(skin))
        a.add(slab([(s * 0.03 * B, -0.13), (s * 0.1 * B, -0.2), (s * 0.08 * B, -0.22), (s * 0.03 * B, -0.19)], -0.055 * B, 0.01), gfn(skin))
        # gill slits down each flank
        for g in range(5):
            z = 0.235 + g * 0.022
            a.add(gtube([(s * 0.086 * B, -0.03 * B, z), (s * 0.089 * B, 0.03 * B, z + 0.006)], 0.0035, 4, False), mul(top, 0.45))
    if hammer:
        head = [(-0.18, 0.43), (-0.19, 0.47), (-0.1, 0.49), (0.0, 0.5), (0.1, 0.49), (0.19, 0.47), (0.18, 0.43), (0.08, 0.42), (0.0, 0.4), (-0.08, 0.42)]
        a.add(slab(head, 0.0, 0.034), gfn(skin))
        for s in (1, -1):
            eye(a, (s * 0.19, 0.0, 0.452), 0.012)
    else:
        for s in (1, -1):
            eye(a, (s * 0.058 * B, 0.022 * B, 0.36), 0.011 * B)
    # the mouth: a dark crescent under the snout, teeth hanging from it on the big ones
    mouth = [(0.055 * B * t, -0.058 * B, 0.37 + 0.035 * t * t) for t in (-1, -0.5, 0, 0.5, 1)]
    a.add(gtube(mouth, 0.008 * B, 5, False), hexc('#2a1c1c'))
    if teeth:
        for t in (-0.9, -0.6, -0.3, 0.0, 0.3, 0.6, 0.9):
            c = cone(0.006 * B, 0.022 * B, 4)
            xf(c, loc=G(0.055 * B * t, -0.06 * B, 0.37 + 0.035 * t * t), rot=(pi, 0, 0))
            a.add(c, hexc('#f4efe2'))
    return a.finish(ao_strength=0.45, ao_dist=0.08, normalize=1.0)


def make_puffer():
    a = Asset('puffer')
    yel, brown, white = hexc('#d9c56b'), hexc('#6b5530'), hexc('#f4efe0')
    a.add(gico(1.0, (0, 0, 0.02), (0.26, 0.24, 0.3), 3, 0.03), gfn(spots(yel, brown, 16, 0.3, white, 3)))
    N = 72
    for i in range(N):
        y = 1 - 2 * (i + 0.5) / N
        r = sqrt(1 - y * y)
        th = i * 2.39996
        d = V((cos(th) * r, y, sin(th) * r))
        if d.z > 0.8:
            continue  # keep the face clear
        p = (d.x * 0.26, d.y * 0.24, 0.02 + d.z * 0.3)
        c = cone(0.012, 0.065, 4)
        q = G(*d).to_track_quat('Z', 'Y').to_euler()
        xf(c, loc=G(*p), rot=(q.x, q.y, q.z))
        a.add(c, hexc('#efe3b8') if d.y < 0 else hexc('#c9b25a'))
    fin = hexc('#e0cf86')
    a.add(vslab([(-0.26, 0.0), (-0.37, 0.09), (-0.4, 0.06), (-0.4, -0.06), (-0.37, -0.09)], 0, 0.01), fin)
    a.add(vslab([(-0.17, 0.2), (-0.26, 0.26), (-0.28, 0.21), (-0.22, 0.17)], 0, 0.01), fin)
    a.add(vslab([(-0.17, -0.2), (-0.26, -0.26), (-0.28, -0.21), (-0.22, -0.17)], 0, 0.01), fin)
    for s in (1, -1):
        a.add(slab([(s * 0.24, 0.09), (s * 0.34, 0.05), (s * 0.33, -0.01), (s * 0.24, 0.01)], 0.0, 0.01), fin)
        eye(a, (s * 0.13, 0.08, 0.24), 0.045, INK, hexc('#e0b040'))
    a.add(gico(0.032, (0, -0.02, 0.325), (1, 0.8, 0.7), 1), white)
    return a.finish(ao_strength=0.45, ao_dist=0.08, normalize=1.0)


def banded(red, cream, freq=55.0, belly=None):
    def f(co, n):
        c = cream if sin(co.z * freq + co.y * 14 + nz(co.x * 4, co.y * 4) * 1.5) > 0.15 else red
        if belly and n.y < -0.4:
            c = mix(c, belly, 0.5)
        return c
    return f


def make_lionfish():
    a = Asset('lionfish')
    red, cream = hexc('#c8552e'), hexc('#f3e2c8')
    secs = refine([(-0.32, 0.008, 0.03, 0, 2), (-0.25, 0.025, 0.06, 0, 2), (-0.1, 0.045, 0.1, 0, 2), (0.05, 0.055, 0.11, 0, 2),
                   (0.18, 0.05, 0.095, 0, 2), (0.27, 0.035, 0.065, -0.01, 2), (0.32, 0.012, 0.025, -0.015, 2), (0.33, 0.002, 0.004, -0.015, 2)], 2)
    a.add(body(secs, 14), gfn(banded(red, cream, 55, hexc('#f6ece0'))))
    a.add(vslab([(-0.31, 0.0), (-0.42, 0.075), (-0.47, 0.035), (-0.47, -0.035), (-0.42, -0.075)], 0, 0.008),
          gfn(lambda co, n: red if sin(co.z * 90) * sin(co.y * 90) > 0.35 else hexc('#f0d8c0')))
    # venomous dorsal spines over a low banded membrane
    a.add(vslab([(0.24, 0.06), (0.22, 0.14), (-0.22, 0.12), (-0.25, 0.06)], 0, 0.005), gfn(banded(red, cream, 70)))
    for i in range(13):
        z = 0.22 - i * 0.034
        top = 0.08 + 0.3 * (1 - i / 15)
        a.add(gtube([(0, 0.08, z), (0, top * 0.6, z - 0.04), (0, top, z - 0.09)], lambda t, _a: 0.006 * (1 - 0.7 * t), 4, False),
              gfn(lambda co, n: cream if (co.y * 40) % 1 < 0.5 else red))
    # the big fan pectorals: banded rays with a membrane between, free tips beyond it
    for s in (1, -1):
        base = (s * 0.04, -0.02, 0.12)
        tips, mem = [], []
        for k in range(9):
            ang = 0.25 + 1.35 * k / 8
            L = 0.36 + 0.06 * sin(pi * k / 8)
            d = V((s * sin(ang), -0.06, -cos(ang)))
            tips.append((base[0] + d.x * L * 1.2, base[1] + d.y * L, base[2] + d.z * L * 1.2))
            mem.append((base[0] + d.x * L * 0.85, base[2] + d.z * L * 0.85))
            a.add(gtube([base, tips[-1]], lambda t, _a: 0.005 * (1 - 0.7 * t), 4, False), gfn(lambda co, n: cream if ((abs(co.x) + abs(co.z)) * 30) % 1 < 0.5 else red))
        a.add(slab([(base[0], base[2])] + (mem if s < 0 else list(mem)), -0.035, 0.005), gfn(banded(mul(red, 1.1), hexc('#f6e6d6'), 40)))
        eye(a, (s * 0.035, 0.03, 0.245), 0.016, INK, red)
        a.add(gtube([(s * 0.03, 0.05, 0.25), (s * 0.04, 0.1, 0.27), (s * 0.05, 0.12, 0.25)], 0.004, 3, False), cream)
    return a.finish(ao_strength=0.4, ao_dist=0.06, normalize=1.0)


def make_angler():
    a = Asset('angler')
    skin_c, belly, gape = hexc('#52456b'), hexc('#7a6a8f'), hexc('#2a1520')
    secs = refine([(-0.36, 0.01, 0.02, 0, 2), (-0.3, 0.03, 0.05, 0, 2), (-0.15, 0.09, 0.1, 0, 2.2), (0.0, 0.15, 0.15, 0, 2.4),
                   (0.15, 0.19, 0.17, 0, 2.6), (0.3, 0.2, 0.16, -0.01, 2.8), (0.38, 0.18, 0.12, -0.02, 3), (0.41, 0.12, 0.07, -0.03, 3),
                   (0.42, 0.02, 0.02, -0.03, 2)], 2)

    def skin(co, n):
        c = spots(skin_c, mul(skin_c, 0.6), 24, 0.3, belly, 4)(co, n)
        if nz(co.x * 40, co.y * 40, co.z * 40) > 0.5:
            c = mix(c, hexc('#8a7a9a'), 0.6)  # warty pale flecks
        if co.z > 0.36 and n.z > 0.4 and co.y < 0.0:
            c = gape
        return c

    a.add(body(secs, 16), gfn(skin))
    # teeth: fangs hanging from the upper jaw, longer ones jutting up from the lower
    for i in range(9):
        x = -0.16 + 0.04 * i
        z = 0.405 - 2.0 * x * x
        c = cone(0.012, 0.05, 4)
        xf(c, loc=G(x, 0.0, z), rot=(pi, 0, 0))
        a.add(c, hexc('#f0ead8'))
        c = cone(0.014, 0.075, 4)
        xf(c, loc=G(x * 1.05, -0.07, z + 0.03), rot=(-0.4, 0, 0))
        a.add(c, hexc('#f0ead8'))
    a.add(gtube([(x * 0.18, -0.075, 0.42 - 2.0 * (x * 0.18) ** 2 + 0.03) for x in (-1, -0.5, 0, 0.5, 1)], 0.02, 6, False), gfn(skin))
    # the lure: a rod off the forehead with a glowing bulb
    rod = [(0, 0.15, 0.27), (0, 0.3, 0.35), (0, 0.33, 0.47), (0, 0.27, 0.56)]
    a.add(gtube(rod, lambda t, _a: 0.008 * (1 - 0.5 * t), 4, False), mul(skin_c, 1.2))
    a.add(gico(0.035, (0, 0.255, 0.57), (1, 1, 1.1), 2), hexc('#c8fbff'))
    for s in (1, -1):
        eye(a, (s * 0.12, 0.1, 0.3), 0.014)
        a.add(slab([(s * 0.16, 0.05), (s * 0.27, -0.02), (s * 0.25, -0.07), (s * 0.15, -0.02)], -0.03, 0.01), gfn(skin))
    a.add(vslab([(-0.34, 0.0), (-0.45, 0.07), (-0.48, 0.04), (-0.48, -0.04), (-0.45, -0.07)], 0, 0.01), mul(skin_c, 0.85))
    a.add(vslab([(-0.12, 0.09), (-0.2, 0.13), (-0.26, 0.1), (-0.22, 0.06)], 0, 0.008), mul(skin_c, 0.85))
    return a.finish(ao_strength=0.45, ao_dist=0.08, normalize=1.0)


def make_sunfish():
    # basking on its side at the surface, the way molas do, so it reads from above
    a = Asset('sunfish', pre=Matrix.Rotation(math.radians(80), 4, 'Y'))
    grey, pale = hexc('#9aa7ad'), hexc('#d3dadc')

    def skin(co, n):
        c = mix(grey, pale, smooth(-0.1, 0.4, nz(co.z * 6, co.y * 6, 1)))
        c = mix(c, hexc('#e8ecea'), smooth(-0.1, -0.28, co.y))
        return mul(c, 1 + 0.05 * nz(co.x * 20, co.y * 20, co.z * 20))

    secs = refine([(-0.22, 0.03, 0.18, 0, 2), (-0.2, 0.05, 0.24, 0, 2), (-0.1, 0.07, 0.3, 0, 2), (0.05, 0.075, 0.3, 0, 2),
                   (0.18, 0.065, 0.24, 0.01, 2), (0.27, 0.045, 0.15, 0.01, 2), (0.31, 0.025, 0.07, 0.01, 2), (0.32, 0.004, 0.01, 0.01, 2)], 2)
    a.add(body(secs, 16), gfn(skin))
    fringe = [(-0.2, 0.2)]
    for k in range(11):
        y = 0.2 - 0.4 * k / 10
        fringe.append((-0.27 - 0.03 * sqrt(max(0, 1 - (y / 0.2) ** 2)) - 0.018 * (k % 2), y))
    fringe.append((-0.2, -0.2))
    fin = mul(grey, 0.8)
    a.add(vslab(fringe, 0, 0.04), fin)
    a.add(vslab([(-0.04, 0.27), (-0.17, 0.64), (-0.24, 0.62), (-0.18, 0.22)], 0, 0.03), fin)
    a.add(vslab([(-0.04, -0.27), (-0.17, -0.64), (-0.24, -0.62), (-0.18, -0.22)], 0, 0.03), fin)
    for s in (1, -1):
        eye(a, (s * 0.068, 0.06, 0.2), 0.026, INK, hexc('#c9d2d4'))
        a.add(slab([(s * 0.06, 0.13), (s * 0.12, 0.1), (s * 0.12, 0.06), (s * 0.06, 0.08)], 0.0, 0.01), fin)
    a.add(gtube([(0, 0.0, 0.3), (0, 0.0, 0.335)], 0.022, 6), pale)
    return a.finish(ao_strength=0.4, ao_dist=0.08, normalize=1.0)


def make_oarfish():
    # tilted toward its flank so the silver side and the red crest both show from above
    a = Asset('oarfish', pre=Matrix.Rotation(math.radians(55), 4, 'Y'))
    silver, red = hexc('#c9d2dc'), hexc('#d8463a')
    prof = [(-0.5, 0.002, 0.004, 0, 2), (-0.4, 0.006, 0.016, 0, 2), (-0.2, 0.01, 0.03, 0, 2), (0.0, 0.012, 0.036, 0, 2), (0.2, 0.013, 0.04, 0, 2),
            (0.38, 0.013, 0.04, 0, 2), (0.45, 0.012, 0.033, 0, 2), (0.49, 0.008, 0.02, -0.003, 2), (0.5, 0.002, 0.004, -0.004, 2)]
    secs = refine(prof, 5)

    def skin(co, n):
        c = mix(hexc('#e4e9ee'), mix(silver, hexc('#9fb0c4'), 0.4), smooth(-0.3, 0.6, n.y))
        if nz(co.z * 60, co.y * 60, 2) > 0.38 or abs(sin(co.z * 70 + co.y * 90)) > 0.97:
            c = mix(c, hexc('#5f6a78'), 0.7)
        return c

    a.add(body(secs, 10), gfn(skin))

    def h(z):
        for i in range(len(prof) - 1):
            if prof[i][0] <= z <= prof[i + 1][0]:
                t = (z - prof[i][0]) / (prof[i + 1][0] - prof[i][0])
                return prof[i][2] + (prof[i + 1][2] - prof[i][2]) * t
        return 0.0

    # the crest as a strip of quads (one long concave polygon triangulates badly)
    bm = bmesh.new()
    prev = None
    for k in range(41):
        z = 0.46 - 0.94 * k / 40
        pair = (bm.verts.new(G(0, h(z) + 0.022 + 0.006 * sin(k * 2.2), z)), bm.verts.new(G(0, h(z) - 0.004, z)))
        if prev:
            bm.faces.new((prev[0], pair[0], pair[1], prev[1]))
        prev = pair
    a.add(two_sided(bm), red)
    for k in range(6):
        ang = 0.5 + k * 0.14
        L = 0.09 + 0.02 * k
        a.add(gtube([(0, 0.035, 0.46), (0, 0.035 + sin(ang) * L * 0.6, 0.46 - cos(ang) * L * 0.4), (0, 0.035 + sin(ang) * L, 0.46 - cos(ang) * L)], 0.003, 3, False), red)
    for s in (1, -1):
        pts = [(s * 0.01, -0.03, 0.42), (s * 0.03, -0.09, 0.36), (s * 0.04, -0.13, 0.25), (s * 0.05, -0.15, 0.16)]
        a.add(gtube(pts, 0.0025, 3, False), red)
        a.add(gico(0.012, pts[-1], (0.5, 1, 1.6), 1), red)
        eye(a, (s * 0.012, 0.008, 0.475), 0.007)
    return a.finish(ao_strength=0.35, ao_dist=0.04, normalize=1.0)


make_shrimp()
make_crab('crab', hexc('#cf6a4a'), hexc('#9a3f2a'))
make_crab('kingcrab', hexc('#a33c2c'), hexc('#6e2018'), legL=1.7, spiky=True, big_claw=True)
make_lobster()
make_jelly()
make_squid('squid', hexc('#e0a7ae'))
make_cuttle()
make_octopus()
make_squid('kraken', hexc('#7d3f6a'), eye_r=0.045, arm_r=0.026, arm_len=0.38, tent_len=0.62, hooks=True)
make_stingray()
make_manta('manta', hexc('#2f3940'), hexc('#eeeeea'), hexc('#c9cfcf'))
make_manta('sirenray', hexc('#1f7f92'), hexc('#bfeef2'), hexc('#5fd0dc'), glow=hexc('#9ff6ff'), ribbons=True)
make_whitewhale()
make_narwhal()
make_seakraken()
make_turtle()
make_kraken_parts()
make_shark('hammerhead', hexc('#7d8c93'), hexc('#eef0ee'), 0.95, hammer=True, jag=0.1)
make_shark('whiteshark', hexc('#6f7c84'), hexc('#f2f2ee'), 1.12, teeth=True, jag=0.35, lunate=True)
make_shark('megalodon', hexc('#4f5b62'), hexc('#d9dcd8'), 1.3, teeth=True, jag=0.3, scars=hexc('#a3acb0'), lunate=True)
make_puffer()
make_lionfish()
make_angler()
make_sunfish()
make_oarfish()

export_pack('creatures.glb', cols=8, spacing=1.6, cam=(0, -9.5, 8.5), lens=36, sea=False)
