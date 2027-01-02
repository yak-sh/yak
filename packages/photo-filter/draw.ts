/**
 * Photo filters drawn in a browser. A filter is drawn by a WebGL2 fragment
 * shader computing what `shade` computes on the CPU; where a browser has no
 * WebGL2, or loses it and can't get it back, `shade` draws the same pixels.
 * One WebGL context serves every canvas on the page, so a gallery of a
 * hundred filtered photos holds one context, not a hundred.
 *
 * - {@link paint} draws a picture through a filter onto a canvas of its own.
 * - {@link live} paints a playing video every frame: a camera's preview.
 * - {@link decode} reads a photo's bytes the right way up.
 * - {@link bake} makes the filtered copy a download or an export needs.
 * - {@link snap} takes a video's current frame, unfiltered: the original of
 *   a photo taken from a camera's preview.
 *
 * A picture drawn from another origin without CORS taints its canvas, and
 * neither WebGL nor `shade` can read it; a yaks app's own uploads are served
 * from its origin.
 * @module
 */
import {
  type Filter,
  fit,
  identity,
  type PhotoFilter,
  shade,
  type Uniforms,
  uniforms,
} from './mod.ts'

/** What a filter is drawn from: a decoded photo, an image, a video's
 * current frame or another canvas. */
export type Picture =
  | ImageBitmap
  | HTMLImageElement
  | HTMLVideoElement
  | HTMLCanvasElement
  | OffscreenCanvas

/** A canvas a painter draws on. */
export type Surface = HTMLCanvasElement | OffscreenCanvas

/** How a picture is painted: the longest side it is drawn at in device
 * pixels, and the filters a setting's name is read from. */
export type Options = { side?: number; filters?: Filter[] }

/** How a filtered copy is encoded. */
export type Encoding = { type?: string; quality?: number }

/** What a painter offers: see the module's description. */
export type Painter = {
  paint: (
    canvas: Surface,
    picture: Picture,
    setting?: PhotoFilter | null,
    options?: Options,
  ) => void
  live: (
    canvas: Surface,
    video: HTMLVideoElement,
    setting: () => PhotoFilter | null | undefined,
    options?: Options,
  ) => () => void
  bake: (
    src: Blob | string,
    setting?: PhotoFilter | null,
    options?: Options & Encoding,
  ) => Promise<Blob>
  snap: (video: HTMLVideoElement, encoding?: Encoding) => Promise<Blob>
}

/** The most pixels a canvas holds on every browser: iOS Safari refuses a
 * larger one. A filtered copy of a larger photo is scaled down to it; the
 * original upload keeps every pixel. */
export let PIXELS = 4096 * 4096

let VERTEX = `#version 300 es
in vec2 at;
out vec2 uv;
void main() {
  uv = at;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`

