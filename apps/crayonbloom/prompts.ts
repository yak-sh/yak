import { photoScene, photoSheet, references } from '@yaks/print/illustration'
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
