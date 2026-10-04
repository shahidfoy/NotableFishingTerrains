# Shared helpers for the Blender asset scripts in this folder (debris_pack.py, flora_pack.py,
# creature_pack.py). Each script does `from lib import *`, builds its assets with `Asset`, then
# calls `export_pack`. Assets are modelled from code, painted with per-corner vertex colors, and
# get Cycles ambient occlusion baked into those colors. The game draws them with its own
# vertex-colored materials; faces on the "glow" material are drawn unlit.
# Blender is Z-up; the glTF exporter turns that into three.js Y-up (Blender -Y becomes +Z).

import bpy, bmesh, math, random, sys, os
from math import pi, sin, cos, atan2, sqrt
from mathutils import Vector, Matrix, noise

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(ROOT, 'client', 'public', 'models')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None

V = Vector


def G(x, y, z):
    """A point given in game axes (x, y up, z forward) as a Blender vector."""
    return V((x, -z, y))


def gco(co):
    """Blender coordinates back to game axes (x, y up, z forward)."""
    return co.x, co.z, -co.y

# ---------------------------------------------------------------- scene + materials

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene
coll = scene.collection


def make_mat(name, emit=False):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    vc = nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Col'
    nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.85
    if emit:
        nt.links.new(vc.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = 1.0
    return m


MATS = {'solid': make_mat('solid'), 'glow': make_mat('glow', True)}

# ---------------------------------------------------------------- color helpers (sRGB tuples)


def hexc(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def mul(a, f):
    return tuple(min(1.0, x * f) for x in a)


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def lin(c):
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def nz(x, y=0.0, z=0.0):
    return noise.noise(V((x, y, z)))


def jitter(c, amt=0.08):
    return mul(c, 1 + (random.random() - 0.5) * 2 * amt)


def wet(c, co, depth=0.03, algae=None):
    """Darken (and optionally green) everything below the waterline."""
    if co.z > depth:
        return c
    t = smooth(depth, depth - 0.06, co.z)
    c = mul(c, 1 - 0.28 * t)
    return mix(c, algae, 0.45 * t) if algae else c

# ---------------------------------------------------------------- mesh builders


def loft(rings, cap0=True, cap1=True, closed_path=False):
    """Quads between consecutive rings (lists of Vectors, same length)."""
    bm = bmesh.new()
    vr = [[bm.verts.new(p) for p in r] for r in rings]
    n, m = len(vr), len(vr[0])
    for i in range(n if closed_path else n - 1):
        a, b = vr[i], vr[(i + 1) % n]
        for j in range(m):
            bm.faces.new((a[j], a[(j + 1) % m], b[(j + 1) % m], b[j]))
    caps = []
    if not closed_path:
        if cap0:
            caps.append(bm.faces.new(list(reversed(vr[0]))))
        if cap1:
            caps.append(bm.faces.new(vr[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm, caps


def grain_caps(bm, caps, rings=2):
    """Inset end caps a few times and fan the middle, so end-grain rings have vertices to paint."""
    for f in caps:
        cur = [f]
        for _ in range(rings):
            r = bmesh.ops.inset_region(bm, faces=cur, thickness=0.035, depth=0)
        bmesh.ops.poke(bm, faces=cur)


def frames(pts, closed=False):
    """Parallel-transport frames (T, N, B) along a polyline."""
    n = len(pts)
    T = []
    for i in range(n):
        a = pts[(i - 1) % n] if closed else pts[max(i - 1, 0)]
        b = pts[(i + 1) % n] if closed else pts[min(i + 1, n - 1)]
        T.append((b - a).normalized())
    up = V((0, 0, 1)) if abs(T[0].z) < 0.9 else V((1, 0, 0))
    N = T[0].cross(up).normalized()
    out = []
    for i in range(n):
        N = (N - T[i] * N.dot(T[i])).normalized()
        out.append((T[i], N, T[i].cross(N)))
    return out


def tube(pts, radius, segs=8, caps=True, closed=False, wobble=None):
    """A tube along `pts`. `radius(t, a)` or a float; `wobble(t, a, p)` scales it."""
    fr = frames(pts, closed)
    n = len(pts)
    rings = []
    for i, (p, (T, N, B)) in enumerate(zip(pts, fr)):
        t = i / (n - 1)
        ring = []
        for j in range(segs):
            a = 2 * pi * j / segs
            r = radius(t, a) if callable(radius) else radius
            if wobble:
                r *= wobble(t, a, p)
            ring.append(p + (N * cos(a) + B * sin(a)) * r)
        rings.append(ring)
    return loft(rings, caps, caps, closed)


def superellipse(hw, hh, segs=12, n=6.0):
    pts = []
    for j in range(segs):
        a = 2 * pi * (j + 0.5) / segs
        c, s = cos(a), sin(a)
        pts.append((math.copysign(abs(c) ** (2 / n), c) * hw, math.copysign(abs(s) ** (2 / n), s) * hh))
    return pts


def board(length, width, thick, cuts=6, warp=0.0, jag0=0.0, jag1=0.0, segs=12):
    """A plank along x with softened edges; `jag` breaks an end into splinters."""
    prof = superellipse(width / 2, thick / 2, segs, 7)
    rings = []
    for i in range(cuts + 2):
        t = i / (cuts + 1)
        x = -length / 2 + length * t
        ring = []
        for (u, v) in prof:
            xx = x
            if i == 0 and jag0:
                xx += abs(nz(u * 25, 3.1)) * jag0 + random.random() * jag0 * 0.4
            if i == cuts + 1 and jag1:
                xx -= abs(nz(u * 25, 7.7)) * jag1 + random.random() * jag1 * 0.4
            ring.append(V((xx, u, v + warp * sin(pi * t))))
        rings.append(ring)
    return loft(rings)[0]


def rbox(w, d, h, bevel=0.02):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=V((w, d, h)), verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', profile=0.5)
    return bm


def lathe(profile, segs=16):
    """Revolve [(r, z), ...] (bottom to top) around z."""
    rings = []
    for (r, z) in profile:
        rings.append([V((max(r, 1e-4) * cos(2 * pi * j / segs), max(r, 1e-4) * sin(2 * pi * j / segs), z)) for j in range(segs)])
    bm, _ = loft(rings)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-4)
    return bm


def ico(r, sub=1, scale=(1, 1, 1), bump=0.0, seed=0.0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts:
        k = 1 + bump * nz(v.co.x * 6 + seed, v.co.y * 6, v.co.z * 6)
        v.co = V((v.co.x * scale[0] * k, v.co.y * scale[1] * k, v.co.z * scale[2] * k))
    return bm


def cone(r, h, segs=6):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=0.0, depth=h)
    bmesh.ops.translate(bm, vec=V((0, 0, h / 2)), verts=bm.verts)
    return bm


def strip(center, width, up=V((0, 0, 1)), fold=0.35, ridge=None):
    """A leaf blade along a centerline: center, left and right edge rows, faces facing +z."""
    bm = bmesh.new()
    n = len(center)
    c, l, r = [], [], []
    for i, p in enumerate(center):
        t = i / (n - 1)
        a = center[min(i + 1, n - 1)] - center[max(i - 1, 0)]
        side = a.cross(up).normalized()
        w = width(t) if callable(width) else width
        dz = ridge(t) if ridge else 0.0
        c.append(bm.verts.new(p))
        l.append(bm.verts.new(p + side * w + V((0, 0, -w * fold + dz))))
        r.append(bm.verts.new(p - side * w + V((0, 0, -w * fold - dz))))
    for i in range(n - 1):
        for f in ((c[i], c[i + 1], l[i + 1], l[i]), (c[i], r[i], r[i + 1], c[i + 1])):
            face = bm.faces.new(f)
            face.normal_update()
            if face.normal.z < 0:
                face.normal_flip()
    return bm


def xf(bm, loc=(0, 0, 0), rot=(0, 0, 0), scale=None, pivot=None):
    m = Matrix.Translation(V(loc)) @ (Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X'))
    if scale:
        m = m @ Matrix.Diagonal(V((*scale, 1)))
    if pivot:
        m = Matrix.Translation(V(pivot)) @ m @ Matrix.Translation(-V(pivot))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm

# ---------------------------------------------------------------- objects


class Asset:
    def __init__(self, name, pre=None):
        """`pre` is a Matrix applied to the joined mesh after painting (re-pose a shared build)."""
        self.name = name
        self.parts = []
        self.pre = pre

    def add(self, bm, color, mat='solid', smooth_shade=True):
        """`color` is an sRGB tuple or fn(co, normal) -> sRGB tuple, evaluated per face corner."""
        me = bpy.data.meshes.new(f'{self.name}_{len(self.parts)}')
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(me.name, me)
        coll.objects.link(ob)
        attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        for poly in me.polygons:
            poly.use_smooth = smooth_shade
            for li in poly.loop_indices:
                co = me.vertices[me.loops[li].vertex_index].co
                c = color(co, poly.normal) if callable(color) else color
                attr.data[li].color = (*lin(c), 1.0)
        me.materials.append(MATS[mat])
        self.parts.append(ob)
        return ob

    def finish(self, ao_strength=0.6, ao_dist=0.35, split=38, normalize=None):
        """Join the parts, harden edges sharper than `split` degrees, bake AO. `normalize` scales
        the asset so its largest horizontal extent equals that length, centred on the origin."""
        ob = self.parts[0]
        with bpy.context.temp_override(active_object=ob, object=ob, selected_objects=self.parts, selected_editable_objects=self.parts):
            bpy.ops.object.join()
        ob.name = ob.data.name = self.name
        mod = ob.modifiers.new('split', 'EDGE_SPLIT')
        mod.split_angle = math.radians(split)
        with bpy.context.temp_override(active_object=ob, object=ob):
            bpy.ops.object.modifier_apply(modifier=mod.name)
        if self.pre:
            ob.data.transform(self.pre)
        if normalize:
            vs = [v.co for v in ob.data.vertices]
            lo = V((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
            hi = V((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
            c = (lo + hi) / 2
            c.z = 0  # keep authored heights (waterlines, a jelly's bell rim)
            k = normalize / max(hi.x - lo.x, hi.y - lo.y)
            ob.data.transform(Matrix.Diagonal(V((k, k, k, 1))) @ Matrix.Translation(-c))
        bake_ao(ob, ao_strength, ao_dist)
        ob.hide_render = True  # keep it out of the next asset's AO bake
        ASSETS.append(ob)
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        print(f'[asset] {self.name}: {tris} tris')
        return ob


ASSETS = []


def bake_ao(ob, strength, dist):
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 96
    scene.render.bake.target = 'VERTEX_COLORS'
    if scene.world is None:
        scene.world = bpy.data.worlds.new('World')
    scene.world.light_settings.distance = dist
    me = ob.data
    col = me.color_attributes['Col']
    ao = me.color_attributes.new('AO', 'FLOAT_COLOR', 'CORNER')
    me.color_attributes.active_color = ao
    with bpy.context.temp_override(active_object=ob, object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.bake(type='AO')
    glow_idx = {i for i, m in enumerate(me.materials) if m.name.startswith('glow')}
    for poly in me.polygons:
        if poly.material_index in glow_idx:
            continue
        for li in poly.loop_indices:
            a = ao.data[li].color[0]
            k = (1 - strength) + strength * a
            c = col.data[li].color
            col.data[li].color = (c[0] * k, c[1] * k, c[2] * k, 1.0)
    me.color_attributes.remove(me.color_attributes['AO'])
    me.color_attributes.active_color = me.color_attributes['Col']
    me.color_attributes.render_color_index = me.color_attributes.active_color_index

# ---------------------------------------------------------------- palette

WOOD = hexc('#a0714a')
WOOD_L = hexc('#c89f70')
WOOD_D = hexc('#6f4b31')
DRIFT = hexc('#c2b296')
METAL_D = hexc('#5a6467')
RUST = hexc('#a35a32')
RUST_D = hexc('#6e3a22')
ALGAE = hexc('#4d6b35')
ROPE = hexc('#c9b48a')
GOLD = hexc('#d9a93a')
LEAF = [hexc(h) for h in ('#5e9f4c', '#6fb34f', '#4f8f3f', '#7dbb5b')]


def wood_fn(base, axis=0, seed=0.0, freq=55.0, paint=None, paint_cut=0.15):
    """Long grain along `axis`: rings across the board, knots, and optional peeling paint."""
    def f(co, n):
        along = co[axis]
        across = co[(axis + 1) % 3] + co[(axis + 2) % 3] * 0.6
        g = sin(across * freq + nz(along * 1.6 + seed, across * 4) * 5.0)
        c = mul(base, 1 + 0.07 * g + 0.06 * nz(along * 3 + seed, across * 9, 1.3))
        if g > 0.82:
            c = mul(c, 0.84)
        if paint and nz(co.x * 5 + seed, co.y * 5, co.z * 5) > -paint_cut:
            c = mix(paint, c, 0.15 + 0.2 * abs(nz(co.x * 20, co.y * 20)))
        return wet(c, co)
    return f


def export_pack(filename, cols=4, spacing=2.0, cam=(0.2, -7.2, 6.4), lens=40, sea=True):
    path = os.path.join(MODELS, filename)
    for o in bpy.data.objects:
        o.select_set(o in ASSETS)
    os.makedirs(MODELS, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True,
        export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_texcoords=False,
        export_normals=True, export_materials='EXPORT', export_yup=True)
    print(f'[asset] wrote {path} ({os.path.getsize(path) // 1024} KB)')
    if PREVIEW:
        preview(PREVIEW, cols, spacing, cam, lens, sea)


def preview(out, cols, spacing, cam, lens, sea):
    """A contact sheet of every asset, laid out in rows, for checking the look."""
    rows = (len(ASSETS) + cols - 1) // cols
    for i, ob in enumerate(ASSETS):
        ob.hide_render = False
        ob.location = ((i % cols) * spacing - (cols - 1) * spacing / 2, -(i // cols) * spacing + (rows - 1) * spacing / 2, 0)
        ob.rotation_euler = (0, 0, 0.5)
        ext = max(ob.dimensions)
        if ext > spacing * 0.8:  # parts authored in metres (a turtle shell) shrink to fit the sheet
            ob.scale = (spacing * 0.75 / ext,) * 3
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, 0.0 if sea else -50))
    water = bpy.context.active_object
    wm = bpy.data.materials.new('water')
    b = next(n for n in wm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (0.05, 0.42, 0.48, 1)
    b.inputs['Alpha'].default_value = 0.55
    b.inputs['Roughness'].default_value = 0.15
    water.data.materials.append(wm)
    bpy.ops.object.light_add(type='SUN', rotation=(math.radians(40), math.radians(15), math.radians(30)))
    bpy.context.active_object.data.energy = 3.5
    bg = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs['Color'].default_value = (0.6, 0.75, 0.8, 1)
    bg.inputs['Strength'].default_value = 0.9
    bpy.ops.object.camera_add(location=cam, rotation=(math.atan2(-cam[1], cam[2] - 1.5), 0, 0))
    c = bpy.context.active_object
    c.data.lens = lens
    scene.camera = c
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.cycles.samples = 48
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    print(f'[asset] preview {out}')
