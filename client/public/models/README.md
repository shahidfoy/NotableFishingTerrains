# Custom player avatar (optional)

Drop **one** of these files in this folder and reload. It replaces the built-in character.
The woven hat is attached to the model's head automatically.

## Option A: anime avatar (`player.vrm`)
Anime shading plus spring-bone hair physics. Walking and fishing poses are driven by code.
1. Install **VRoid Studio** (free): https://vroid.com/en/studio
2. Build the character (wild dark hair, red short-sleeve top, baggy shorts, sandals…).
3. Export as VRM (0.x or 1.0). For phones, keep it to ~30k triangles and 1024–2048 px textures.
4. Save it as `player.vrm`.

## Option B: realistic rigged model (`player.glb`)
Use this for a more detailed, MMO-style look (like FFXIV) with real animations.
1. Pick or upload a character on **Mixamo** (free with an Adobe account): https://www.mixamo.com
2. Download the animations you want as FBX: an idle, a walk, and a fishing/casting pose.
3. In **Blender** (free), import them, merge the clips onto one armature, name the actions
   so they contain `idle`, `walk` (or `run`), and `fish` (or `cast`/`reel`), then export
   **glTF Binary (.glb)** with animations.
4. Compress it for mobile (optional but recommended):
   `npx @gltf-transform/cli optimize player.glb player.glb --texture-compress webp`
5. Save it as `player.glb`.

Budget for Telegram on phones: under 40k triangles, 1 or 2 materials, textures at most 2048 px.

# Blender model packs

These packs are modelled from code in Blender by the scripts in `tools/blender/`, with ambient
occlusion baked into the vertex colors. The game loads each one lazily and falls back to its
procedural models until it arrives, or for good if the file is missing.

| Pack | Script | What's in it |
|---|---|---|
| `debris.glb` | `debris_pack.py` | Drifting debris: planks, driftwood, palm fronds, kelp raft, steel drum, buoy, crate, treasure chest. Node names match the `DEBRIS` ids in `content.ts`. |
| `flora.glb` | `flora_pack.py` | Island palms (`palm_0`–`palm_3`) and rocks (`rock_0`–`rock_5`), merged into each island's mesh by `world/flora.ts`. |
| `creatures.glb` | `creature_pack.py` | One model per species id that needs its own shape: crustaceans, the jelly, cephalopods, rays, whales, sharks, the odd-shaped fish (puffer, lionfish, angler, sunfish, oarfish), the kraken and the island turtle. These are used for the hooked creature and the ocean-legend sightings. Also holds the kraken's arm segments and the turtle's shell and flippers. |

Rebuild a pack (Blender 4.2+) from the repo root, then quantize it to roughly halve its size:

```
blender -b --factory-startup --python tools/blender/creature_pack.py -- --preview preview.png
npx @gltf-transform/cli quantize client/public/models/creatures.glb client/public/models/creatures.glb --quantize-color 8
```

Faces on the `glow` material render unlit. The shared helpers live in `tools/blender/lib.py`.
