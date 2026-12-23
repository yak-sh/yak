// The hand redraw after send-your-book. Without a book, show the artist's
// guide. With one, prepare the calls to the operator's image tool.
import { dirname, resolve } from '@std/path'
import {
  anchored,
  backScene,
  carryOn,
  frontPrompt,
  guide,
  references,
  scenery,
  wrapPrompt,
} from '@yaks/print/illustration'
import { count as padded, pair, products, shown } from '@yaks/print/products'
import { z } from 'zod'
import { custom } from '../apps/printbound/offer.ts'

let text = z.string().regex(/\S/)
let page = z.object({
  source: text.optional(),
  scene: text,
  words: z.string(),
  acting: z.record(z.tuple([text, text])),
  fixes: z.array(text).default([]),
})
// The writer supplies scenes. Only an operator can supply reference files.
let panel = page.omit({ source: true }).partial({ fixes: true }).extend({
  words: text,
})
export let plan = z.object({
  world: text,
  cast: z.record(text),
  front: panel,
  back: text,
  pages: z.array(panel).min(1),
})

export let fromScript = (
  { cast, pages, front, back, world }: z.infer<typeof plan>,
) => ({
  cast,
  world,
  card: 'card.png',
  swatch: 'swatch.png',
  pages: {
    front,
    back: { scene: back, words: '', acting: {} },
    ...Object.fromEntries(pages.map((p, i) => [i + 1, p])),
  },
})

let artwork = z.object({
  product: z.enum(['hardcover', 'picture']).optional(),
  interiorPages: z.number().int().positive().optional(),
  swatch: text,
  card: text,
  world: text.optional(),
  cast: z.record(text),
  pages: z.record(z.string().regex(/^[\w-]+$/), page),
})
type Page = z.infer<typeof page>

let bleed =
  'Extend the background to all edges. Keep a generous trim margin clear of characters, faces and lettering.'
export let pageSize = '2784x2176'
let sheet = `Draw a fresh full-bleed landscape picture at ${
  pageSize.replace('x', ' × ')
} pixels.`
let lettering = (words: string) =>
  [
    'Letter the passage directly into the artwork, wherever it reads best.',
    'Use these exact words and punctuation.',
    words,
  ].join('\n\n')

let coverPlan = ({ front, back, wrap }: Record<string, Page>) => {
  if (wrap && (front || back)) throw Error('Give only one cover scene.')
  if (!back) return wrap ?? front
  if (!front || Object.keys(back.acting).length || back.words) {
    throw Error(
      'Give the front its title and keep the back free of words and characters.',
    )
  }
  return {
    ...front,
    scene:
      `Front scene: ${front.scene}\nContinue it on the back with this motif: ${back.scene}`,
    fixes: [...front.fixes, ...back.fixes],
  }
}

let book = artwork.extend({
  examples: z.array(text).nonempty(),
  study: text,
})
let drawing = (folder: string) => (files: string[], ...parts: string[]) => ({
  referenced_image_paths: files.map((file) => resolve(folder, file)),
  prompt: [bleed, ...parts].filter(Boolean).join('\n\n'),
})
export let illustrations = (input: unknown, folder: string) => {
  let { swatch, card, cast, pages, world, product, interiorPages } = artwork
    .parse(
      input,
    )
  let { front, back, wrap, ...inside } = pages
  let spec = products[product ?? custom.product]
  let total = Object.keys(inside).length
  let count = interiorPages ?? total
  if (count < total) throw Error('Check the total number of interior pages.')
  let draw = drawing(folder)
  // A cover is wider than the model draws at print resolution, so it is drawn
  // as two pictures and joined. `page` asks for it whole, for a tiny look and
  // its review.
  let halves = (p: Page, players: string[], places: string[]) => {
    let sizes = pair(spec, shown(spec, padded(spec, count)))
    let { left, right, height } = sizes
    return {
      ...sizes,
      first: {
        size: `${right}x${height}`,
        ...draw(
          [swatch, card, ...places],
          ...world ? [anchored, world] : [],
          frontPrompt(spec, count, p.words),
          p.scene,
          ...players,
        ),
      },
      second: {
        size: `${left}x${height}`,
        ...draw(
          ['wrap-begun.png', ...places],
          carryOn(left, height, backScene),
          places.length
            ? 'Image 2 is a design reference for places and objects.'
            : '',
          'The whole cover shows this scene. Its characters and title are already painted.',
          p.scene,
        ),
      },
    }
  }
  let requests = (id: string, p: Page) => {
    let players = Object.entries(p.acting).map(([name, [pose, expression]]) => {
      if (!Object.hasOwn(cast, name)) throw Error(`Missing details for ${name}`)
      return `${name}: ${cast[name]}\n${pose} ${expression}`
    })
    if (!p.words.trim()) {
      throw Error('Give the cover its title and each page its passage.')
    }
    let cover = id == 'wrap'
    let places = world ? ['world.png'] : []
    let source = p.source ? [p.source] : []
    return {
      id,
      size: cover
        ? (({ width, height }) => `${width}x${height}`)(
          pair(spec, shown(spec, padded(spec, count))),
        )
        : pageSize,
      // The cover's book, so its review sees where the printer cuts it.
      ...cover && {
        wrap: { product: spec, pages: padded(spec, count) },
        halves: halves(p, players, places),
      },
      page: draw(
        [swatch, card, ...places, ...source],
        ...world ? [anchored, world] : [],
        ...cover ? [wrapPrompt(spec, count, p.words)] : [sheet, references],
        source.length
          ? `Use image ${
            3 + places.length
          } only for the original idea and layout.`
          : '',
        p.scene,
        ...players,
        cover ? '' : lettering(p.words),
      ),
      fixes: p.fixes.map((fix) =>
        draw(
          [`originals/${id}.png`, card],
          'Change only the requested detail in image 1. Keep all other pixels, including the lettering and framing.',
          'Image 2 supplies the character designs.',
          ...players,
          fix,
        )
      ),
    }
  }
  let drawings = Object.entries(inside).map(([id, p]) => requests(id, p))
  let cover = coverPlan({ front, back, wrap })
  if (cover) drawings.push(requests('wrap', cover))
  return drawings
}

export let redraw = (input: unknown, folder: string) => {
  let source = z.union([book, plan.transform(fromScript)]).parse(input)
  let { swatch, card, world } = source
  let draw = drawing(folder)
  return {
    ...'examples' in source
      ? {
        swatch: draw(
          source.examples,
          `Draw ${source.study} in the art style of the attached examples. No words.`,
        ),
      }
      : { cast: source.cast },
    ...world && { world: draw([swatch, card], scenery(world)) },
    pages: illustrations(source, folder),
  }
}

if (import.meta.main) {
  let [file] = Deno.args
  console.log(
    file
      ? JSON.stringify(
        redraw(JSON.parse(await Deno.readTextFile(file)), dirname(file)),
        null,
        2,
      )
      : guide,
  )
}
