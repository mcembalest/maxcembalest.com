// Touch a photo and it becomes a high-voltage terminal: current creeps over the things
// in it, along their edges and seams, dying and restriking, further out the longer you hold.
import { imagePlacement } from '../photo-sampling.ts'
import { crawl, crooked, seeded, skin, type Skin, type SurfacePoint, type Wire } from './surface.ts'
import { ArcView, FLOATS } from './gl.ts'
import { LIGHTS } from './shaders.ts'

const CELL = 2, SKIN = 3
const FLASH_GAP = 450 // ms
// front: a crack still racing outward (px along the path). free: runs without the hand.
interface Arc { reach: number; front: number; free: boolean; wires: Wire[]; age: number; life: number; power: number; seed: number; dead: number }
interface Spark { x: number; y: number; vx: number; vy: number; near: number; age: number; life: number }

export type Listener = (event: { strike?: number; level: number }) => void

export function plantArcs(photos: HTMLElement[], listen?: Listener) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  photos.forEach(photo => plant(photo, listen))
}

function plant(photo: HTMLElement, listen?: Listener) {
  const img = photo.querySelector('img')
  if (!img || !photo.dataset.scene) return
  img.draggable = false
  const canvas = document.createElement('canvas')
  canvas.className = 'arcs'; canvas.setAttribute('aria-hidden', 'true')
  const view = ArcView.create(canvas, () => { signature = ''; size() })
  if (!view) return
  photo.append(canvas)

  let map: ImageBitmap | null = null, signature = '', ready = false
  let width = 0, height = 0, scale = 1, cols = 0, rows = 0, scene = new Uint8ClampedArray()
  let surface: Skin | null = null, brightness = 0.4

  let hand: { x: number; y: number; since: number; pointer: number; path: number; moved: number } | null = null
  let cracks: { x: number; y: number; at: number; path: number; stroke: number; press: number }[] = [], arcs: Arc[] = [], sparks: Spark[] = [], wait = 0
  let glow = 0, light = 0, surge = -1e9, exposure = 1, fade = 0, frame = 0, last = 0, tease = 0
  let data = new Float32Array(6000 * FLOATS), count = 0

  function size() {
    if (!img!.complete || !img!.naturalWidth || !photo.clientWidth || !map) return
    const rect = photo.getBoundingClientRect(), box = img!.getBoundingClientRect(), style = getComputedStyle(img!)
    const next = [img!.currentSrc, rect.width, rect.height, box.width, box.height, style.objectFit, style.objectPosition, devicePixelRatio].join('|')
    if (next === signature) return
    signature = next; width = rect.width; height = rect.height; scale = Math.min(2, devicePixelRatio || 1)
    canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale)
    cols = Math.ceil(width / CELL); rows = Math.ceil(height / CELL)
    const place = imagePlacement(img!.naturalWidth, img!.naturalHeight, box.width, box.height, style.objectFit, style.objectPosition)
    const draw = (source: CanvasImageSource, w: number, h: number) => {
      const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true })!
      c.width = w; c.height = h; ctx.scale(w / width, h / height); ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, box.left - rect.left + place.x, box.top - rect.top + place.y, place.width, place.height)
      return { c, ctx }
    }
    const maps = draw(map, cols, rows).ctx.getImageData(0, 0, cols, rows)
    const full = draw(img!, canvas.width, canvas.height).c, tiny = draw(img!, 24, 24).ctx.getImageData(0, 0, 24, 24).data
    brightness = tiny.reduce((sum, v, i) => i % 4 === 3 ? sum : sum + v, 0) / (24 * 24 * 3 * 255)
    scene = maps.data; view!.load(full, maps, width, height)
    arcs = []; cracks = []; sparks = []; hand = null; ready = true
    const sc = Math.ceil(width / SKIN), sr = Math.ceil(height / SKIN)
    surface = skin(draw(map, sc, sr).ctx.getImageData(0, 0, sc, sr).data, draw(img!, sc, sr).ctx.getImageData(0, 0, sc, sr).data, sc, sr, SKIN)
  }

  function strike(x: number, y: number, power: number, reach: number, trunks: number, twigs: number, path: number, free = false) {
    const wires = crawl(surface!, x, y, reach, trunks, twigs, path)
    if (!wires.length) return false
    arcs.push({ reach, front: free && power > 0.9 ? 30 : Infinity, free, wires, age: 0, dead: 0, life: 0.16 + Math.random() ** 2 * 0.55, power, seed: Math.random() * 1e9 })
    for (const wire of wires) {
      // Sparks only fly where the current leaves through metal.
      const end = wire.points.at(-1)!, c = Math.floor(end.y / CELL) * cols + Math.floor(end.x / CELL)
      if (wire.strength > 0.4 && scene[c * 4] > 170) for (let i = Math.random() * 4 * power; i > 0.6 && sparks.length < 80; i--) {
        const a = Math.random() * Math.PI * 2, v = 40 + Math.random() ** 3 * 330
        sparks.push({ x: end.x, y: end.y, near: end.z + 0.06, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, age: 0, life: 0.08 + Math.random() ** 2 * 0.5 })
      }
    }
    listen?.({ strike: power, level: 1 })
    return true
  }

  const put = (a: { x: number; y: number }, b: { x: number; y: number }, za: number, zb: number, w: number, r: number, g: number, bl: number, fa = 1, fb = 1) => {
    if ((count + 1) * FLOATS > data.length) { const more = new Float32Array(data.length * 2); more.set(data); data = more }
    data.set([a.x * scale, a.y * scale, b.x * scale, b.y * scale, r * fa, g * fa, bl * fa, za, r * fb, g * fb, bl * fb, zb, Math.max(0.5, w * scale)], count++ * FLOATS)
  }

  function tick(now: number) {
    frame = 0
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now
    count = 0
    // Each discharge lasts a moment; the next one follows mostly the same hot channels, further.
    if (hand) {
      const held = (now - hand.since) / 1000, t = Math.max(0, Math.min(1, (held - 0.8) / 5.2)), spread = t ** 1.9 // local at first; the far side of the photo has to be earned
      wait -= dt
      if (wait <= 0 && arcs.filter(a => a.age < a.life).length < (held > 0.35 ? 2 : 1)) {
        // Big arcs burn longer: with the whole photo lit, quick restrikes would be a strobe.
        if (strike(hand.x, hand.y, (0.55 + Math.random() * 0.45) * (0.8 + spread * 0.2), (width + height) * (0.065 + Math.min(1, held / 0.6) * 0.065 + spread * 1.2) * (0.7 + Math.random() * 0.4), 2 + Math.round(Math.random() * 1.5 + spread * 1.5), 6 + Math.round(spread * 7), hand.path)) arcs.at(-1)!.life *= 1 + spread * 2
        wait = 0.02 + Math.random() ** 2 * 0.12
      }
    }
    // A tap is a small static snap; a firmer press (up to 0.3 s) bites harder: one crack races along the nearest contours, two weaker strokes
    // follow the same hot channel, and it is over. Three strokes, like most real lightning.
    cracks = cracks.filter(c => {
      const next = [0, 0.24, 0.62][c.stroke], more = 0.55 + c.press * 0.45
      if (now - c.at < next * 1000) return true
      const last = c.stroke === (c.press > 0.4 ? 2 : 1)
      if (strike(c.x, c.y, [1.25, 0.8, 0.5][c.stroke] * (0.76 + c.press * 0.24), (width + height) * 0.14 * more, c.press > 0.4 ? 3 : 2, Math.round(8 * more), c.path, true)) arcs.at(-1)!.life = last ? 0.25 + c.press * 0.35 : 0.14
      c.stroke++
      return !last
    })
    const lamps: number[] = [], sources: { x: number; y: number; z: number; w: number }[] = []
    let level = 0
    arcs = arcs.filter(arc => {
      arc.age += dt
      arc.front += dt * 2600
      if (arc.age > arc.life || (!hand && !arc.free && arc.age > 0.07)) arc.dead += dt
      const tail = arc.dead ? Math.exp(-arc.dead / (arc.free ? 0.24 : 0.2)) : 1
      if (tail < 0.02) return false
      // Small arcs boil fast. Across the whole photo that would be flicker, so big ones writhe slower.
      const boil = 38 + 150 * Math.min(1, Math.max(0, arc.reach / (width + height) - 0.2) / 0.6)
      const rnd = seeded(arc.seed + Math.floor(now / boil)), steady = seeded(arc.seed)
      const flash = Math.exp(-arc.age / 0.03), current = arc.power * tail * (0.5 + flash * (arc.free ? 0.9 : 0.55) + (Math.random() - 0.5) * 0.22)
      level += current
      let total = 0
      for (const wire of arc.wires) if (wire.strength > 0.4) total += wire.points.length * wire.strength
      const lampEvery = total / (LIGHTS / Math.min(2, arcs.length)); let owed = lampEvery / 2
      for (const wire of arc.wires) {
        // Kinks belong to the channel; only the finest detail boils from frame to frame.
        const line = crooked(crooked(wire.points, 1, 0.3, steady), 1, 0.3, rnd), m = line.length, share = wire.strength
        const amps = current * (share > 0.4 ? share : share * (0.6 + flash * 1.6))
        // Current divides at every fork and leaks along the way: fierce near the hand, faint far out.
        const fall = (p: SurfacePoint) => p.d > arc.front ? 0
          : (0.26 + 0.74 * Math.exp(-p.d / (60 + arc.reach * 0.3))) * (arc.front < 1e6 ? 1 + 1.6 * Math.exp(-(arc.front - p.d) / 45) : 1)
        let swell = 1, surge = 1
        for (let i = 1; i < m; i++) {
          swell += (rnd() - 0.5) * 0.4 + (1 - swell) * 0.12
          surge += (steady() - 0.5) * 0.3 + (1 - surge) * 0.05
          const a = line[i - 1], b = line[i], thin = Math.sqrt(share), here = amps * fall(b) * Math.max(0.25, surge)
          if (!here) break
          const w = (0.17 + here * 0.3) * Math.max(0.5, Math.min(1.7, swell)), k = here * (12 + 24 * Math.max(0.3, swell)), f = (t: number) => Math.min(1, (1 - t) * 3 + 0.12)
          put(a, b, a.z + 0.05, b.z + 0.05, w, k * 0.78, k * 0.74, k, f((i - 1) / m), f(i / m))
          if (share > 0.4) put(a, b, a.z + 0.05, b.z + 0.05, w * 5 * thin, here * 0.17, here * 0.11, here * 0.45, f((i - 1) / m), f(i / m)) // violet nitrogen sheath
        }
        if (share > 0.4) for (const p of wire.points) {
          owed -= share
          if (owed <= 0) { owed += lampEvery; sources.push({ x: p.x, y: p.y, z: p.z + 0.1, w: current * fall(p) * Math.min(60, lampEvery * SKIN * 2) }) }
        }
      }
      return true
    })
    sparks = sparks.filter(s => {
      s.age += dt; if (s.age > s.life) return false
      const a = { x: s.x, y: s.y }, drag = Math.exp(-3.2 * dt)
      s.vx *= drag; s.vy = s.vy * drag + 420 * dt
      s.x += s.vx * dt; s.y += s.vy * dt
      const t = 1 - s.age / s.life, k = 9 * t
      put(a, s, s.near, s.near, 0.36, k, k * (0.35 + 0.4 * t), k * 0.45 * t * t)
      return true
    })

    // Eyes and sensors hold light briefly, which also keeps restrikes from strobing the room.
    glow = Math.max(level, glow * Math.exp(-dt / 0.11))
    const hold = level > 0 ? Math.min(1.6, glow / Math.max(level, 0.05)) : 0
    if (sources.length) remembered = sources
    const use = sources.length ? sources : remembered, gain = sources.length ? hold : glow / Math.max(0.05, use.reduce((s, l) => s + l.w, 0) / 90)
    if (glow > 0.01) for (const s of use.slice(0, LIGHTS)) lamps.push(s.x, height - s.y, s.z, s.w * Math.min(gain, 1.6) * 135)
    // Flash limiter (WCAG 2.3.1): the wires may flicker, being hair-thin, but the light they throw
    // over the photo may surge only every FLASH_GAP. In between it can only settle.
    const wanted = lamps.reduce((sum, v, i) => i % 4 === 3 ? sum + v : sum, 0)
    if (wanted > light) {
      if (now - surge >= FLASH_GAP) surge = now
      if (now - surge < 70) light = wanted
    } else light = wanted + (light - wanted) * Math.exp(-dt / 0.3)
    if (wanted > 0) for (let i = 3; i < lamps.length; i += 4) lamps[i] *= light / wanted
    // Auto-exposure: a bright photo has to stop down before an arc can look bright in it.
    // The room only really dims for a hold; a tap barely disturbs it.
    const mood = hand ? Math.min(1, 0.35 + (now - hand.since) / 900) : 0.45
    const stop = hand || level > 0.05 ? 1 - mood * (0.1 + brightness * 1.1) * Math.min(1, 0.55 + glow * 0.4) : 1
    exposure += (Math.max(0.34, stop) - exposure) * (1 - Math.exp(-dt / (stop < exposure ? 0.05 : 0.35)))
    const busy = count > 0 || glow > 0.01 || exposure < 0.995 || hand || cracks.length > 0
    fade = busy ? 1 : Math.max(0, fade - dt / 0.12)
    view!.render(data, count, lamps, exposure, fade)
    listen?.({ level: hand ? level : level * 0.5 })
    if (busy || fade > 0) frame = requestAnimationFrame(tick)
  }
  let remembered: { x: number; y: number; z: number; w: number }[] = []
  const wake = () => { if (!frame && ready) { last = performance.now(); frame = requestAnimationFrame(tick) } }

  img.addEventListener('load', size)
  fetch(photo.dataset.scene).then(r => r.blob()).then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then(b => { map = b; size() }).catch(() => {}) // without the map it is simply a photo
  const observer = new ResizeObserver(size); observer.observe(photo)

  const point = (e: PointerEvent) => { const r = photo.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  photo.addEventListener('pointerdown', e => {
    if (!ready || e.button !== 0) return
    hand = { ...point(e), since: performance.now(), pointer: e.pointerId, path: Math.random() * 1e9 | 0, moved: 0 }; wait = 0
    photo.setPointerCapture(e.pointerId); wake()
  })
  photo.addEventListener('pointermove', e => {
    const p = point(e)
    if (hand) {
      if (hand.pointer !== e.pointerId) return
      const dx = p.x - hand.x, dy = p.y - hand.y
      hand.x = Math.max(0, Math.min(width, p.x)); hand.y = Math.max(0, Math.min(height, p.y))
      // The terminal has moved: channels rooted at the old spot starve, and new ones take over.
      for (const arc of arcs) arc.life -= Math.hypot(dx, dy) * 0.006
      if ((hand.moved += Math.hypot(dx, dy)) > 40) { hand.moved = 0; hand.since += (performance.now() - hand.since) * 0.12 }
    } else if (ready && e.pointerType === 'mouse' && e.timeStamp > tease) {
      // Static: brush past metal and it bites.
      const c = Math.floor(p.y / CELL) * cols + Math.floor(p.x / CELL)
      if (scene[c * 4] > 170 && strike(p.x, p.y, 0.4, 34, 1, 3, Math.random() * 1e9 | 0)) { arcs.at(-1)!.life = 0.03; tease = e.timeStamp + 500 + Math.random() * 1500; wake() }
    }
  })
  const release = (e?: PointerEvent) => {
    if (!hand || (e && e.pointerId !== hand.pointer)) return
    const id = hand.pointer, { x, y, path, since } = hand; hand = null
    if (e?.type === 'pointerup' && performance.now() - since < 300) { cracks.push({ x, y, path, at: performance.now(), stroke: 0, press: Math.max(0, Math.min(1, (performance.now() - since - 90) / 210)) }); if (cracks.length > 3) cracks.shift(); wake() }
    if (photo.hasPointerCapture(id)) photo.releasePointerCapture(id)
  }
  photo.addEventListener('pointerup', release); photo.addEventListener('pointercancel', release); photo.addEventListener('lostpointercapture', release)
  photo.addEventListener('contextmenu', e => { if (hand) e.preventDefault() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') release() })
}
