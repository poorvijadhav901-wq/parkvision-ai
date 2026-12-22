# ParkVision AI Asset Guide

The default 3D environment is procedural and contains no missing external image/model references. Optional production assets can be placed in `frontend/public/`. The current facility scene uses procedural materials for concrete, walls, pillars, ceiling LEDs, bay markings, ramps and barriers; GLB assets can replace or supplement those objects but are not required for core operation.

| Asset | Exact location | Recommended format |
| --- | --- | --- |
| Mall entrance/environment photos | `frontend/public/images/` | WebP or optimized JPEG, 1600px+ |
| Concrete/parking textures | `frontend/public/textures/` | WebP/JPEG or PNG, power-of-two dimensions |
| Vehicle/environment 3D models | `frontend/public/models/` | Binary GLB (preferred) or GLTF + local buffers/textures |
| Dashboard/icons | `frontend/public/icons/` | SVG, 64px or scalable |

Suggested names:

- `mall-entrance.webp`
- `concrete-floor.webp`
- `concrete-wall.webp`
- `road-arrow.png`
- `car.glb`, `suv.glb`, `motorcycle.glb`
- `barrier.glb`, `pillar.glb`

To use an asset, add it to the matching folder and reference it from `frontend/app.js` or [frontend/index.html](frontend/index.html). Keep relative paths and include local `.bin`, texture and KTX2 companions for GLTF assets. No fake or remote placeholder path should be committed. The Three.js scene will remain functional without optional external assets.
