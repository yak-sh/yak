import { encode as enpng } from 'fast-png'
import jpeg from 'jpeg-js'
import { decoded } from './artwork.ts'
import {
  finish,
  geometry,
  GUTTER,
  paper,
  type Product,
  shown,
} from './layout.ts'

/** An image as rows of RGBA bytes. */
export type Raster = { width: number; height: number; data: Uint8Array }

/** How the book is shot: standing three-quarter, or lying on its back. */
export type View = 'standing' | 'lying'

/** The picture's shape: square, or 4:5 portrait for feeds. */
export type Frame = 'square' | 'portrait'

export let views: View[] = ['standing', 'lying']
export let frames: Record<Frame, number> = { square: 1, portrait: 5 / 4 }

export type Shot = {
  product: Product
  pages: number
  view?: View
  frame?: Frame
  /** The picture's width in pixels; its height follows the frame. */
  width?: number
  /** A lit backdrop of this colour, RGB, behind the book. Without one the
   * picture is transparent: only the book and its shadow have pixels, the
   * shadow as partial alpha over whatever it is laid on. */
  backdrop?: V3
}

type V3 = [number, number, number]
/** A surface's colour at (u, v) on its face, or nothing where it has none. */
type Paint = (u: number, v: number) => V3 | undefined
/** A flat rectangle of the book: corner `o`, edges `u` and `v`, outward `n`. */
type Face = { o: V3; u: V3; v: V3; n: V3; paint: Paint; gloss: number }

let add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
let sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
let mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
let dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
let cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
let unit = (a: V3): V3 => mul(a, 1 / Math.hypot(...a))
let clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi)
/** A fixed pseudo-random number in [0, 1) for an integer. */
let hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

let face = (
  o: V3,
  u: V3,
  v: V3,
  out: V3,
  paint: Paint,
  gloss = 0,
): Face => {
  let n = unit(cross(u, v))
  return { o, u, v, n: dot(n, out) < 0 ? mul(n, -1) : n, paint, gloss }
}

/** The raster's colour at `rect` (x0, y0, x1, y1 in its pixels) mapped onto
 * the unit square, sampled bilinearly. */
let texture = (img: Raster, [x0, y0, x1, y1]: number[]): Paint => (u, v) => {
  let { width, height, data } = img
  let x = clamp(x0 + (x1 - x0) * u - .5, 0, width - 1.001)
  let y = clamp(y0 + (y1 - y0) * v - .5, 0, height - 1.001)
  let i = x | 0, j = y | 0, fx = x - i, fy = y - j
  let a = (j * width + i) * 4, b = a + 4, c = a + width * 4, d = c + 4
  let at = (k: number) =>
    (data[a + k] * (1 - fx) + data[b + k] * fx) * (1 - fy) +
    (data[c + k] * (1 - fx) + data[d + k] * fx) * fy
  return [at(0), at(1), at(2)]
}

let tint =
  (paint: Paint, by: (u: number, v: number) => number): Paint => (u, v) => {
    let c = paint(u, v)
    return c && mul(c, by(u, v))
  }

/** Each stock's page colour, RGB: coated white is the brightest. */
let stocks: Record<string, V3> = {
  coated: [250, 249, 245],
  coated70: [250, 249, 245],
  white: [247, 244, 236],
  cream: [240, 230, 208],
}

/** Page edges of colour `c`: one sheet per line across the block's
 * thickness `t`. */
let leaves = (c: V3, sheets: number, across: 'u' | 'v'): Paint => (u, v) => {
  let t = across == 'u' ? u : v
  let tone = .9 + .06 * hash(Math.floor(t * sheets)) -
    .1 * Math.exp(-Math.min(t, 1 - t) * 40)
  return mul(c, tone)
}

let plain = (c: V3): Paint => () => c
let endpaper = plain([246, 243, 236])
let steel = plain([176, 178, 184])

/** How each binding is built, in pt: the boards' overhang past the pages,
 * the cover's thickness, a casewrap's hinge groove from the spine, and
 * whether the spine is a fold. A casewrap's spine is its page block and two
 * boards, so its boards are as thick as the spine left over. */
