import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crawl, seeded, skin } from './surface.ts'

// A bright box on a dark background, nearer than what is behind it.
function box() {
  const cols = 100, rows = 100, scene = new Uint8ClampedArray(cols * rows * 4), photo = new Uint8ClampedArray(cols * rows * 4)
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const inside = x > 25 && x < 75 && y > 25 && y < 75, i = (y * cols + x) * 4
    scene[i + 1] = inside ? 180 : 60; photo.fill(inside ? 170 : 60, i, i + 3)
  }
  return skin(scene, photo, cols, rows, 3)
}

test('current creeps along outlines instead of crossing open surface', () => {
  const s = box()
  let on = 0, all = 0
  for (let seed = 1; seed < 12; seed++) for (const w of crawl(s, 26 * 3, 50 * 3, 260, 4, 0, seed, seeded(seed))) for (const p of w.points) {
    const x = p.x / 3, y = p.y / 3
    assert.ok(Number.isFinite(x + y + p.z))
    all++; if (Math.abs(Math.max(Math.abs(x - 50), Math.abs(y - 50)) - 25) < 4) on++
  }
  assert.ok(all > 200); assert.ok(on / all > 0.9, `${on / all}`)
})

test('a longer hold reaches further', () => {
  const far = (reach: number) => Math.max(...crawl(box(), 78, 150, reach, 3, 3, 1, seeded(4)).flatMap(w => w.points.map(p => Math.hypot(p.x - 78, p.y - 150))))
  assert.ok(far(200) > far(60) * 1.5)
})

test('distance is measured along the path and only grows', () => {
  for (const w of crawl(box(), 78, 150, 500, 3, 3, 1, seeded(9))) for (let i = 1; i < w.points.length; i++) assert.ok(w.points[i].d > w.points[i - 1].d)
})
