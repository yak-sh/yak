// A story suggested from the parent's idea. The studio saves what it asks
// as the book's `story_request`; the app's story builder (seed.json) writes
// the model's suggestion as its take, and the next read lays it out as pages.
import { script } from '@yaks/print/illustration'
import { sparkGuide } from '@yaks/print/spark'
import { type Bundle, sha256 } from '@yaks/graph'
import { Refusal, type Store, was } from '@yaks/store'
import type { Runtime } from './generation.ts'
import { storyPages } from './offer.ts'
import { type Book, fingerprint, ordered, type Page } from './model.ts'

/** The story builder in seed.json. */
export let STORY = '362cd6e3-f090-4742-9e96-4c87a0b08b9d'

export type Story = {
  character?: string
  pages: { prompt: string; caption: string }[]
}
export let checked = (value: Story): Story => {
  if (
    !Array.isArray(value.pages) || !value.pages.length ||
    value.pages.length > 48 ||
    value.pages.some((p: { prompt?: unknown; caption?: unknown }) =>
      typeof p?.prompt !== 'string' || !p.prompt.trim() ||
      typeof p.caption !== 'string'
    )
  ) {
    throw new Refusal(
      'Give each page a scene to draw and the words to print.',
    )
  }
  return value
}
export let pageScript = `${script}
Use prompt for the scene to color, including viewpoint and composition. Use caption for the words to print.`

export let words = (story: Story) =>
  story.pages.map((p) => p.caption).join('\n\n')

export let layout = (book: string, pages: Page[], story: Story): Bundle[] => {
  let scenes = pages.filter((p) => !p.coloring_page.activity)
  let puzzles = pages.filter((p) => p.coloring_page.activity)
  return [
    ...story.pages.map(({ prompt, caption }, i) => ({
      entity: scenes[i]?.entity ?? { eid: crypto.randomUUID() },
      coloring_page: {
        book,
        position: i + 1,
        prompt,
        caption,
        activity: '',
        seed: scenes[i]?.coloring_page.seed ?? i + 1,
      },
      drawing: null,
      scene_review: null,
      photo_drawing: null,
      ...scenes[i] ? { $was: was(scenes[i], ['coloring_page']) } : {},
    })),
    ...scenes.slice(story.pages.length).map((p) => ({
      entity: p.entity,
      $delete: true,
      $was: was(p, ['coloring_page']),
    })),
    ...puzzles.map((p, i) => ({
      entity: p.entity,
      coloring_page: { position: story.pages.length + i + 1 },
      $was: was(p, ['coloring_page']),
    })),
  ]
}

let prompt = (book: Book, style: Record<string, unknown>) =>
  `${sparkGuide}

Write an age-appropriate illustrated coloring-book story from this parent's own idea: ${book.coloring_book.prompt}. Age range: ${book.coloring_book.age}. Character information: ${book.coloring_book.character}. Personalization: ${book.coloring_book.personalization}. Art style: ${
    style.prompt_modifier ?? ''
  }. Available visual motifs: ${style.motif_vocabulary ?? ''}. ${
    book.book_photos
      ? 'Photos will supply the appearance of the subjects. Keep the parent’s description as given without inventing features. '
      : ''
  }Tell a complete story in ${
    book.coloring_book.mode === 'free' ? 1 : storyPages
  } ${
    book.coloring_book.mode === 'free' ? 'page' : 'pages'
  }. ${pageScript} In the character brief, list each recurring character's fixed features, outfit and exceptions. Respect the parent's content and style. Do not infer personal details they did not supply.`
let fixture = (book: Book): Story => ({
  character: book.coloring_book.character || book.coloring_book.prompt,
  pages: [1, 2, 3, 4].map((n) => ({
    prompt: `${book.coloring_book.prompt} · fixture scene ${n}`,
    caption: `Fixture story page ${n}: ${book.coloring_book.prompt}`,
  })),
})
type Request = { prompt: string; input: string; ask: string }
export let story = (db: Store, runtime: Runtime) => async (book: Book) => {
  if (!book.coloring_book.prompt.trim()) {
    throw new Refusal('Save the idea you want your book to tell first.')
  }
  let input = sha256(JSON.stringify([fingerprint(book), book.doc.body])),
    asked = book.story_request as Request | undefined,
    cleared = async () =>
      await db.apply([{
        entity: book.entity,
        story_request: null,
        $was: was(book, ['story_request']),
      }])
  if (asked && asked.input !== input) {
    await cleared()
    throw new Refusal(
      'Your idea or story changed while this suggestion was being written. Keep your edit, or ask for another suggestion.',
    )
  }
  let result: Story | undefined
  if (runtime.preview) result = fixture(book)
  else if (!asked) {
    let [style] = await db.query(
      `.entity.eid=${book.coloring_book.style}&?coloring_style`,
    )
    await db.apply([{
      entity: book.entity,
      story_request: {
        prompt: prompt(
          book,
          style?.coloring_style as Record<string, unknown> ?? {},
        ),
        input,
        ask: crypto.randomUUID(),
      },
      $was: {
        ...was(book, ['doc', 'coloring_book']),
        story_request: { ask: null },
      },
    }])
    return { pending: true }
  } else {
    let [build] = await db.query(
      `.build.for=${book.entity.eid}&.build.builder=${STORY}&?build&?failed`,
    )
    let [take] = build?.failed ? [] : build
      ? await db.query(
        `.built.build=${build.entity.eid}&.built.current=true&?story_suggestion`,
      )
      : []
    if (!build?.failed && !take) return { pending: true }
    try {
      result = checked(take!.story_suggestion as Story)
    } catch {
      // A suggestion that failed or is not a story is asked for again.
      await cleared()
      throw new Refusal(
        'The story could not be suggested. Your saved idea is kept.',
      )
    }
  }
  let existing = await db.query(`.coloring_page.book=${book.entity.eid}`)
  await db.apply([
    ...layout(book.entity.eid, ordered(existing as Page[]), result),
    {
      entity: book.entity,
      doc: { body: words(result) },
      coloring_book: {
        ...(book.coloring_book.character || !result.character
          ? {}
          : { character: result.character }),
      },
      story_request: null,
      book_print_preparation: null,
      book_print_review: null,
      book_print_quote: null,
      $was: was(book, ['doc', 'coloring_book', 'story_request']),
    },
  ])
  return { pending: false }
}
