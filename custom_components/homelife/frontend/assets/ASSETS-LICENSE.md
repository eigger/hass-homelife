# HomeLife Local Assets & Licenses

[Assets Design](../../../docs/ASSETS-DESIGN.md) · [Assets Agent Guide](../../../docs/ASSETS-AGENT.md)

All diorama assets under `custom_components/homelife/frontend/assets/` are bundled locally and served through Home Assistant's `StaticPathConfig` (`/homelife_frontend/{version}/` and `/homelife_frontend/latest/`). No runtime CDN or external network requests are allowed.

## Directory Structure

| Directory | Contents | Format & Color Space |
|---|---|---|
| `textures/` | Seamless PBR surface maps (Albedo, Normal, Roughness) | WebP 256²~512²; Albedo `SRGBColorSpace`, Normal/Roughness `NoColorSpace` |
| `env/` | Studio equirectangular IBL environment maps | PNG/HDR ~256×128 |
| `sprites/` | Wall art prints, seasonal/weather particle & decal atlases | WebP/PNG 256²~512² (`SRGBColorSpace`, alpha enabled for sprites/decals) |
| `models/` | Low-poly glTF 2.0 binary props and hero objects | GLB (`y = 0`, meters, front `+Z`, linear RGB `COLOR_0`) |

## Attribution & License Table

AST-02 adds 12 seamless PBR surface texture sets (30 WebP files, 85.3 KB total). All maps were synthesized deterministically as original HomeLife assets using `numpy` and `Pillow` (toroidal multi-octave noise, heightfield-to-OpenGL-normal conversion).

