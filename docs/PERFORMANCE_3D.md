# 3D performance

Measured on 2026-12-22 with the demo farm (4 houses, 3 flocks), in headless Chromium at 360 × 800, on a computer without a graphics card.
**This is not a phone. How fast 3D runs on a real Android phone is unknown until somebody tries it.**

| | Normal | Processor slowed 4 times |
|---|---|---|
| From opening the page to the first picture | 107 ms | 159 ms |
| Time between frames while the farm turns, middle / slowest 5% | 17 / 17 ms | 17 / 17 ms |
| The same inside a house with 120 birds drawn | 17 / 17 ms | 17 / 17 ms |

The files were already saved on the device. On first use the 3D code adds a download of 146 KB (compressed).

| | Draw calls | Triangles |
|---|---|---|
| Whole farm | 30 | 5,306 |
| Inside a house | 9 | 12,730 |

The slowed test slows the processor, not the drawing, so it says little about a weak phone's graphics.

## How the load is kept small
- A picture is drawn only when something changes. A still scene, or a hidden page, draws nothing.
- Birds, fence posts and other repeated things are instanced; at most 120 birds are drawn in a house.
- There are no picture or model files. Sharpness drops by itself when drawing is slow.
- Phones that report 2 GB of memory or less, or data saving, start with the map.

## To check on a real phone
- Turn, zoom and look inside a house: smooth enough, and is the phone still cool after five minutes?
- Scroll the page so that the 3D picture goes partly under the top bar. In the headless test browser the lower part of the picture then stayed blank. A bare WebGL canvas without any of this app's code did the same there, so it is probably that browser, but it has not been seen on a phone either way.