let bindings = {
  casewrap: { over: 9, board: 6.5, hinge: 18, fold: false },
  perfect: { over: 0, board: 1, hinge: 0, fold: false },
  saddle: { over: 0, board: .6, hinge: 0, fold: true },
  // A dust jacket hides the hinge; a coil book's covers stand apart, drawn
  // here as a stapled booklet's until the coil is modelled.
  linen: { over: 9, board: 6.5, hinge: 0, fold: false },
  coil: { over: 0, board: 1, hinge: 0, fold: true },
}

/** How much sheen each laminate catches. */
let sheen: Record<string, number> = { gloss: .5, matte: .06 }

/** A hinge groove pressed into a hardcover's board `hinge` pt from the spine:
 * a shadowed channel with a lit lip beside it. */
let groove = (hinge: number, width: number) => (u: number) => {
  let x = u * width - hinge
  if (!hinge || Math.abs(x) > 16) return 1
  return 1 - .3 * Math.exp(-((x / 2.4) ** 2)) +
    .08 * Math.exp(-(((x - 4) / 3) ** 2))
}

/** A rectangle on the wrap in pt: x0, y0, x1, y1. */
export type Cut = [number, number, number, number]

/** Where the book's printed surfaces are cut from the wrap of `product`
 * around `pages` pages, in pt: each board's face, from its spine fold out to
 * its overhang, and the spine between them, a folded book's half round
 * included. Everything outside wraps out of sight. */
export let panels = (
  product: Product,
  pages: number,
): { back: Cut; spine: Cut; front: Cut } => {
  let g = geometry(product, pages), { over, fold } = bindings[product.binding]
  let w = product.width,
    top = g.edge - over,
    bottom = g.edge + product.height + over
  let mid = g.back + w, arc = Math.PI * thickness(product, pages) / 2
  return {
    back: [g.back - over, top, mid, bottom],
    spine: fold
      ? [mid - arc / 2, top, mid + arc / 2, bottom]
      : [mid, top, g.front, bottom],
    front: [g.front, top, g.front + w + over, bottom],
  }
}

/** The book's thickness in pt: a bound book's spine, or a folded book's
 * sheets. */
let thickness = (product: Product, pages: number) =>
  bindings[product.binding].fold
    ? Math.max(2, pages / product.ppi * 72)
    : geometry(product, pages).spine

/** The book as faces in pt, its spine along x = 0, standing on y = 0, its
 * back cover at z = 0 and its front at z = its thickness. Every printed surface is cut
 * from the wrap where `panels` says, so it shows what the printer will print. */
