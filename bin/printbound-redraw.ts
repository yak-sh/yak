// The hand redraw after send-your-book. Without a book, show the artist's
// guide. With one, prepare the calls to the operator's image tool.
import { dirname, resolve } from '@std/path'
import { guide, references } from '@yaks/print/illustration'
import { z } from 'zod'

let text = z.string().regex(/\S/)
export let page = z.object({
  source: text.optional(),
  scene: text,
  words: z.string(),
  acting: z.record(z.tuple([text, text])),
  fixes: z.array(text).default([]),
})
let artwork = z.object({
  swatch: text,
  card: text,
  cast: z.record(text),
  pages: z.record(z.string().regex(/^[\w-]+$/), page),
})
type Page = z.infer<typeof page>

let bleed =
  'Extend the background to all edges. Keep a generous trim margin clear of characters, faces and lettering.'
let sheet = 'Draw a fresh full-bleed landscape picture at 2784 × 2176 pixels.'
let lettering = (id: string, words: string) =>
  id == 'back'
    ? 'Draw a quiet decorative motif, without words, characters or story scenes.'
    : [
      id == 'front'
        ? 'Continue the art over the spine on the left. Letter only the title into the front cover.'
        : 'Letter the passage directly into the artwork, wherever it reads best.',
      'Use these exact words and punctuation.',
      words,
    ].join('\n\n')

let book = artwork.extend({
  examples: z.array(text).nonempty(),
  study: text,
})
let drawing = (folder: string) => (files: string[], ...parts: string[]) => ({
  referenced_image_paths: files.map((file) => resolve(folder, file)),
  prompt: [bleed, ...parts].filter(Boolean).join('\n\n'),
})
export let illustrations = (input: unknown, folder: string) => {
  let { swatch, card, cast, pages } = artwork.parse(input)
  let draw = drawing(folder)
  let requests = (id: string, p: Page) => {
    let players = Object.entries(p.acting).map(([name, [pose, expression]]) => {
      if (!Object.hasOwn(cast, name)) throw Error(`Missing details for ${name}`)
      return `${name}: ${cast[name]}\n${pose} ${expression}`
    })
    if (id == 'back' ? players.length || p.words : !p.words.trim()) {
      throw Error(
        'Give the front its title and each page its passage. Keep the back free of words and characters.',
      )
    }
    let scene = [p.scene, ...players]
    let motif = id == 'back'
    let source = !motif && p.source ? [p.source] : []
    return {
      id,
      page: draw(
        motif ? [swatch] : [swatch, card, ...source],
        sheet,
        motif ? 'Use only the drawing style from the swatch.' : references,
        source.length
          ? 'Use image 3 only for the original idea and layout.'
          : '',
        ...scene,
        lettering(id, p.words),
      ),
      fixes: p.fixes.map((fix) =>
        draw(
          [`originals/${id}.png`, ...motif ? [] : [card]],
          'Change only the requested detail in image 1. Keep all other pixels, including the lettering and framing.',
          motif ? '' : 'Image 2 supplies the character designs.',
          ...players,
          fix,
        )
      ),
    }
  }
  return Object.entries(pages).map(([id, p]) => requests(id, p))
}

export let redraw = (input: unknown, folder: string) => {
  let { examples, study } = book.parse(input)
  return {
    swatch: drawing(folder)(
      examples,
      `Draw ${study} in the art style of the attached examples. No words.`,
    ),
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