| File | Category | Source | License | Modifications |
|---|---|---|---|---|
| `textures/oak_floor_albedo.webp` (512², sRGB) | PBR Surface (Oak Floor) | HomeLife original procedural synthesis | MIT | Staggered oak plank albedo |
| `textures/oak_floor_normal.webp` (512², linear) | PBR Surface (Oak Floor) | HomeLife original procedural synthesis | MIT | Plank bevel & wood grain OpenGL normal |
| `textures/oak_floor_rough.webp` (256², linear) | PBR Surface (Oak Floor) | HomeLife original procedural synthesis | MIT | Plank & joint roughness map |
| `textures/kitchen_tile_albedo.webp` (256², sRGB) | PBR Surface (Kitchen Tile) | HomeLife original procedural synthesis | MIT | 5×5 handmade warm ceramic tile albedo |
| `textures/kitchen_tile_normal.webp` (256², linear) | PBR Surface (Kitchen Tile) | HomeLife original procedural synthesis | MIT | Beveled tile & recessed grout normal |
| `textures/kitchen_tile_rough.webp` (256², linear) | PBR Surface (Kitchen Tile) | HomeLife original procedural synthesis | MIT | Satin ceramic vs matte grout roughness |
| `textures/bath_tile_albedo.webp` (256², sRGB) | PBR Surface (Bath Tile) | HomeLife original procedural synthesis | MIT | 6×6 mint mosaic ceramic tile albedo |
| `textures/bath_tile_normal.webp` (256², linear) | PBR Surface (Bath Tile) | HomeLife original procedural synthesis | MIT | Mosaic bevel & grout normal |
| `textures/bath_tile_rough.webp` (256², linear) | PBR Surface (Bath Tile) | HomeLife original procedural synthesis | MIT | Glossy glaze vs matte grout roughness |
| `textures/balcony_tile_albedo.webp` (256², sRGB) | PBR Surface (Balcony Tile) | HomeLife original procedural synthesis | MIT | 5×5 matte stone/terrazzo tile albedo |
| `textures/balcony_tile_normal.webp` (256², linear) | PBR Surface (Balcony Tile) | HomeLife original procedural synthesis | MIT | Stone surface & grout normal |
| `textures/balcony_tile_rough.webp` (256², linear) | PBR Surface (Balcony Tile) | HomeLife original procedural synthesis | MIT | Matte outdoor stone roughness |
| `textures/plaster_albedo.webp` (256², sRGB) | PBR Surface (Plaster Wall) | HomeLife original procedural synthesis | MIT | Neutral bright achromatic albedo (`WALL_COLORS` tintable) |
| `textures/plaster_normal.webp` (256², linear) | PBR Surface (Plaster Wall) | HomeLife original procedural synthesis | MIT | Soft clay-matte plaster normal (`normalScale` 0.22) |
| `textures/rug_cream_albedo.webp` (256², sRGB) | PBR Surface (Rug) | HomeLife original procedural synthesis | MIT | Woven cream rug with border |
| `textures/rug_runner_albedo.webp` (256², sRGB) | PBR Surface (Rug) | HomeLife original procedural synthesis | MIT | Woven sage-teal runner rug with double border |
| `textures/rug_normal.webp` (256², linear) | PBR Surface (Rug) | HomeLife original procedural synthesis | MIT | Seamless woven yarn tuft normal (shared) |
| `textures/fabric_albedo.webp` (256², sRGB) | PBR Surface (Fabric) | HomeLife original procedural synthesis | MIT | Neutral linen weave (`applyFurnitureFinish` tintable) |
| `textures/fabric_normal.webp` (256², linear) | PBR Surface (Fabric) | HomeLife original procedural synthesis | MIT | Linen basket weave normal |
| `textures/wood_albedo.webp` (256², sRGB) | PBR Surface (Furniture Wood) | HomeLife original procedural synthesis | MIT | Neutral bright wood grain (tintable) |
| `textures/wood_normal.webp` (256², linear) | PBR Surface (Furniture Wood) | HomeLife original procedural synthesis | MIT | Wood pore & grain normal |
| `textures/wood_rough.webp` (256², linear) | PBR Surface (Furniture Wood) | HomeLife original procedural synthesis | MIT | Satin wood grain roughness |
| `textures/turf_albedo.webp` (256², sRGB) | PBR Surface (Garden Turf) | HomeLife original procedural synthesis | MIT | Bright neutral turf (seasonal tintable) |
| `textures/turf_normal.webp` (256², linear) | PBR Surface (Garden Turf) | HomeLife original procedural synthesis | MIT | Soft grass blade normal |
| `textures/stone_albedo.webp` (256², sRGB) | PBR Surface (Stone/Slab/Curb) | HomeLife original procedural synthesis | MIT | Neutral mineral concrete/stone albedo |
| `textures/stone_normal.webp` (256², linear) | PBR Surface (Stone/Slab/Curb) | HomeLife original procedural synthesis | MIT | Fine pitted stone normal |
| `textures/plinth_wood_albedo.webp` (256², sRGB) | PBR Surface (Diorama Plinth) | HomeLife original procedural synthesis | MIT | Fine hardwood grain albedo |
| `textures/plinth_wood_normal.webp` (256², linear) | PBR Surface (Diorama Plinth) | HomeLife original procedural synthesis | MIT | Plinth hardwood grain normal |
| `textures/snow_normal.webp` (256², linear) | PBR Surface (Winter Snow) | HomeLife original procedural synthesis | MIT | Soft snowdrift undulation normal |
| `textures/snow_rough.webp` (256², linear) | PBR Surface (Winter Snow) | HomeLife original procedural synthesis | MIT | Crystalline matte snow roughness |
| `env/studio_ibl.png` (256×128, sRGB) | Studio IBL Environment Map | HomeLife original procedural synthesis | MIT | Equirectangular studio dome with window key, cool fill, rim catchlight & warm floor bounce (`sphere_avg ≈ 0.617`) |
| `sprites/wall_art_1.webp` (256², sRGB) | Wall Art Print #1 | HomeLife original procedural synthesis | MIT | Minimalist warm terracotta hills & golden sun with cream paper mat |
| `sprites/wall_art_2.webp` (256², sRGB) | Wall Art Print #2 | HomeLife original procedural synthesis | MIT | Botanical sage/olive leaves in ceramic vase with cream paper mat |
| `sprites/wall_art_3.webp` (256², sRGB) | Wall Art Print #3 | HomeLife original procedural synthesis | MIT | Coastal misty hills, morning sun & calm water with cream paper mat |
| `sprites/wall_art_4.webp` (256², sRGB) | Wall Art Print #4 | HomeLife original procedural synthesis | MIT | Pastel twilight hills, crescent moon & lit cottage with cream paper mat |
| `sprites/particles_atlas.png` (512×256, RGBA sRGB) | Seasonal & Weather Particle Atlas | HomeLife original procedural synthesis | MIT | 4×2 atlas (128² cells): 6-pointed snowflake, sakura petal, maple leaf, ginkgo leaf, soft glow particle, window frost rime mask |
| `sprites/decals_atlas.png` (512×256, RGBA sRGB) | Decal & Shadow Atlas | HomeLife original procedural synthesis | MIT | 4×2 atlas (128² cells): wet human/cat footprints (2×1), contact shadow, radial blob shadow, sunbeam pool, entry shade, window shaft, room glow |