let book = (wrap: Raster, product: Product, pages: number) => {
  let g = geometry(product, pages)
  let kind = bindings[product.binding]
  let { over, board: b } = kind
  let gloss = sheen[finish(product)], stock = stocks[paper(product)]
  let w = product.width, h = product.height
  let W = w + over, H = h + 2 * over
  let T = thickness(product, pages)
  let kx = wrap.width / g.width, ky = wrap.height / g.height
  let { back, spine, front } = panels(product, pages)
  let [, top, , bottom] = front
  let cut = (x0: number, y0: number, x1: number, y1: number) =>
    texture(wrap, [x0 * kx, y0 * ky, x1 * kx, y1 * ky])
  let hinge = groove(kind.hinge, W)
  let faces: Face[] = []

  // Each cover board: its printed face, the edges the wrap turns over, and
  // its inside. `at` is where a point `x` pt from the spine sits on the wrap.
  for (let side of [1, -1]) {
    let at = (x: number) => side > 0 ? front[0] + x : back[2] - x
    let z = side > 0 ? T : 0, inward: V3 = [0, 0, -side * b]
    let across: V3 = [W, 0, 0], down: V3 = [0, -H, 0]
    faces.push(
      face(
        [0, H, z],
        across,
        down,
        [0, 0, side],
        tint(cut(at(0), top, at(W), bottom), hinge),
        gloss,
      ),
      face(
        [0, H, z],
        across,
        inward,
        [0, 1, 0],
        cut(at(0), top, at(W), top - b),
      ),
      face(
        [0, 0, z],
        across,
        inward,
        [0, -1, 0],
        cut(at(0), bottom, at(W), bottom + b),
      ),
      face(
        [W, H, z],
        inward,
        down,
        [1, 0, 0],
        cut(at(W), top, at(W + b), bottom),
      ),
      face(add([0, H, z], inward), across, down, [0, 0, -side], endpaper),
    )
  }

  // The spine: flat for a bound book, a half round for a folded one.
  let r = kind.fold ? T / 2 : 0
  if (kind.fold) {
    let arc = spine[2] - spine[0], n = 12
    let point = (i: number): V3 => {
      let a = Math.PI * i / n
      return [-r * Math.sin(a), H, r * (1 - Math.cos(a))]
    }
    for (let i = 0; i < n; i++) {
      let a = Math.PI * (i + .5) / n
      faces.push(
        face(
          point(i),
          sub(point(i + 1), point(i)),
          [0, -H, 0],
          [-Math.sin(a), 0, -Math.cos(a)],
          cut(
            spine[0] + arc * i / n,
            top,
            spine[0] + arc * (i + 1) / n,
            bottom,
          ),
          gloss,
        ),
      )
    }
    for (let y of [H * .25, H * .75]) {
      faces.push(
        face(
          [-r - .4, y + 18, r - 1],
          [0, 0, 2],
          [0, -36, 0],
          [-1, 0, 0],
          steel,
          .9,
        ),
      )
    }
  } else {
    faces.push(
      face(
        [0, H, 0],
        [0, 0, T],
        [0, -H, 0],
        [-1, 0, 0],
        cut(...spine),
        gloss,
      ),
    )
  }

  // The page block, between the boards and inside their overhang. A folded
  // book's block runs into the fold's half round.
  let sheets = Math.max(1, Math.round(pages / (kind.fold ? 4 : 2)))
  let depth = T - 2 * b,
    inside = (u: number, v: number) => {
      let x = -r + u * (w + r), z = b + v * depth - T / 2
      return x >= 0 || x * x + z * z <= r * r
    }
  let block = leaves(stock, sheets, 'v')
  let rounded: Paint = (u, v) => inside(u, v) ? block(u, v) : undefined
  for (let [y, n] of [[over + h, 1], [over, -1]]) {
    faces.push(
      face([-r, y, b], [w + r, 0, 0], [0, 0, depth], [0, n, 0], rounded),
    )
  }
  faces.push(
    face(
      [w, over + h, b],
      [0, 0, depth],
      [0, -h, 0],
      [1, 0, 0],
      leaves(stock, sheets, 'u'),
    ),
  )
  return { faces, size: [W, H, T] as V3, scale: kx }
}

/** Where each view puts the book and the camera, in pt around the book. */
let stage = (view: View, [W, H, T]: V3) => {
  let reach = Math.max(W, H)
  let at = (az: number, el: number, d: number): V3 => {
    let a = az * Math.PI / 180, e = el * Math.PI / 180
    return [
      d * Math.sin(a) * Math.cos(e),
      d * Math.sin(e),
      d * Math.cos(a) * Math.cos(e),
    ]
  }
  if (view == 'lying') {
    let place = ([x, y, z]: V3): V3 => [x - W / 2, z, H / 2 - y]
    let target: V3 = [0, T / 2, 0]
    return {
      place,
      turn: ([x, y, z]: V3): V3 => [x, z, -y],
      target,
      eye: add(target, at(-28, 46, 3.4 * reach)),
      light: add(target, mul([.7, 1.9, .5], reach)),
    }
  }
  let target: V3 = [0, H / 2, 0]
  return {
    place: ([x, y, z]: V3): V3 => [x - W / 2, y, z - T / 2],
    turn: (n: V3) => n,
    target,
    eye: add(target, at(-40, 10, 3.4 * reach)),
    light: add(target, mul([.5, 2.4, 1.6], reach)),
  }
}

