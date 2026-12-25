import { type Bundle, type Comp, type Graph, type ReadOpts } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { Rect } from './geometry.ts'
import type { FaceStore } from './photo.ts'

const SIDE = 40
type Pixels = {
  data: Uint8Array
  width: number
  height: number
  channels: number
}
type Sample = { photo: string; box: Rect }
type Frame = { image: Uint8Array; aspect: number }
type Transform = { x: number; y: number; w: number; h: number }

const field = (row: Bundle | undefined, component: string, key: string) =>
  (row?.[component] as Comp | undefined)?.[key]

/** Sample enough context to distinguish two exposures of the same person. */
export let signature = ({ data, width, height, channels }: Pixels): string => {
  let grid = new Uint8Array(SIDE * SIDE)
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      let r = 0, g = 0, b = 0
      for (let dy of [0.25, 0.75]) {
        for (let dx of [0.25, 0.75]) {
          let at = (Math.floor((y + dy) * height / SIDE) * width +
            Math.floor((x + dx) * width / SIDE)) * channels
          r += data[at]
          g += channels >= 3 ? data[at + 1] : data[at]
          b += channels >= 3 ? data[at + 2] : data[at]
        }
      }
      grid[y * SIDE + x] = (r * 0.299 + g * 0.587 + b * 0.114) / 4
    }
  }
  return grid.toBase64()
}

let point = (grid: Uint8Array, x: number, y: number) => {
  let col = Math.max(0, Math.min(SIDE - 1, x * SIDE - 0.5))
  let row = Math.max(0, Math.min(SIDE - 1, y * SIDE - 0.5))
  let left = Math.floor(col), top = Math.floor(row)
  let right = Math.min(left + 1, SIDE - 1), bottom = Math.min(top + 1, SIDE - 1)
  let dx = col - left, dy = row - top
  return (1 - dy) *
      ((1 - dx) * grid[top * SIDE + left] + dx * grid[top * SIDE + right]) +
    dy *
      ((1 - dx) * grid[bottom * SIDE + left] + dx * grid[bottom * SIDE + right])
}

let sameImage = (a: Frame, b: Frame, map: Transform) => {
  let count = 0, sumA = 0, sumB = 0, squaresA = 0, squaresB = 0, cross = 0
  for (let y = 0; y < SIDE; y += 2) {
    let toY = map.y + (y + 0.5) * map.h / SIDE
    if (toY < 0 || toY >= 1) continue
    for (let x = 0; x < SIDE; x += 2) {
      let toX = map.x + (x + 0.5) * map.w / SIDE
      if (toX < 0 || toX >= 1) continue
      let left = a.image[y * SIDE + x]
      let right = point(b.image, toX, toY)
      count++
      sumA += left
      sumB += right
      squaresA += left * left
      squaresB += right * right
      cross += left * right
    }
  }
  let total = SIDE * SIDE / 4
  let overlap = count / total
  if (overlap < 0.55 || overlap * map.w * map.h < 0.1) return 0
  let varianceA = squaresA - sumA * sumA / count
  let varianceB = squaresB - sumB * sumB / count
  if (varianceA < count * 225 || varianceB < count * 225) return 0
  return (cross - sumA * sumB / count) / Math.sqrt(varianceA * varianceB)
}

let softened = (frame: Frame): Frame => {
  let image = frame.image
  let weights = [1, 2, 1]
  for (let pass = 0; pass < 2; pass++) {
    image = image.map((_, i) => {
      let x = i % SIDE, y = Math.floor(i / SIDE), sum = 0, total = 0
      for (let row = -1; row <= 1; row++) {
        for (let col = -1; col <= 1; col++) {
          if (
            x + col < 0 || x + col >= SIDE || y + row < 0 || y + row >= SIDE
          ) {
            continue
          }
          let weight = weights[col + 1] * weights[row + 1]
          total += weight
          sum += weight * image[(y + row) * SIDE + x + col]
        }
      }
      return sum / total
    })
  }
  return { ...frame, image }
}