// shade.ts's arithmetic: the matrix, then the vignette's falloff.
let FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform mat3 tint;
uniform vec3 lift;
uniform float vignette;
in vec2 uv;
out vec4 color;
void main() {
  vec4 c = texture(picture, vec2(uv.x, 1.0 - uv.y));
  float light = 1.0 - vignette * smoothstep(0.35, 1.0, length(uv - 0.5) * 1.41421356);
  color = vec4(clamp((tint * c.rgb + lift) * light, 0.0, 1.0), c.a);
}`

type Gl = {
  canvas: Surface
  side: number
  lost: () => boolean
  draw: (from: Surface, u: Uniforms) => void
}
type Flat = CanvasRenderingContext2D

let compiled = (gl: WebGL2RenderingContext, type: number, source: string) => {
  let s = gl.createShader(type)!
  gl.shaderSource(s, source)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) ?? 'The filter shader failed')
  }
  return s
}

// The filter shader on a canvas of its own, or undefined without WebGL2.
let webgl = (canvas: Surface): Gl | undefined => {
  let gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
  })
  if (!gl) return
  let p = gl.createProgram()!
  gl.attachShader(p, compiled(gl, gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(p, compiled(gl, gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) ?? 'The filter shader failed')
  }
  gl.useProgram(p)
  // One triangle covering the canvas.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 2, 0, 0, 2]),
    gl.STATIC_DRAW,
  )
  let at = gl.getAttribLocation(p, 'at')
  gl.enableVertexAttribArray(at)
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
  // The picture is drawn at the canvas's own size: a texel a pixel.
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  for (
    let [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]
  ) gl.texParameteri(gl.TEXTURE_2D, key, value)
  let [tint, lift, vignette] = ['tint', 'lift', 'vignette'].map((name) =>
    gl.getUniformLocation(p, name)
  )
  return {
    canvas,
    side: Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      ...gl.getParameter(gl.MAX_VIEWPORT_DIMS),
    ),
    lost: () => gl.isContextLost(),
    draw: (from, { matrix: m, vignette: v }) => {
      let { width, height } = from
      if (canvas.width != width) canvas.width = width
      if (canvas.height != height) canvas.height = height
      gl.viewport(0, 0, width, height)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        from as TexImageSource,
      )
      // GLSL reads a mat3 a column at a time.
      gl.uniformMatrix3fv(
        tint,
        false,
        [0, 1, 2].flatMap((c) => [m[c], m[4 + c], m[8 + c]]),
      )
      gl.uniform3f(lift, m[3], m[7], m[11])
      gl.uniform1f(vignette, v)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}

let measure = (p: Picture): [number, number] =>
  'videoWidth' in p
    ? [p.videoWidth, p.videoHeight]
    : 'naturalWidth' in p
    ? [p.naturalWidth, p.naturalHeight]
    : [p.width, p.height]

// The longest side that fills a canvas's displayed width in device pixels,
// or the picture's own when the canvas isn't on a page.
let shown = (canvas: Surface, w: number, h: number) => {
  let width = 'clientWidth' in canvas ? canvas.clientWidth : 0
  return width
    ? Math.max(w, h) * width * (globalThis.devicePixelRatio || 1) / w
    : Math.max(w, h)
}

let plain = ({ matrix, vignette }: Uniforms) =>
  !vignette && matrix.every((n, i) => n == identity[i])

let encode = (canvas: Surface, type: string, quality: number) =>
  'convertToBlob' in canvas
    ? canvas.convertToBlob({ type, quality })
    : new Promise<Blob>((done, fail) =>
      canvas.toBlob(
        (b) => b ? done(b) : fail(new Error("The photo couldn't be encoded")),
        type,
        quality,
      )
    )

/** A photo's bytes decoded the right way up, as its camera held it: from a
 * Blob, or from the address it is served at (`./api/blob/<eid>`). */
export let decode = async (src: Blob | string): Promise<ImageBitmap> => {
  let blob = src
  if (typeof src == 'string') {
    let answer = await fetch(src)
    if (!answer.ok) throw new Error(`${src} answered ${answer.status}`)
    blob = await answer.blob()
  }
  return await createImageBitmap(blob as Blob, {
    imageOrientation: 'from-image',
  })
}

/** A painter making the canvases it draws on with `make`: a page's own
 * canvases for {@link paint} and the rest, an `OffscreenCanvas` in a
 * worker, a stand-in in a test. */
export let painter = (make: () => Surface): Painter => {
  let gpu: Gl | undefined
  let none = false
  // The shared context, made again once lost; none, once it can't be.
  let held = () => {
    if (none || (gpu && !gpu.lost())) return gpu
    try {
      gpu = webgl(make())
    } catch {
      gpu = undefined
    }
    none = !gpu
    return gpu
  }

  let paint: Painter['paint'] = (canvas, picture, setting, options = {}) => {
    let [w, h] = measure(picture)
    if (!w || !h) return
    let u = uniforms(setting, options.filters)
    let same = plain(u)
    let gl = same ? undefined : held()
    let { width, height } = fit(w, h, {
      side: Math.min(options.side ?? shown(canvas, w, h), gl?.side ?? Infinity),
      pixels: PIXELS,
    })
    if (canvas.width != width) canvas.width = width
    if (canvas.height != height) canvas.height = height
    let flat = canvas.getContext('2d') as Flat
    flat.globalCompositeOperation = 'copy'
    flat.imageSmoothingQuality = 'high'
    flat.drawImage(picture, 0, 0, width, height)
    if (same) return
    // A context lost while drawing drew nothing: the canvas still holds the
    // picture, and the CPU filters it this time.
    if (gl) gl.draw(canvas, u)
    if (gl && !gl.lost()) return flat.drawImage(gl.canvas, 0, 0)
    let image = flat.getImageData(0, 0, width, height)
    shade(image.data, width, height, u)
    flat.putImageData(image, 0, 0)
  }

  let live: Painter['live'] = (canvas, video, setting, options) => {
    let on = true
    let frame = () => {
      if (!on) return
      if (video.readyState >= 2) paint(canvas, video, setting(), options)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return () => void (on = false)
  }

  let bake: Painter['bake'] = async (src, setting, options = {}) => {
    let { type = 'image/jpeg', quality = 0.92, ...rest } = options
    let photo = await decode(src)
    try {
      let canvas = make()
      paint(canvas, photo, setting, { side: Infinity, ...rest })
      return await encode(canvas, type, quality)
    } finally {
      photo.close()
    }
  }

  let snap: Painter['snap'] = (video, encoding = {}) => {
    let canvas = make()
    paint(canvas, video, null, { side: Infinity })
    return encode(
      canvas,
      encoding.type ?? 'image/jpeg',
      encoding.quality ?? 0.95,
    )
  }

  return { paint, live, bake, snap }
}

let page = painter(() =>
  typeof document == 'object'
    ? document.createElement('canvas')
    : new OffscreenCanvas!(1, 1)
)

/** A picture through a filter, onto a canvas of its own (one holding no
 * WebGL context), drawn at the canvas's displayed width in device pixels
 * unless `side` says otherwise. No setting draws it as it is. A picture
 * that isn't loaded yet draws nothing. */
export let paint: Painter['paint'] = page.paint

/** A playing video painted through a filter every frame, reading the setting
 * each frame so a choice shows at once. Answers the function that stops it. */
export let live: Painter['live'] = page.live

/** The filtered copy of a photo, for a download or an export: decoded the
 * right way up, drawn at full size up to {@link PIXELS} and the browser's
 * largest texture, and encoded (a JPEG at 0.92 unless `type` and `quality`
 * say otherwise). Encoding leaves out the original's embedded metadata. */
export let bake: Painter['bake'] = page.bake

/** A video's current frame, unfiltered, at the size the camera sends it, as
 * a JPEG at 0.95: the original to upload for a photo taken from a live
 * preview, with its filter kept beside it as a setting. */
export let snap: Painter['snap'] = page.snap