/** The convex hull of points, counter-clockwise. */
let hull = (points: [number, number][]) => {
  let p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let turn = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  let half = (list: [number, number][]) =>
    list.reduce<[number, number][]>((h, q) => {
      while (h.length >= 2 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) {
        h.pop()
      }
      return (h.push(q), h)
    }, [])
  let lower = half(p), upper = half([...p].reverse())
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** A convex polygon filled into a coverage mask. */
let fill = (poly: [number, number][], width: number, height: number) => {
  let mask = new Float32Array(width * height)
  let xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1])
  let x0 = clamp(Math.floor(Math.min(...xs)), 0, width)
  let x1 = clamp(Math.ceil(Math.max(...xs)), 0, width)
  let y0 = clamp(Math.floor(Math.min(...ys)), 0, height)
  let y1 = clamp(Math.ceil(Math.max(...ys)), 0, height)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let ok = poly.every((a, i) => {
        let b = poly[(i + 1) % poly.length]
        return (b[0] - a[0]) * (y + .5 - a[1]) -
            (b[1] - a[1]) * (x + .5 - a[0]) >= 0
      })
      if (ok) mask[y * width + x] = 1
    }
  }
  return mask
}

/** A mask softened by three box blurs of radius `r`, close to a Gaussian. */
let soften = (mask: Float32Array, width: number, height: number, r: number) => {
  r = Math.max(1, Math.round(r))
  let pass = (
    src: Float32Array,
    n: number,
    stride: number,
    lines: number,
    step: number,
  ) => {
    let out = new Float32Array(src.length)
    for (let l = 0; l < lines; l++) {
      let base = l * step, sum = 0
      for (let i = -r; i <= r; i++) {
        sum += src[base + clamp(i, 0, n - 1) * stride]
      }
      for (let i = 0; i < n; i++) {
        out[base + i * stride] = sum / (2 * r + 1)
        sum += src[base + clamp(i + r + 1, 0, n - 1) * stride] -
          src[base + clamp(i - r, 0, n - 1) * stride]
      }
    }
    return out
  }
  for (let k = 0; k < 3; k++) {
    mask = pass(mask, width, 1, height, width)
    mask = pass(mask, height, width, width, 1)
  }
  return mask
}

/** A raster shrunk by a whole factor, each pixel the mean of its block. */
let shrink = (img: Raster, n: number): Raster => {
  if (n < 2) return img
  let width = Math.floor(img.width / n), height = Math.floor(img.height / n)
  let data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 4; k++) {
        let sum = 0
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            sum += img.data[((y * n + j) * img.width + x * n + i) * 4 + k]
          }
        }
        data[(y * width + x) * 4 + k] = sum / (n * n)
      }
    }
  }
  return { width, height, data }
}

/** Samples per pixel along each side, for smooth edges. */
let SS = 3

/// mirror(-2, 5) -> 1
/// mirror(6, 5) -> 3
/** Index `i` folded back into [0, n) at each edge, as a mirror would. */
export let mirror = (i: number, n: number): number => {
  let k = ((i % (2 * n)) + 2 * n) % (2 * n)
  return k < n ? k : 2 * n - 1 - k
}

/** The whole sheet of a wrap of `product` around `pages` pages: art drawn
 * for what the book shows (`shown`) fills it and is reflected over the folds
 * to the sheet's edges; art shaped like the whole sheet is that already. */
