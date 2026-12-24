// WebGL2 plumbing for the arcs: HDR wires, shadowed scene light, lens glare, composite.
import { COMPOSITE, DOWN, FULLSCREEN, LIGHT, LIGHTS, SURFACE, UP, WIRE_FRAGMENT, WIRE_VERTEX } from './shaders.ts'

interface Target { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }
interface Program { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }
export const FLOATS = 13
const LEVELS = 6

export class ArcView {
  private gl: WebGL2RenderingContext
  private programs!: Record<'wire' | 'surface' | 'light' | 'down' | 'up' | 'composite', Program>
  private buffer!: WebGLBuffer
  private wireArray!: WebGLVertexArrayObject
  private blank!: WebGLVertexArrayObject
  private photo: WebGLTexture | null = null
  private surface: Target | null = null
  private wires: Target | null = null
  private light: Target | null = null
  private downs: Target[] = []
  private ups: Target[] = []
  private css = [1, 1]
  readonly canvas: HTMLCanvasElement

  static create(canvas: HTMLCanvasElement, restored: () => void) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true })
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null
    try { return new ArcView(canvas, gl, restored) } catch (error) { console.warn(error); return null }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, restored: () => void) {
    this.canvas = canvas; this.gl = gl; this.build()
    canvas.addEventListener('webglcontextlost', e => e.preventDefault())
    canvas.addEventListener('webglcontextrestored', () => {
      gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_color_buffer_half_float')
      this.photo = this.surface = this.wires = this.light = null; this.downs = []; this.ups = []
      this.build(); restored()
    })
  }

  private build() {
    const gl = this.gl
    this.programs = { wire: this.compile(WIRE_VERTEX, WIRE_FRAGMENT), surface: this.compile(FULLSCREEN, SURFACE), light: this.compile(FULLSCREEN, LIGHT),
      down: this.compile(FULLSCREEN, DOWN), up: this.compile(FULLSCREEN, UP), composite: this.compile(FULLSCREEN, COMPOSITE) }
    this.blank = gl.createVertexArray()!; this.wireArray = gl.createVertexArray()!; this.buffer = gl.createBuffer()!
    gl.bindVertexArray(this.wireArray); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    let offset = 0;
    [4, 4, 4, 1].forEach((n, i) => {
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, FLOATS * 4, offset); gl.vertexAttribDivisor(i, 1); offset += n * 4
    })
  }

  private compile(vertex: string, fragment: string): Program {
    const gl = this.gl, program = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? 'link')
    const cache = new Map<string, WebGLUniformLocation | null>()
    return { program, at: name => { if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name)); return cache.get(name)! } }
  }

  private sampling() {
    const gl = this.gl
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
  }

  private target(width: number, height: number): Target {
    const gl = this.gl, texture = gl.createTexture()!, buffer = gl.createFramebuffer()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null); this.sampling()
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { texture, buffer, width, height }
  }

  load(photo: HTMLCanvasElement, scene: ImageData, cssWidth: number, cssHeight: number) {
    const gl = this.gl, { width, height } = this.canvas
    for (const t of [this.wires, this.light, this.surface, ...this.downs, ...this.ups]) if (t) { gl.deleteTexture(t.texture); gl.deleteFramebuffer(t.buffer) }
    if (this.photo) gl.deleteTexture(this.photo)
    this.css = [cssWidth, cssHeight]
    this.wires = this.target(width, height)
    this.light = this.target(Math.round(cssWidth), Math.round(cssHeight))
    const size = (v: number, k: number) => Math.max(2, Math.round(v / 2 ** (k + 1)))
    this.downs = Array.from({ length: LEVELS }, (_, k) => this.target(size(cssWidth, k), size(cssHeight, k)))
    this.ups = Array.from({ length: LEVELS - 1 }, (_, k) => this.target(size(cssWidth, k), size(cssHeight, k)))
    const upload = (source: HTMLCanvasElement | ImageData) => {
      const t = gl.createTexture()!
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source as HTMLCanvasElement); this.sampling()
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); return t
    }
    this.photo = upload(photo)
    const raw = upload(scene)
    this.surface = this.target(scene.width, scene.height)
    this.pass('surface', this.surface, { scene: raw }, { texel: [1 / scene.width, 1 / scene.height] }); gl.deleteTexture(raw)
  }

  private pass(name: keyof ArcView['programs'], target: Target | null, textures: Record<string, WebGLTexture>, values: Record<string, number | number[]>) {
    const gl = this.gl, p = this.programs[name]
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.buffer ?? null)
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height)
    gl.useProgram(p.program); gl.disable(gl.BLEND); gl.bindVertexArray(this.blank)
    this.bind(p, textures)
    for (const [k, v] of Object.entries(values)) {
      if (typeof v === 'number') gl.uniform1f(p.at(k), v)
      else if (v.length === 2) gl.uniform2f(p.at(k), v[0], v[1])
      else gl.uniform4fv(p.at(k), v)
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private bind(p: Program, textures: Record<string, WebGLTexture>) {
    const gl = this.gl
    Object.entries(textures).forEach(([k, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.at(k), i) })
    gl.activeTexture(gl.TEXTURE0)
  }

  // Wires are in canvas pixels; lamps are x, y (from the bottom), nearness, power, in CSS pixels.
  render(data: Float32Array, count: number, lamps: number[], exposure: number, fade: number) {
    const gl = this.gl
    if (gl.isContextLost() || !this.photo || !this.surface || !this.wires || !this.light) return
    const surface = this.surface.texture, seed = Math.random()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.wires.buffer); gl.viewport(0, 0, this.wires.width, this.wires.height)
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    if (count) {
      const p = this.programs.wire
      gl.useProgram(p.program); gl.uniform2f(p.at('size'), this.wires.width, this.wires.height); this.bind(p, { surface })
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(this.wireArray); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * FLOATS), gl.STREAM_DRAW)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
    }
    while (lamps.length < LIGHTS * 4) lamps.push(0)
    this.pass('light', this.light, { surface, photo: this.photo }, { css: this.css, 'lamps[0]': lamps, seed })
    let source = this.wires
    for (const level of this.downs) { this.pass('down', level, { source: source.texture }, { texel: [0.5 / level.width, 0.5 / level.height] }); source = level }
    let coarse = this.downs[LEVELS - 1]
    for (let k = LEVELS - 2; k >= 0; k--) {
      this.pass('up', this.ups[k], { source: this.downs[k].texture, coarse: coarse.texture }, { texel: [1 / coarse.width, 1 / coarse.height] }); coarse = this.ups[k]
    }
    this.pass('composite', null, { photo: this.photo, wires: this.wires.texture, light: this.light.texture, glare: this.ups[0].texture },
      { css: this.css, exposure, fade, seed })
  }
}