## Local 3D Loader & GLB Node Contract (AST-04)

| File | Role | Source | License | Notes |
|---|---|---|---|---|
| `../vendor/glb-loader.js` (19.7 KB) | Local glTF 2.0 binary (`.glb`) loader | HomeLife original implementation | MIT | Reuses `../vendor/three.module.min.js` directly (zero duplicate Three.js loading). Supports hierarchy, transforms, linear `COLOR_0`, PBR metallic-roughness, `KHR_materials_emissive_strength`, `KHR_materials_unlit`, `alphaMode`, `doubleSided`, embedded images, and strict header/bounds validation. |

GLB assets added in AST-05/06 must satisfy the AST-04 contract (`../scene/model-contract.js`):
- Grounded at `y = 0`, units in meters, front facing `+Z`, 1–3 meshes per object.
- Triangle budgets: `small` ≤ 500, `medium` ≤ 1,500, `large` ≤ 2,500.
- `COLOR_0` vertex colors encoded in **linear RGB** (no sRGB gamma).
- Node naming prefixes: `primary`/`primary_*`/`finish_*` (finish tint target), `move_*`/`part_*`/`anim_*` (movable parts), `emissive_*`/`glow_*`/`lamp_*` (per-instance emissive parts), `foliage_*`/`leaves_*`/`canopy_*` (seasonal foliage).

## Core Hero, Nature & Curved GLB Models (AST-05)

AST-05 adds 12 original low-poly glTF 2.0 binary (`.glb`) models (total **344.4 KB**, **8,612 tris**, budget **450.0 KB**). All models were synthesized deterministically with Python + `numpy` (`y = 0.0`, meters, front `+Z`, linear RGB Uint8 normalized `COLOR_0`, neutral achromatic AO on `primary_*` and outdoor `foliage_*` meshes for tint compatibility).

