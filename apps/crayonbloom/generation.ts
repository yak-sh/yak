// The bytes of a book's art: kept for its customer, laid out as a puzzle, or
// drawn as fixture art where a preview store spends nothing on a model. The
// drawing itself is the app's builders' (seed.json).
import { encode } from 'fast-png'
import { canvas, geometry, products } from '@yaks/print/products'
import { sha256 } from '@yaks/graph'
import { type Binding, identifier, json, type Store, was } from '@yaks/store'
import { type Who } from '@yaks/store/caller'
import { type Art, coverKey, type Drawing } from './model.ts'
import { puzzlePdf } from './puzzle-pdf.ts'

export type Runtime = { preview: boolean; font: string }
export let settings = async (db: Store): Promise<Runtime> => {
  let [row] = await db.query('.coloring_runtime&?coloring_runtime')
  return {
    preview: true,
    font: '',
    ...(row?.coloring_runtime as Partial<Runtime> ?? {}),
  }
}
export let put = async (
  app: Binding,
  caller: Who,
  bytes: Uint8Array | ReadableStream<Uint8Array>,
  mime: string,
): Promise<Omit<Art, 'input'>> => {
  let query = new URLSearchParams()
  if (caller.person) query.set('buyer', caller.person)
  if (caller.via) query.set('via', caller.via)
  let result = await json<{ eid: string }>(
    await app.fetch('/pay/artifacts?' + query, {
      method: 'POST',
      headers: { 'content-type': mime, 'x-yak-name': 'CrayonBloom artwork' },
      body: bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes,
    }),
  )
  return { blob: result.eid, hash: result.eid, mime }
}
let sample = (seed: number, wrap: boolean) => {
  let spec = products.coloring
  let { width, height } = wrap
    ? canvas(spec, geometry(spec, spec.minimum))
    : { width: 2400, height: 3040 }
  let data = new Uint8Array(width * height).fill(255)
  let stroke = (left: number, right: number, y: number) => {
    data.fill(
      0,
      y * width + Math.max(0, Math.floor(left)),
      y * width + Math.min(width, Math.ceil(right)),
    )
  }
  let ellipse = (cx: number, cy: number, rx: number, ry: number) => {
    for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
      let dy = y - cy,
        outer = rx * Math.sqrt(Math.max(0, 1 - dy * dy / (ry * ry)))
      let inner = Math.abs(dy) >= ry - 12
        ? 0
        : (rx - 12) * Math.sqrt(1 - dy * dy / ((ry - 12) * (ry - 12)))
      stroke(cx - outer, cx - inner, y)
      stroke(cx + inner, cx + outer, y)
    }
  }
  let center = width * (wrap ? .75 : .5)
  ellipse(center, height * .45, 640, 650)
  ellipse(center - 440 + seed % 700, height * .375, 132, 135)
  let line = Math.floor(height * .77)
  for (let y = line; y < line + 12; y++) stroke(240, width - 240, y)
  return encode({ width, height, data, channels: 1, depth: 8 })
}
/** Fixture art for an input, kept for its customer. */
export let preview =
  (app: Binding, caller: Who) => (input: string, wrap = false) =>
    put(
      app,
      caller,
      sample(parseInt(sha256(input).slice(0, 6), 16), wrap),
      'image/png',
    )

/** Keep a drawing builder's take as page or cover artwork or its book's
 * character sheet, for the book's customer. A take answering what its page
 * said before an edit or a redraw stays the build's history only. */
export let keep = async (db: Store, app: Binding, take: string) => {
  let [row] = await db.query(`.entity.eid=${identifier(take)}&?built`)
  let built = row?.built as
    | { build: string; artifact?: string; inputs?: string }
    | undefined
  let [build] = built?.artifact
    ? await db.query(`.entity.eid=${built.build}&?build`)
    : []
  let made = build?.build as
    | { for: string; inputs?: string; stale?: boolean }
    | undefined
  if (!built?.artifact || !made || made.stale || made.inputs !== built.inputs) {
    return { superseded: true }
  }
  let [target] = await db.query(
    `.entity.eid=${made.for}&?drawing&?photo_drawing&?coloring_page&?coloring_cover&?coloring_book`,
  )
  let page = (target?.coloring_page ?? target?.coloring_cover) as {
    book: string
  } | undefined
  let [book] = page
    ? await db.query(
      `.entity.eid=${page.book}&?coloring_book${
        target.coloring_cover ? '&?character_art' : ''
      }`,
    )
    : [target]
  let owner = book?.coloring_book as { owner?: string; via?: string }
  let drawing = target?.drawing as Drawing | undefined
  if (!drawing || !owner) return { superseded: true }
  let input = drawing.input
  if (target.coloring_cover) {
    let sheet = book.character_art as Art | undefined
    if (!sheet) return { superseded: true }
    input = coverKey(input, sheet.blob)
  }
  let bytes = await app.fetch('/blob/' + built.artifact)
  if (!bytes.ok || !bytes.body) {
    throw new Error('Drawn artwork could not be read: ' + bytes.status)
  }
  let art = await put(
    app,
    { person: owner.owner, via: owner.via },
    bytes.body,
    bytes.headers.get('content-type') ?? 'image/png',
  )
  if (page && target.photo_drawing) art.private = true
  await db.apply([{
    entity: target.entity,
    [page ? 'artwork' : 'character_art']: { ...art, input },
    ...target.coloring_cover ? { drawing: null, photo_drawing: null } : {},
    $was: was(target, ['drawing']),
  }])
  return { kept: true }
}
export let puzzle =
  (app: Binding, caller: Who, runtime: Runtime) =>
  async (activity: string, age: string, text: string, seed: number) => {
    if (!runtime.font) {
      throw new Error(
        'The CrayonBloom typography font has not been provisioned.',
      )
    }
    let font = await app.fetch('/pay/artifacts/' + runtime.font)
    if (!font.ok) {
      throw new Error(
        'The saved typography font could not be read: ' + font.status,
      )
    }
    let bytes = await puzzlePdf(
      activity,
      age,
      text,
      seed,
      new Uint8Array(await font.arrayBuffer()),
    )
    return await put(app, caller, bytes, 'application/pdf')
  }