export let sheet = (art: Raster, product: Product, pages: number): Raster => {
  let g = geometry(product, pages), area = shown(product, pages)
  let shape = (w: number, h: number) =>
    Math.abs(Math.log(art.width / art.height * h / w))
  if (shape(g.width, g.height) <= shape(area.width, area.height)) return art
  // Pixels per pt: the art covers the area, its excess cropped evenly.
  let k = Math.max(art.width / area.width, art.height / area.height)
  let ox = area.x * k - (art.width - area.width * k) / 2
  let oy = area.y * k - (art.height - area.height * k) / 2
  let width = Math.round(g.width * k), height = Math.round(g.height * k)
  let data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    let sy = mirror(Math.floor(y - oy), art.height)
    for (let x = 0; x < width; x++) {
      let i = (sy * art.width + mirror(Math.floor(x - ox), art.width)) * 4
      data.set(art.data.subarray(i, i + 4), (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

/** A photograph-like picture of the book printed from `wrap`, the cover of
 * `shot.product` around `shot.pages` pages as `sheet` reads it, on a
 * transparent ground unless the shot asks for a backdrop. The same wrap and
 * shot give the same pixels every time; no image model is involved. */
export let mockup = (wrap: Raster, shot: Shot): Raster => {
  let { product, pages, view = 'standing', frame = 'square' } = shot
  wrap = sheet(wrap, product, pages)
  let width = Math.round(shot.width ?? 1080)
  let height = Math.round(width * frames[frame])
  let bg = shot.backdrop
  let first = book(wrap, product, pages)
  let { place, turn, target, eye, light } = stage(view, first.size)
  let f = unit(sub(target, eye))
  let right = unit(cross(f, [0, 1, 0])), up = cross(right, f)
  let project = (p: V3) => {
    let q = sub(p, eye), z = dot(q, f)
    return [dot(q, right) / z, dot(q, up) / z] as [number, number]
  }
  let corners = (
    b: Face,
  ) => [b.o, add(b.o, b.u), add(add(b.o, b.u), b.v), add(b.o, b.v)]
  let flat = first.faces.flatMap(corners).map(place).map(project)
  let xs = flat.map((p) => p[0]), ys = flat.map((p) => p[1])
  let [x0, x1, y0, y1] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ]
  let margin = .13
  let zoom = Math.min(
    width * (1 - 2 * margin) / (x1 - x0),
    height * (1 - 2 * margin) / (y1 - y0),
  )
  let cx = width / 2 - (x0 + x1) / 2 * zoom
  let cy = height / 2 + (y0 + y1) / 2 * zoom
  let screen = (p: V3): [number, number] => {
    let [x, y] = project(p)
    return [cx + x * zoom, cy - y * zoom]
  }

  // Shrink the wrap to about the size it is drawn, so it is not aliased.
  let [W, H, T] = first.size
  let [a, b] = [place([0, H, T]), place([W, H, T])].map(screen)
  let span = Math.hypot(b[0] - a[0], b[1] - a[1])
  let { faces } = book(
    shrink(wrap, Math.floor(first.scale * W / (span * SS))),
    product,
    pages,
  )
  let world = faces.map((b) => ({
    ...b,
    o: place(b.o),
    u: turn(b.u),
    v: turn(b.v),
    n: turn(b.n),
  }))

  // The book, ray cast against its faces at SS×SS samples per pixel.
  let sw = width * SS, sh = height * SS
  let color = new Float32Array(sw * sh * 3)
  let depth = new Float32Array(sw * sh).fill(Infinity)
  for (let b of world) {
    if (dot(b.n, sub(eye, b.o)) <= 0) continue
    let pts = corners(b).map(screen)
    let bx0 = clamp(Math.floor(Math.min(...pts.map((p) => p[0])) * SS), 0, sw)
    let bx1 = clamp(Math.ceil(Math.max(...pts.map((p) => p[0])) * SS), 0, sw)
    let by0 = clamp(Math.floor(Math.min(...pts.map((p) => p[1])) * SS), 0, sh)
    let by1 = clamp(Math.ceil(Math.max(...pts.map((p) => p[1])) * SS), 0, sh)
    // Along the ray through screen point (x, y), d = f + x·right + y·up, the
    // hit's distance and its place on the face are ratios of sums linear in
    // x and y, so each sample costs a few multiplies.
    let along = (a: V3) => [dot(f, a), dot(right, a), dot(up, a)]
    let [nf, nr, nu] = along(b.n),
      [uf, ur, uv] = along(b.u),
      [vf, vr, vu] = along(b.v)
    let eo = sub(eye, b.o), eu = dot(eo, b.u), ev = dot(eo, b.v)
    let uu = dot(b.u, b.u), vv = dot(b.v, b.v), reach = -dot(b.n, eo)
    for (let py = by0; py < by1; py++) {
      let y = (cy - (py + .5) / SS) / zoom
      for (let px = bx0; px < bx1; px++) {
        let x = ((px + .5) / SS - cx) / zoom
        let t = reach / (nf + x * nr + y * nu)
        let i = py * sw + px
        if (!(t > 0) || t >= depth[i]) continue
        let u = (eu + t * (uf + x * ur + y * uv)) / uu
        let v = (ev + t * (vf + x * vr + y * vu)) / vv
        if (u < 0 || u > 1 || v < 0 || v > 1) continue
        let c = b.paint(u, v)
        if (!c) continue
        // Light from a point lamp, half-Lambert so faces turned away keep
        // their colour, and a Blinn sheen on the laminate.
        let dx = f[0] + x * right[0] + y * up[0],
          dy = f[1] + x * right[1] + y * up[1],
          dz = f[2] + x * right[2] + y * up[2]
        let lx = light[0] - eye[0] - dx * t,
          ly = light[1] - eye[1] - dy * t,
          lz = light[2] - eye[2] - dz * t
        let ll = Math.hypot(lx, ly, lz), dd = Math.hypot(dx, dy, dz)
        lx /= ll, ly /= ll, lz /= ll
        let nl = b.n[0] * lx + b.n[1] * ly + b.n[2] * lz
        let k = .34 + .33 * (.5 + .5 * nl) + .45 * Math.max(0, nl)
        let hx = lx - dx / dd, hy = ly - dy / dd, hz = lz - dz / dd
        let nh = (b.n[0] * hx + b.n[1] * hy + b.n[2] * hz) /
          Math.hypot(hx, hy, hz)
        let shine = b.gloss * 200 * Math.max(0, nh) ** 60
        depth[i] = t
        for (let j = 0; j < 3; j++) color[i * 3 + j] = c[j] * k + shine
      }
    }
  }

  // The floor: a soft lit backdrop, the book's cast shadow and its contact,
  // worked out at a quarter of the size since they are soft.
  let mw = Math.ceil(width / 4), mh = Math.ceil(height / 4)
  let small = (p: V3): [number, number] => {
    let [x, y] = screen(p)
    return [x / 4, y / 4]
  }
  let floor = (p: V3) =>
    small(add(light, mul(sub(p, light), light[1] / (light[1] - p[1]))))
  let box = world.flatMap(corners)
  let foot = fill(hull(box.filter((p) => p[1] < .5).map(small)), mw, mh)
  let blur = (mask: Float32Array, r: number) => soften(mask, mw, mh, r * mw)
  let cast = blur(
    fill(hull(box.map((p) => p[1] < .5 ? small(p) : floor(p))), mw, mh),
    .04,
  )
  let near = blur(foot, .004), wide = blur(foot, .03)
  let shadow = (x: number, y: number) => {
    let mx = clamp((x + .5) / 4 - .5, 0, mw - 1.001),
      my = clamp((y + .5) / 4 - .5, 0, mh - 1.001)
    let i = mx | 0, j = my | 0, fx = mx - i, fy = my - j, a = j * mw + i
    let at = (m: Float32Array) =>
      (m[a] * (1 - fx) + m[a + 1] * fx) * (1 - fy) +
      (m[a + mw] * (1 - fx) + m[a + mw + 1] * fx) * fy
    return 1 - .2 * at(cast) - .3 * at(near) - .18 * at(wide)
  }
  // Each pixel: the book's samples over the floor. On a backdrop the floor
  // is lit and shaded; without one it is black at the shadow's strength, so
  // laid over any colour it darkens it as the backdrop's shade would.
  let out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let i = y * width + x
      let sum = [0, 0, 0], hits = 0
      for (let j = 0; j < SS; j++) {
        for (let k = 0; k < SS; k++) {
          let s = (y * SS + j) * sw + x * SS + k
          if (depth[s] == Infinity) continue
          hits++
          for (let c = 0; c < 3; c++) sum[c] += color[s * 3 + c]
        }
      }
      let a = hits / (SS * SS), shade = shadow(x, y)
      if (!bg) {
        let alpha = a + (1 - shade) * (1 - a)
        for (let c = 0; c < 3; c++) {
          out[i * 4 + c] = hits ? clamp(sum[c] / hits * a / alpha, 0, 255) : 0
        }
        out[i * 4 + 3] = clamp(Math.round(alpha * 255), 0, 255)
        continue
      }
      let dx = x / width - .5, dy = (y - height * .42) / width
      let lit = 1.03 - .22 * (dx * dx + dy * dy), grain = (hash(i) - .5) * 4
      for (let c = 0; c < 3; c++) {
        let back = bg[c] * lit * shade
        let front = hits ? sum[c] / hits : 0
        out[i * 4 + c] = clamp(back * (1 - a) + front * a + grain, 0, 255)
      }
      out[i * 4 + 3] = 255
    }
  }
  return { width, height, data: out }
}

/** A PNG's or JPEG's pixels. */
export let raster = async (bytes: Uint8Array): Promise<Raster> => {
  if (bytes[0] == 0xff && bytes[1] == 0xd8) {
    let { width, height, data } = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: 2048,
    })
    return { width, height, data }
  }
  let png = await decoded(bytes)
  let n = png.channels, max = 2 ** png.depth - 1
  let data = new Uint8Array(png.width * png.height * 4)
  for (let i = 0; i < png.width * png.height; i++) {
    let px = (k: number) => png.data[i * n + k] * 255 / max
    let grey = n < 3
    data.set([
      px(0),
      px(grey ? 0 : 1),
      px(grey ? 0 : 2),
      n % 2 ? 255 : px(n - 1),
    ], i * 4)
  }
  return { width: png.width, height: png.height, data }
}

