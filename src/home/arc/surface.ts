// Surface discharge: on a real object a spark does not cross open air if it can creep. It hugs
// edges, seams and metal, where the field is strongest and the resistance lowest. Each strike is
// the cheapest set of paths through a freshly randomized resistance map (first-passage
// percolation), which branches the way creeping discharges do. Pure code, no DOM.
// z is nearness; d is how far the current has traveled along the surface to get here, in pixels.
export interface SurfacePoint { x: number; y: number; z: number; d: number }
export interface Wire { points: SurfacePoint[]; strength: number }
export interface Skin { cols: number; rows: number; cell: number; edge: Float32Array; metal: Float32Array; near: Float32Array; depth: Float32Array; rim: Float32Array }

// scene: metal, nearness (0..255) in r, g. photo: the picture itself. Both cols x rows RGBA.
export function skin(scene: Uint8ClampedArray, photo: Uint8ClampedArray, cols: number, rows: number, cell: number): Skin {
  const n = cols * rows, luma = new Float32Array(n), edge = new Float32Array(n), metal = new Float32Array(n), near = new Float32Array(n), depth = new Float32Array(n), rim = new Float32Array(n)
  const raw = (k: number, i: number) => scene[i * 4 + k] / 255
  for (let i = 0; i < n; i++) { luma[i] = Math.sqrt((photo[i * 4] * 0.3 + photo[i * 4 + 1] * 0.5 + photo[i * 4 + 2] * 0.2) / 255); metal[i] = raw(0, i); depth[i] = raw(1, i) }
  // Local contrast is judged against its neighborhood, so a dark stage has contours too, and
  // leaves or gravel (busy everywhere) do not drown out a clean outline.
  const strength = new Float32Array(n)
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
    const i = y * cols + x
    const slope = (at: (i: number) => number) => Math.hypot(
      at(i + 1 - cols) + 2 * at(i + 1) + at(i + 1 + cols) - at(i - 1 - cols) - 2 * at(i - 1) - at(i - 1 + cols),
      at(i + cols - 1) + 2 * at(i + cols) + at(i + cols + 1) - at(i - cols - 1) - 2 * at(i - cols) - at(i - cols + 1)) / 4
    // Mostly what the eye sees inside an object: seams, folds, straps, features. Depth steps are
    // the outer silhouette; they count, but are noted separately so they do not win every time.
    const step = slope(j => depth[j])
    strength[i] = slope(j => luma[j]) * 1.3 + step * 1.8 + slope(j => metal[j]) * 0.4
    rim[i] = Math.min(1, step / 0.1)
  }
  // Thin each contour to its crest, so current follows the line and not the blur around it.
  const crest = new Float32Array(n)
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
    const i = y * cols + x, v = strength[i]
    const top = [[1, cols], [cols, 1], [cols + 1, cols - 1], [cols - 1, cols + 1]].some(([across]) => v >= strength[i - across] && v > strength[i + across] && v > (strength[i - across] + strength[i + across]) * 0.55)
    crest[i] = top ? 1 : 0.5
  }
  const sums = new Float64Array((cols + 1) * (rows + 1))
  for (let y = 0; y < rows; y++) for (let x = 0, row = 0; x < cols; x++) {
    row += strength[y * cols + x]; sums[(y + 1) * (cols + 1) + x + 1] = sums[y * (cols + 1) + x + 1] + row
  }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x, l = Math.max(0, x - 7), r = Math.min(cols, x + 8), t = Math.max(0, y - 7), b = Math.min(rows, y + 8), w = cols + 1
    const mean = (sums[b * w + r] - sums[t * w + r] - sums[b * w + l] + sums[t * w + l]) / ((r - l) * (b - t))
    // The frame of the picture is not a thing in the picture.
    const inside = x > 4 && y > 4 && x < cols - 5 && y < rows - 5
    edge[i] = !inside ? 0 : Math.max(0, Math.min(1, (strength[i] / (mean + 0.03) - 0.6) / 1.1)) * crest[i]
    // Ride on the nearer object where two overlap.
    let z = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.max(0, Math.min(cols - 1, x + dx)), yy = Math.max(0, Math.min(rows - 1, y + dy)); z = Math.max(z, raw(1, yy * cols + xx))
    }
    near[i] = z
  }
  return { cols, rows, cell, edge, metal, near, depth, rim }
}

