// The hand redraw after send-your-book. Without a book, show the artist's
// guide. With one, prepare the calls to the operator's image tool.
import { dirname, resolve } from '@std/path'
import {
  anchored,
  guide,
  references,
  scenery,
  wrapPrompt,
  wrapSize,
} from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import { z } from 'zod'
import { custom } from '../apps/printbound/offer.ts'

let text = z.string().regex(/\S/)
export let page = z.object({
  source: text.optional(),
  scene: text,
  words: z.string(),
  acting: z.record(z.tuple([text, text])),
  fixes: z.array(text).default([]),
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
      size: cover ? wrapSize(spec, count) : pageSize,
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
  let { examples, study, swatch, card, world } = book.parse(input)
  return {
    swatch: drawing(folder)(
      examples,
      `Draw ${study} in the art style of the attached examples. No words.`,
    ),
    ...world && { world: drawing(folder)([swatch, card], scenery(world)) },
    pages: illustrations(input, folder),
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