/** A raster as a JPEG at `quality` (1 to 100). */
export let jpg = (img: Raster, quality = 90): Uint8Array =>
  new Uint8Array(jpeg.encode({ ...img, data: img.data }, quality).data)

/** A raster as a PNG. */
export let png = (img: Raster): Uint8Array =>
  enpng({ ...img, channels: 4, depth: 8 })

/** A double-page spread with the strip its binding hides between two red
 * lines. */
export let folded = (art: Raster): Raster => {
  let { width, height } = art, data = art.data.slice()
  let line = Math.max(2, Math.round(width / 800))
  let left = Math.round(width * (.5 - GUTTER)) - line
  let right = Math.round(width * (.5 + GUTTER))
  for (let y = 0; y < height; y++) {
    for (let t = 0; t < line; t++) {
      for (let x of [left + t, right + t]) {
        data.set([230, 20, 20, 255], (y * width + x) * 4)
      }
    }
  }
  return { width, height, data }
}

/** `wrap` with the book's surfaces marked where `mockup` and the printer cut
 * them: each face and the spine outlined in red, and the front's safe area,
 * where the title and faces belong, in blue. */
export let cuts = (wrap: Raster, product: Product, pages: number): Raster => {
  wrap = sheet(wrap, product, pages)
  let g = geometry(product, pages), k = wrap.width / g.width
  let { width, height } = wrap, data = wrap.data.slice()
  let line = Math.max(2, Math.round(width / 800))
  let box = ([x0, y0, x1, y1]: Cut, rgb: V3) => {
    let [a, b, c, d] = [x0, y0, x1, y1].map((v) => Math.round(v * k))
    let paint = (x: number, y: number) => {
      if (x >= 0 && x < width && y >= 0 && y < height) {
        data.set([...rgb, 255], (y * width + x) * 4)
      }
    }
    for (let t = 0; t < line; t++) {
      for (let x = a; x <= c; x++) paint(x, b + t), paint(x, d - t)
      for (let y = b; y <= d; y++) paint(a + t, y), paint(c - t, y)
    }
  }
  for (let cut of Object.values(panels(product, pages))) box(cut, [230, 20, 20])
  let { safe, front, edge } = g
  box([
    front + safe,
    edge + safe,
    front + product.width - safe,
    edge + product.height - safe,
  ], [0, 150, 255])
  return { width, height, data }
}
