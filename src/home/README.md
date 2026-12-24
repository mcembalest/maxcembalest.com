# Electricity on the photos

Touch a photo and current creeps over the things in it, along their edges and seams. A tap is a
small static snap. A firmer press bites harder. Only a long hold (about six seconds) crosses
the whole photo. Everything runs locally in the browser.

- `arc/surface.ts` decides where current goes. `skin()` turns the photo and its scene map into a
  resistance map: low along contours (inner seams and folds first, outer silhouettes second) and
  on metal, with a penalty for leaving an object. `crawl()` finds the cheapest branching paths
  through a freshly randomized copy, with distance measured along the path. Part of the
  randomness is fixed per press, so restrikes mostly reuse a hot channel.
- `arc/arcs.ts` handles touch, timing and drawing: strikes, restrikes, sparks, how reach grows.
- `arc/gl.ts` and `arc/shaders.ts` render it (WebGL2). Wires go into an HDR buffer. Each arc is
  also a string of small lamps that light the photo using its depth map, with shadows.
- `photo-sampling.ts` matches the photo's responsive size, crop and position.

**Flashing.** `FLASH_GAP` limits how often the light on the photo can surge, to stay within WCAG
2.3.1 (three flashes per second). Do not lower it below 334. With reduced motion, or without
WebGL2 float buffers, the photos are just photos.

**Tuning.** Tap: the `cracks` block in `arcs.ts`. Hold: `spread` just above it.

Each photo needs a scene map, `<photo>.materials.png` (R conductance, G nearness, B ground), made
by `tools/garden/materials.py`: Depth Anything V2 for depth and CLIPSeg material prompts, snapped
to the photo's own edges. Regenerate after changing a photo:

```sh
uv run tools/garden/materials.py src/assets/personal/*.png  # --debug DIR for label/channel images
```