| File | Category | Meshes | Triangles | Size | Source | License | Key Nodes |
|---|---|---|---|---|---|---|---|
| `models/garden_tree.glb` | large | 2 | 998 | 69.2 KB | HomeLife original procedural synthesis | MIT | `trunk`, `foliage_canopy` (seasonal tint) |
| `models/garden_bush.glb` | medium | 2 | 880 | 56.2 KB | HomeLife original procedural synthesis | MIT | `foliage_bush` (seasonal tint), `pebbles` |
| `models/plant.glb` | small | 2 | 406 | 15.1 KB | HomeLife original procedural synthesis | MIT | `primary_pot`, `foliage_leaves` |
| `models/planter_box.glb` | small | 2 | 392 | 19.9 KB | HomeLife original procedural synthesis | MIT | `primary_box`, `move_plants` (soil-top pivot) |
| `models/guitar.glb` | medium | 2 | 614 | 27.6 KB | HomeLife original procedural synthesis | MIT | `primary_stand`, `move_instrument` |
| `models/piano.glb` | medium | 2 | 720 | 40.4 KB | HomeLife original procedural synthesis | MIT | `primary_body`, `keyboard` (merged keys) |
| `models/cat_tree.glb` | medium | 3 | 1,206 | 29.2 KB | HomeLife original procedural synthesis | MIT | `primary_house`, `scratcher_post`, `move_toy` |
| `models/armchair.glb` | medium | 2 | 896 | 23.3 KB | HomeLife original procedural synthesis | MIT | `primary_shell`, `legs` |
| `models/fruit_basket.glb` | small | 2 | 466 | 11.7 KB | HomeLife original procedural synthesis | MIT | `primary_basket`, `fruits` |
| `models/bathtub.glb` | large | 3 | 792 | 18.2 KB | HomeLife original procedural synthesis | MIT | `primary_tub`, `water`, `faucet` |
| `models/toilet.glb` | medium | 3 | 796 | 20.4 KB | HomeLife original procedural synthesis | MIT | `primary_body`, `move_lid` (hinge pivot), `move_water` |
| `models/coffee_machine.glb` | medium | 3 | 446 | 13.3 KB | HomeLife original procedural synthesis | MIT | `primary_body`, `metal_trim`, `emissive_lamp` |

## Selective Extended & Hand/Dynamic Prop GLB Models (AST-06)

AST-06 adds 13 original low-poly glTF 2.0 binary (`.glb`) models (total **223.7 KB**, **6,547 tris**; cumulative GLB 25종 **573.1 KB**, 전체 바이너리 에셋 **746.3 KB / 1.5 MB 예산 이내**). All models were synthesized deterministically with Python + `numpy` (`y = 0.0`, meters, front `+Z`, linear RGB Uint8 normalized `COLOR_0`, neutral achromatic AO on `primary_*` meshes for tint compatibility).

| File | Category | Meshes | Triangles | Size | Source | License | Key Nodes |
|---|---|---|---|---|---|---|---|
| `models/pet_bowl.glb` | small | 2 | 472 | 12.3 KB | HomeLife original procedural synthesis | MIT | `primary_bowl`, `move_food` (bottom-pivoted `setLevel`) |
| `models/pet_bed.glb` | small | 2 | 448 | 11.9 KB | HomeLife original procedural synthesis | MIT | `primary_bolster`, `cushion_pad` |
| `models/scratching_post.glb` | small | 2 | 440 | 13.7 KB | HomeLife original procedural synthesis | MIT | `primary_base`, `rope_post` |
| `models/turntable.glb` | small | 2 | 468 | 19.7 KB | HomeLife original procedural synthesis | MIT | `primary_cabinet`, `move_disc` (platter pivot) |
| `models/board_game.glb` | medium | 2 | 476 | 21.7 KB | HomeLife original procedural synthesis | MIT | `primary_table`, `chairs` (the folding board, pawns and box are procedural: `scene/board-game.js`) |
| `models/washbasin.glb` | medium | 3 | 712 | 24.5 KB | HomeLife original procedural synthesis | MIT | `primary_cabinet`, `ceramic_basin`, `chrome_faucet` |
| `models/toaster.glb` | small | 2 | 480 | 18.2 KB | HomeLife original procedural synthesis | MIT | `primary_body`, `move_toast` (`restY` preserved) |
| `models/floor_lamp.glb` | medium | 3 | 444 | 17.4 KB | HomeLife original procedural synthesis | MIT | `primary_pole`, `metal_base`, `emissive_shade` (`DoubleSide`) |
| `models/fan.glb` | medium | 3 | 1,036 | 34.2 KB | HomeLife original procedural synthesis | MIT | `primary_stand`, `guard_ring`, `move_blades` (head pivot) |
| `models/mailbox.glb` | small | 3 | 212 | 11.6 KB | HomeLife original procedural synthesis | MIT | `primary_box`, `post_trim`, `move_flag` (hinge pivot) |
| `models/umbrella_stand.glb` | small | 2 | 467 | 14.8 KB | HomeLife original procedural synthesis | MIT | `primary_pot`, `umbrellas` (3 folded J-handle umbrellas) |
| `models/pet_ball.glb` | small | 1 | 396 | 10.0 KB | HomeLife original procedural synthesis | MIT | `move_ball` (native scale, centered at `y = 0.055`) |
| `models/mug_cup.glb` | small | 2 | 496 | 13.8 KB | HomeLife original procedural synthesis | MIT | `primary_cup`, `move_lid` (per-instance liquid color) |