export function crawl(s: Skin, x: number, y: number, reach: number, trunks: number, twigs: number, path: number, random = Math.random): Wire[] {
  const { cols, rows, cell, edge, metal, near, depth, rim } = s, n = cols * rows
  const cx = Math.max(1, Math.min(cols - 2, Math.floor(x / cell))), cy = Math.max(1, Math.min(rows - 2, Math.floor(y / cell)))
  const start = cy * cols + cx, longest = reach / cell
  const cost = new Float32Array(n).fill(Infinity), parent = new Int32Array(n).fill(-1), done = new Uint8Array(n), length = new Float32Array(n)
  // `path` seeds the part of the resistance that stays put, so restrikes mostly reuse a hot channel.
  // Both parts are drawn once per cell, along with everything else that does not depend on direction.
  const settled = (i: number) => { let h = Math.imul(i ^ path, 0x5bd1e995); h = Math.imul(h ^ h >>> 13, 0x5bd1e995); return ((h ^ h >>> 15) >>> 0) / 4294967296 }
  const toll = new Float32Array(n)
  const resist = (q: number) => {
    const easy = Math.min(1, edge[q] + metal[q] ** 3 * 0.25)
    return toll[q] = (0.04 + (1 - easy) ** 2 * 0.8) * (1 + rim[q] * 0.9) * (0.3 + settled(q) * 0.8 + random() * 1.2)
  }
  const heap: number[] = [], keys: number[] = []
  const push = (i: number, k: number) => {
    let c = heap.length; heap.push(i); keys.push(k)
    while (c) { const p = c - 1 >> 1; if (keys[p] <= k) break; heap[c] = heap[p]; keys[c] = keys[p]; c = p }
    heap[c] = i; keys[c] = k
  }
  const pop = () => {
    const top = heap[0], i = heap.pop()!, k = keys.pop()!, m = heap.length
    if (m) {
      let c = 0
      for (;;) { let d = c * 2 + 1; if (d >= m) break; if (d + 1 < m && keys[d + 1] < keys[d]) d++; if (keys[d] >= k) break; heap[c] = heap[d]; keys[c] = keys[d]; c = d }
      heap[c] = i; keys[c] = k
    }
    return top
  }
  cost[start] = 0; push(start, 0)
  const reached: number[] = [], budget = 6 + longest * 0.2
  while (heap.length) {
    const i = pop(); if (done[i]) continue
    done[i] = 1; if (cost[i] > budget) break
    reached.push(i); if (length[i] > longest) continue
    const px = i % cols, py = (i - px) / cols
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const qx = px + dx, qy = py + dy
      if ((!dx && !dy) || qx < 1 || qy < 1 || qx >= cols - 1 || qy >= rows - 1) continue
      const q = qy * cols + qx; if (done[q]) continue
      const step = dx && dy ? 1.414 : 1, next = cost[i] + step * (toll[q] || resist(q)) + Math.abs(depth[q] - depth[i]) * 9 // leaving an object is a jump
      if (next < cost[q]) { cost[q] = next; parent[q] = i; length[q] = length[i] + step; push(q, next) }
    }
  }
  // Current goes to the far ends of good contours.
  const used = new Uint8Array(n), wires: Wire[] = []; used[start] = 1
  const options = reached.filter(i => edge[i] > 0.55 && length[i] > 4)
  for (let k = 0; k < trunks + twigs && options.length; k++) {
    const trunk = k < trunks
    let best = -1, score = -1
    for (let tries = 0; tries < (trunk ? 60 : 6); tries++) {
      const i = options[Math.floor(random() * options.length)]; if (used[i]) continue
      // Prefer ends that add the most new channel, not another copy of the last one.
      let fresh = 0; for (let j = i; j >= 0 && !used[j]; j = parent[j]) fresh++
      const v = fresh * (0.6 + edge[i] * 0.4 + metal[i] * 0.3); if (v > score) { score = v; best = i }
    }
    if (best < 0 || score < 4) continue
    const cells: number[] = []; let j = best
    for (; j >= 0 && !used[j]; j = parent[j]) { cells.push(j); used[j] = 1 }
    if (j >= 0) cells.push(j)
    cells.reverse()
    let points = cells.map(i => ({ x: (i % cols + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell, z: near[i], d: length[i] * cell }))
    if (cells[0] === start) points[0] = { x, y, z: points[0].z, d: 0 }
    // Iron out the grid, then keep every other point; fine crookedness is added when drawn.
    for (let pass = 0; pass < 2; pass++) points = points.map((p, i) => i && i < points.length - 1
      ? { x: p.x / 2 + (points[i - 1].x + points[i + 1].x) / 4, y: p.y / 2 + (points[i - 1].y + points[i + 1].y) / 4, z: p.z, d: p.d } : p)
    points = points.filter((_, i) => i % 2 === 0 || i === points.length - 1)
    wires.push({ points, strength: k === 0 ? 1 : trunk ? 0.45 + random() * 0.4 : 0.08 + random() * 0.22 })
  }
  return wires
}

// Lightning is as crooked up close as it is from afar.
export function crooked(points: SurfacePoint[], levels: number, roughness: number, random: () => number): SurfacePoint[] {
  let out = points
  for (let l = 0; l < levels; l++) {
    const next = [out[0]]
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1], b = out[i], push = (random() + random() + random() - 1.5) * roughness, t = 0.35 + random() * 0.3
      next.push({ x: a.x + (b.x - a.x) * t - (b.y - a.y) * push, y: a.y + (b.y - a.y) * t + (b.x - a.x) * push, z: a.z + (b.z - a.z) * t, d: a.d + (b.d - a.d) * t }, b)
    }
    out = next
  }
  return out
}

export function seeded(seed: number) {
  let s = seed | 0
  return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