let center = ({ x, y, w, h }: Rect) => [x + w / 2, y + h / 2]
let flat = { x: 0, y: 0, w: 1, h: 1 }

let centered = (
  a: Frame,
  b: Frame,
  from: Rect,
  to: Rect,
): Transform[] => {
  let [ax, ay] = center(from), [bx, by] = center(to)
  let ratio = b.aspect / a.aspect
  let width = Math.sqrt((to.w / from.w) * (to.h / from.h) / ratio)
  let height = width * ratio
  if (width < 0.2 || width > 5 || height < 0.2 || height > 5) return []
  return [0.94, 1, 1.06].flatMap((scale) =>
    [-1, 0, 1].flatMap((x) =>
      [-1, 0, 1].map((y) => ({
        x: bx - ax * width * scale + x * 0.018,
        y: by - ay * height * scale + y * 0.018,
        w: width * scale,
        h: height * scale,
      }))
    )
  )
}

let inverse = ({ x, y, w, h }: Transform) => ({
  x: -x / w,
  y: -y / h,
  w: 1 / w,
  h: 1 / h,
})

export let alignment = (
  a: Frame,
  b: Frame,
  seed?: { from: Rect; to: Rect },
): Transform | undefined => {
  let first: Frame | undefined, second: Frame | undefined
  let scoreAt = (map: Transform, flip = false) => {
    if ((flip ? sameImage(b, a, map) : sameImage(a, b, map)) < 0.87) return 0
    first ??= softened(a)
    second ??= softened(b)
    return flip ? sameImage(second, first, map) : sameImage(first, second, map)
  }
  if (
    Math.abs(Math.log(a.aspect / b.aspect)) < 0.07 && scoreAt(flat) >= 0.965
  ) {
    return flat
  }
  if (!seed) return
  let { from, to } = seed
  let flip = (to.w * to.h) > (from.w * from.h)
  let options = flip ? centered(b, a, to, from) : centered(a, b, from, to)
  let best: Transform | undefined
  let score = 0.965
  for (let option of options) {
    let found = scoreAt(option, flip)
    if (found < score) continue
    score = found
    best = flip ? inverse(option) : option
  }
  return best
}

let frame = (row: Bundle) => ({
  image: Uint8Array.fromBase64(String(field(row, 'photo_signature', 'luma'))),
  aspect: Number(field(row, 'photo_signature', 'aspect')),
})
let rect = (row: Bundle) => (row.face as Sample).box

let pairs = (rows: Bundle[], other: Bundle[], map: Transform) => {
  let result: [Bundle, Bundle][] = []
  for (let row of rows) {
    let box = rect(row)
    let [x, y] = center(box)
    let match = other.filter((candidate) => {
      let cb = rect(candidate)
      let [cx, cy] = center(cb)
      return Math.abs(map.x + x * map.w - cx) < cb.w * 0.4 &&
        Math.abs(map.y + y * map.h - cy) < cb.h * 0.4 &&
        Math.abs(Math.log(map.w * box.w / cb.w)) < 0.65 &&
        Math.abs(Math.log(map.h * box.h / cb.h)) < 0.65
    })
    if (match.length == 1) result.push([row, match[0]])
  }
  return result.filter(([, target]) =>
    result.filter(([, other]) => target === other).length == 1
  )
}

export let canonicalFace = async (
  graph: Graph,
  face: string,
  read: ReadOpts,
): Promise<string> => {
  let [row] = await graph.get([face], ['face_copy'], read)
  return (field(row, 'face_copy', 'original') as string | undefined) ?? face
}

let transfer = (
  from: Bundle,
  to: Bundle,
  component: 'identified' | 'face_note',
  prop: string,
) => {
  let value = field(from, component, prop)
  if (!value || to[component]) return []
  return [{
    entity: to.entity,
    [component]: from[component],
    $was: { [component]: { [prop]: null } },
  }]
}

let conflict = (from: Bundle, to: Bundle, component: string, prop: string) => {
  let a = field(from, component, prop), b = field(to, component, prop)
  return a != null && b != null && a != b
}