## Visual Asset Expansion (AST-07)

AST-07 adds 23 original local 2D assets (total **226.3 KB**; cumulative **85 binary files / 972.5 KB / 0.950 MB**, well within the **1.5 MB** budget). All assets were synthesized deterministically with Python (`numpy` + `Pillow`) as original HomeLife assets under MIT license.

| File | Category | Dimensions / Space | Size | Notes |
|---|---|---|---|---|
| `textures/wp_blush_albedo.webp`, `wp_blush_normal.webp` | Unlocked Wallpaper PBR (`blush`) | 256² WebP (sRGB / linear) | 14.3 KB | Seamless botanical wildflower sprig pattern + linen weave normal |
| `textures/wp_lavender_albedo.webp`, `wp_lavender_normal.webp` | Unlocked Wallpaper PBR (`lavender`) | 256² WebP (sRGB / linear) | 10.2 KB | Seamless pastel vertical scalloped stripe + embossed normal |
| `textures/wp_gold_albedo.webp`, `wp_gold_normal.webp` | Unlocked Wallpaper PBR (`gold`) | 256² WebP (sRGB / linear) | 26.4 KB | Seamless cream-champagne diamond lattice + golden rosette normal |
| `textures/soil_albedo.webp`, `soil_normal.webp` | Auxiliary PBR (`planter_box`, dry/parched overlay) | 256² WebP (sRGB / linear) | 13.1 KB | Seamless damp organic garden soil with pebbles & humus normal |
| `textures/pyeongsang_wood_albedo.webp`, `pyeongsang_wood_normal.webp` | Auxiliary PBR (`pyeongsang`) | 256² WebP (sRGB / linear) | 6.5 KB | Seamless slatted cedar/pine planks with beveled seams |
| `textures/ondol_hanji_albedo.webp`, `ondol_hanji_normal.webp` | Auxiliary PBR (`ondol_nook`) | 256² WebP (sRGB / linear) | 5.0 KB | Seamless warm oiled hanji/jangpan floor sheet & fiber normal |
| `env/studio_ibl_night.png` | Night Studio IBL | 256×128 PNG (sRGB) | 17.8 KB | Cool moonlight key + warm indoor amber lamp reflections (`sphere_avg ≈ 0.311`) |
| `sprites/wall_art_5~8.webp` | Wall Art Prints #5–8 | 256² WebP (sRGB) | 15.0 KB | Terracotta pitcher & citrus, eucalyptus vase, golden ginkgo hills, rainy twilight window |
| `sprites/wall_art_9~12.webp` | Wall Art Masterpiece Homages #9–12 | 256² WebP (sRGB) | 27.3 KB | Original stylized homages (Starry Night, Sunflowers, Water Lilies, Ilwolobongdo) |
| `sprites/particles_extra_atlas.png` | Extra Particle Sprite Atlas | 512×256 RGBA PNG (sRGB) | 39.9 KB | 4×2 cells: steam, ember, comet, music note, heart, sparkle, water drop, blossom petal |
| `sprites/memory_badges_atlas.webp` | Memory Book 45-Card Badge Atlas | 864×480 RGBA WebP (sRGB) | 50.5 KB | 9×5 pastel-clay stamp badges for all 45 memory cards (emoji fallback preserved) |
