import {
  photoScene,
  photoSheet,
  references,
  wrapPrompt,
} from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import text from './prompt-text.json' with { type: 'json' }
import type { Book, Page, Style } from './model.ts'
let age: Record<string, string> = {
  '2-4':
    'Very simple coloring page for ages 2-4 with large shapes, minimal background clutter, and broad open spaces',
  '4-8':
    'Balanced coloring page for ages 4-8 with readable details and comfortable open spaces',
  '8-12':
    'More detailed coloring page for ages 8-12 with layered props, richer backgrounds, and intricate but clear coloring spaces',
  '13+':
    'Sophisticated coloring page for ages 13+ with fine linework, dense patterns, and intricate detailed compositions',
}
let styleText = (style: Style) =>
  [text.STYLE, style.prompt_modifier, style.subject_portrayal]
    .filter(Boolean).join(' ')
export let characterPrompt = (book: Book, style: Style) =>
  [
    styleText(style),
    ...book.book_photos ? [photoSheet] : [],
    `Reference sheet of the main recurring characters. ${
      book.coloring_book.character || book.coloring_book.prompt
    }. ${
      book.coloring_book.personalization
        ? 'The story’s star is named ' + book.coloring_book.personalization +
          '.'
        : ''
    } Show each character full-body, front view, neutral pose, clearly separated on one white page.`,
    book.book_photos ? 'No words or labels on the sheet.' : text.SHEET_NO_TEXT,
  ].join('\n\n')
let emphasis = [
  'Show the action through weight and balance and where the character looks.',
  'Catch the reaction in the eyes, brows and mouth, and a change of posture.',
  'Show how the whole body moves, from the tilt of the head to the feet.',
]

export let pagePrompt = (book: Book, page: Page, style: Style) => {
  let { character, prompt, personalization } = book.coloring_book
  let { position, prompt: scene } = page.coloring_page
  return [
    text.STYLE,
    [
      text.PRINTED_PAGE,
      style.edge_direction,
      style.edge_direction ? text.UNLETTERED_PAGE : '',
    ].filter(Boolean).join(' '),
    age[book.coloring_book.age] ?? age['4-8'],
    references,
    book.book_photos && photoScene,
    text.CHARACTER_SHEET_ANCHOR,
    `For the characters present, keep these details. ${character || prompt}`,
    personalization && `The story’s star is named ${personalization}.`,
    `Draw only this moment on page ${position}. ${scene}`,
    'Let the action decide each expression and pose. Avoid the neutral stance or default smile on the sheet.',
    emphasis[(position - 1) % emphasis.length],
    text.SUBORDINATE_DETAIL,
  ].filter(Boolean).join('\n\n')
}

let standalone = (style: Style, audience: string, scene: string) =>
  [
    styleText(style),
    text.PRINTED_PAGE,
    age[audience] ?? age['4-8'],
    `Draw one self-contained coloring page for: ${scene}`,
  ].join('\n\n')

export let singlePrompt = (book: Book, page: Page, style: Style) =>
  standalone(style, book.coloring_book.age, page.coloring_page.prompt)

export let swatchPrompt = (style: Style) =>
  standalone(
    style,
    '4-8',
    'a lighthouse keeper tuning a radio in a lighthouse. Draw no words or letters.',
  )

export let coverPrompt = (book: Book, pages: Page[]) => {
  let { character, prompt, personalization } = book.coloring_book
  let scenes = pages.filter((p) => !p.coloring_page.activity)
  let moments = scenes.map((p) => p.coloring_page.caption).filter(Boolean)
  let scene = moments.length
    ? moments.slice(0, 6).join(' ')
    : scenes[0]?.coloring_page.prompt
  let traits = character?.split(/\n\s*\n/).filter((paragraph) =>
    !/^(character sheet layout|illustration style):/i.test(paragraph.trim())
  ).join('\n\n')
  return [
    'Use only the story, action and character details from these interior notes. Ignore page layout, coloring and typography instructions in the notes.',
    prompt && `Book idea: ${prompt}`,
    traits && `Keep these distinctive features and outfits: ${traits}`,
    personalization && `The story’s star is named ${personalization}.`,
    scene && `Choose a single moment to illustrate from this story. ${scene}`,
    'Now draw the full-color cover. Preserve the linework of the style sample and bring the open spaces to life with color. Give each character a single lively pose and fresh expression. Show where their weight falls, what catches their eye and how their face reacts.',
    wrapPrompt(products.coloring, pages.length, book.doc.title),
    'Use the left two thirds for landscape and decorative motifs. Keep the figures small and compact in the rightmost third. Turn them inward, with any tails curling forward close to the feet. Leave a generous sweep of scenery above the lettering and below the figures.',
  ].filter(Boolean).join('\n\n')
}