/** Find copies with pixels and geometry. Vectors only narrow the candidate
 * photos. The image comparison makes the duplicate decision. */
export let linkCopies = async (
  graph: Graph,
  at: FaceStore,
  photo: string,
  has: (faces: string[]) => Promise<Set<string>>,
): Promise<Bundle[]> => {
  let [held] = await graph.get([photo], ['photo_signature'], at.read)
  if (!at.thumbnail || held?.photo_signature) return []
  let image = await at.thumbnail(photo)
  if (!image) {
    return [{ entity: { eid: photo }, photo_signature: { aspect: 0 } }]
  }
  let luma = signature(image)
  let aspect = image.width / image.height
  let current = { image: Uint8Array.fromBase64(luma), aspect }
  let mark: Bundle = {
    entity: { eid: photo },
    photo_signature: { luma, aspect },
  }
  let faces = await graph.read(
    line`.face.photo=${photo} ?identified ?face_note ?face_embedded`,
    at.read,
  )
  let known = await has(faces.map((row) => row.entity.eid))
  let seeds = new Map<string, { from: Rect; to: Rect }[]>()
  for (
    let source of faces.filter((row) => known.has(row.entity.eid)).slice(0, 6)
  ) {
    let rows = await graph.read(
      line`.near=${source.entity.eid} .order=similar .face.photo!=${photo} .face.photo.photo_signature.aspect .fields=face .limit=12`,
      at.read,
    )
    for (let row of rows) {
      let target = (row.face as Sample).photo
      let found = seeds.get(target) ?? []
      found.push({ from: rect(source), to: rect(row) })
      seeds.set(target, found)
    }
  }
  let similar = seeds.size
    ? await graph.get(
      [...seeds.keys()],
      ['photo_signature', 'photo_copy'],
      at.read,
    )
    : []
  // Full-frame comparisons also work for photos with no usable face vector.
  let pages = await graph.read(
    line`.photo_signature.aspect>=${aspect * 0.94} .photo_signature.aspect<=${
      aspect * 1.06
    } ?photo_copy .limit=160`,
    at.read,
  )
  let sources = new Map(
    [...similar, ...pages].map((row) => [row.entity.eid, row]),
  )
  for (let [id, candidate] of sources) {
    if (!field(candidate, 'photo_signature', 'luma') || id == photo) continue
    let other = frame(candidate)
    let map = alignment(current, other)
    for (let seed of seeds.get(id) ?? []) {
      if (map) break
      map = alignment(current, other, seed)
    }
    if (!map) continue
    let original =
      (field(candidate, 'photo_copy', 'original') as string | undefined) ?? id
    let otherFaces = await graph.read(
      line`.face.photo=${id} ?identified ?face_note ?face_copy`,
      at.read,
    )
    let mapped = pairs(faces, otherFaces, map)
    let pairIds = await graph.get(
      mapped.map(([, target]) =>
        (field(target, 'face_copy', 'original') as string | undefined) ??
          target.entity.eid
      ),
      ['identified', 'face_note', 'face'],
      at.read,
    )
    let by = new Map(pairIds.map((row) => [row.entity.eid, row]))
    let links: Bundle[] = []
    for (let [from, to] of mapped) {
      let eid = (field(to, 'face_copy', 'original') as string | undefined) ??
        to.entity.eid
      let canonical = by.get(eid)
      if (
        !canonical || conflict(from, canonical, 'identified', 'person') ||
        conflict(from, canonical, 'face_note', 'text')
      ) continue
      let person = field(from, 'identified', 'person')
      let note = field(from, 'face_note', 'text')
      links.push(
        {
          entity: from.entity,
          face_copy: { original: eid },
          identified: null,
          face_note: null,
          $was: {
            identified: { person: person == null ? null : token(person) },
            face_note: { text: note == null ? null : token(note) },
            face_copy: { original: null },
          },
        },
        ...transfer(from, canonical, 'identified', 'person'),
        ...transfer(from, canonical, 'face_note', 'text'),
      )
    }
    return [
      { ...mark, photo_copy: { original } },
      ...links,
    ]
  }
  return [mark]
}
