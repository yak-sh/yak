// The bytes of a book's art: kept for its customer, laid out as a puzzle, or
// drawn as fixture art where a preview store spends nothing on a model. The
// drawing itself is the app's builders' (seed.json).
import { encode } from 'fast-png'
import { canvas, geometry, products } from '@yaks/print/products'
import { sha256 } from '@yaks/graph'
import { correction, inspectScene } from '@yaks/print/illustration'
import { type Binding, identifier, json, type Store, was } from '@yaks/store'
import { type Who } from '@yaks/store/caller'
import {
  type Art,
  type Book,
  coverKey,
  type Drawing,
  fingerprint,
  type Page,
} from './model.ts'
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

// A failed first check changes only this page's prompt. The second leaves
// it available for an explicit retry, keeping the last accepted art intact.
let inspect = (
  drawing: Drawing,
  book: string,
  pending?: string,
  image?: string,
  fix?: string,
) => {
  if (image) {
    return {
      result: { reviewing: true },
      change: {
        scene_review: {
          book,
          image,
          prompt: inspectScene + '\n\n' + drawing.prompt,
        },
      },
    }
  }
  if (!pending) return { result: { superseded: true } }
  if (typeof fix === 'string') {
    if (!fix.trim()) return { accepted: pending }
    if (!drawing.corrected) {
      return {
        result: { redrawing: true },
        change: {
          drawing: {
            prompt: drawing.prompt + '\n\n' + correction(fix),
            corrected: true,
            attempt: drawing.attempt + 1,
          },
          scene_review: null,
        },
      }
    }
  }
  return {
    result: { rejected: true },
    change: { drawing: { rejected: true }, scene_review: null },
  }
}

/** Keep a drawing builder's take as page or cover artwork or its book's
 * character sheet, for the book's customer. A take answering what its page
 * said before an edit or a redraw stays the build's history only. */
export let keep = async (db: Store, app: Binding, take: string) => {
  let [row] = await db.query<
    {
      built?: {
        build: string
        artifact?: string
        inputs?: string
        current?: boolean
      }
      scene_verdict?: { fix?: string }
    }
  >(
    `.entity.eid=${identifier(take)}&?built&?scene_verdict`,
  )
  let built = row?.built
  if (!built || built.current === false) return { superseded: true }
  let [build] = await db.query<
    { build?: { for: string; inputs?: string; stale?: boolean } }
  >(`.entity.eid=${built.build}&?build`)
  let made = build?.build
  if (!made || made.stale || made.inputs !== built.inputs) {
    return { superseded: true }
  }
  let [target] = await db.query(
    `.entity.eid=${made.for}&?drawing&?photo_drawing&?drawing_sheet&?artwork&?scene_review&?coloring_page&?coloring_cover&?coloring_book`,
  )
  let page = target?.coloring_page ? target as Page : undefined
  let cover = target?.coloring_cover as { book: string } | undefined
  let id = page?.coloring_page.book ?? cover?.book
  let [book] = id
    ? await db.query<Book>(
      `.entity.eid=${id}&?coloring_book&?book_photos&?character_art`,
    )
    : [target as Book]
  let owner = book?.coloring_book
  let drawing = target?.drawing as Drawing | undefined
  if (!drawing || !owner) return { superseded: true }
  let input = drawing.input
  if (cover) {
    if (!book.character_art) return { superseded: true }
    input = coverKey(input, book.character_art.blob)
  }
  let image = built.artifact
  let guard = was(target, ['drawing', 'scene_review', 'coloring_page'])
  let scene = target as Page
  if (id && scene.drawing_sheet?.board) {
    if (
      (page && drawing.input !== fingerprint(book, page)) ||
      drawing.rejected || scene.artwork?.input === input
    ) return { superseded: true }
    let check = inspect(
      drawing,
      id,
      scene.scene_review?.image,
      image,
      row.scene_verdict?.fix,
    )
    if (check.change) {
      await db.apply([{ entity: target.entity, ...check.change, $was: guard }])
    }
    if (check.result) return check.result
    image = check.accepted
  }
  if (!image) return { superseded: true }
  let bytes = await app.fetch('/blob/' + image)
  if (!bytes.ok || !bytes.body) {
    throw new Error('Drawn artwork could not be read: ' + bytes.status)
  }
  let art = await put(
    app,
    { person: owner.owner, via: owner.via },
    bytes.body,
    bytes.headers.get('content-type') ?? 'image/png',
  )
  if (id && target.photo_drawing) art.private = true
  await db.apply([{
    entity: target.entity,
    [id ? 'artwork' : 'character_art']: { ...art, input },
    ...target.coloring_cover ? { drawing: null, photo_drawing: null } : {},
    scene_review: null,
    $was: guard,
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
