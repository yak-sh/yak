/** The studio's screens, each a function of what was last drawn: the shelf
 * of a person's books, and the editor of one, where an idea becomes a story,
 * pages and a printed copy. They fetch nothing and hold nothing; what a
 * press or a keystroke means is the page's (run.ts), which hears them by
 * the roles written here (`data-source`, `data-act` and the rest).
 *
 * A field shows the saved value it was drawn with and is the person's from
 * then on, so it takes a `defaultValue`. Everything typed in sits under one
 * key, the draw's number: a new draw puts every field back to what is
 * saved, and a new notice touches none of them. */
import { Fragment, h } from 'preact'
import {
  Button,
  Card,
  Cards,
  Check,
  Empty,
  Field,
  Form,
  More,
  Notice,
  State,
} from '@yaks/ui/parts'
import { LightboxShell } from '@yaks/ux/lightbox'
import { Desk } from '../look/parts/Desk.ts'
import { Kicker } from '../look/parts/Kicker.ts'
import { Lead } from '../look/parts/Lead.ts'
import { Tray } from '../look/parts/Tray.ts'
import { Bottom, type Place, Top } from '../pages/chrome.ts'
import { Labeled, options, press } from './kit.ts'
import { type Chat, Write } from './chat.ts'
import { Leaves } from './leaves.ts'
import { Receipt } from './receipt.ts'
import { Print } from './print.ts'
import type { Book, Leaf, Offered, OnShelf, Settings } from './rows.ts'

/** What the studio shows: the last draw of a screen, and the line it says
 * back. */
export type Studio = {
  place: Place
  /** nothing until the first read answers */
  screen: 'opening' | 'shelf' | 'book'
  /** counts the draws; a new one puts every field back to what is saved */
  drawn: number
  /** a person is signed in, so there is no sign-in to offer */
  signed: boolean
  settings: Settings | null
  shelf: OnShelf[]
  /** the book being edited, once it has been saved */
  book: Book | null
  pages: Leaf[]
  /** what a new book's idea starts as */
  idea: string
  /** the finished pages offered for gathering, once asked for */
  gather: Offered[] | null
  chat?: Chat
  preparing?: boolean
  /** asked to confirm deleting the book, with why it was refused */
  discarding?: { error?: string } | null
  notice: { text: string; negative?: boolean }
}

let Said = ({ text, negative }: Studio['notice']) =>
  h(
    Notice,
    { role: 'status', 'aria-live': 'polite', mod: negative && 'negative' },
    text,
  )

/** How a book stands on the shelf: its tone, and the words for it. */
let stands = (book: OnShelf): [string | undefined, string] =>
  book.book_print_receipt
    ? ['positive', 'Print receipt saved']
    : book.book_print_review
    ? ['info', 'Print preview ready']
    : [undefined, 'Saved on your shelf']

/** A person's books, and where a new one starts. */
export let Shelf = ({ place, settings, shelf, notice }: Studio) =>
  h(
    Desk,
    {},
    h(
      Desk.Head,
      {},
      h(Kicker, { mod: 'dot' }, 'Coloring studio'),
      h(Desk.Title, {}, 'Your bookshelf'),
      h(
        Lead.Lede,
        {},
        settings?.photos
          ? 'Pick up your conversation or add photos of who’s in the next book.'
          : 'Pick up where you left off or start with your kid’s next idea.',
      ),
      settings?.preview && h(
        Notice,
        { mod: 'fine' },
        'Books on this shelf use sample drawings and stories.',
      ),
    ),
    h(Said, notice),
    h(
      Desk.Row,
      {},
      h(Button, {
        mod: 'go',
        href: place.at('/studio/new'),
        'data-route': '',
      }, 'Start a new book'),
      h(
        Button,
        { href: place.at('/free_pages/resume') },
        'Resume a free page',
      ),
    ),
    shelf.length
      ? h(
        Cards,
        {},
        shelf.map((book) => {
          let [tone, said] = stands(book)
          return h(
            Card,
            {
              mod: ['button', 'book'],
              href: place.at('/studio/book/' + book.entity.eid),
              'data-route': '',
            },
            h(
              Desk.Kind,
              {},
              MODES.find(([mode]) => mode == book.coloring_book.mode)?.[1] ??
                'Coloring book',
            ),
            h(Card.Title, {}, book.doc.title),
            h(Card.Sub, {}, book.coloring_book.prompt),
            h(State, { mod: tone }, said),
          )
        }),
      )
      : h(
        Empty,
        {},
        h(Empty.Title, {}, 'What would your kid like to color?'),
        h(
          'p',
          {},
          settings?.photos
            ? 'Start a new book with a photo of your kid, a pet or a grandparent. Astra will help you turn the photo into a coloring adventure.'
            : 'Start a new book with a sentence, like “A mouse takes a rocket to the moon.” We’ll save your idea here.',
        ),
      ),
  )

let MODES: [string, string][] = [
  ['story', 'Story coloring book'],
  ['coloring', 'Coloring book'],
  ['free', 'Free coloring page'],
]
let AGES: [string, string][] = [
  ['2-4', 'Ages 2–4'],
  ['4-8', 'Ages 4–8'],
  ['8-12', 'Ages 8–12'],
  ['13+', 'Ages 13 and up'],
]

/** The idea a book is made from. Its hidden `body` carries the story, which
 * is written in the card beside it, into the same save. */
let Idea = ({ settings, book, idea, pages }: Studio) => {
  let s = book?.coloring_book,
    styles = settings?.styles ?? [],
    replacing = book?.doc.body || pages.length
  return h(
    Card,
    {},
    h(
      Card.Head,
      {},
      h(Desk.Step, {}, '1'),
      h(Card.Title, {}, 'Your kid’s idea'),
    ),
    h(
      Form,
      { 'data-source': true },
      h(Labeled, {
        id: 'idea-prompt',
        title: 'What happens in the picture?',
        name: 'prompt',
        placeholder: 'Mira and a mouse take a rocket to the moon for a picnic.',
        lines: true,
        defaultValue: s?.prompt ?? idea,
      }),
      h(Labeled, {
        id: 'idea-title',
        title: 'Book title',
        name: 'title',
        placeholder: 'e.g. A Picnic on the Moon',
        defaultValue: book?.doc.title,
      }),
      h(
        Form.Line,
        {},
        h(
          Labeled,
          {
            id: 'idea-mode',
            title: 'What are you making?',
            name: 'mode',
            choose: true,
          },
          options(MODES, s?.mode ?? 'story'),
        ),
        h(
          Labeled,
          { id: 'idea-age', title: 'Age range', name: 'age', choose: true },
          options(AGES, s?.age ?? '4-8'),
        ),
      ),
      h(
        Labeled,
        { id: 'idea-style', title: 'Art style', name: 'style', choose: true },
        options(
          styles.map((style) => [style.entity.eid, style.doc.title]),
          s?.style ?? styles[0]?.entity.eid,
        ),
      ),
      h(
        More,
        { open: !!(s?.character || s?.personalization || s?.dedication) },
        h(More.Summary, {}, 'Character details and dedication'),
        h(
          More.Body,
          {},
          h(Labeled, {
            id: 'idea-character',
            title: 'What does the character look like?',
            name: 'character',
            placeholder: 'e.g. Curly hair and round glasses',
            optional: true,
            defaultValue: s?.character,
          }),
          h(Labeled, {
            id: 'idea-personalization',
            title: 'Character’s first name',
            name: 'personalization',
            placeholder: 'e.g. Mira',
            optional: true,
            defaultValue: s?.personalization,
          }),
          h(Labeled, {
            id: 'idea-dedication',
            title: 'Dedication',
            name: 'dedication',
            placeholder: 'For Mira, my favorite astronaut',
            optional: true,
            defaultValue: s?.dedication,
          }),
        ),
      ),
      h(Form.Hidden, { name: 'body' }),
      h(
        Form.Actions,
        {},
        press(
          'story',
          replacing ? 'Replace story and pages' : 'Suggest a story',
          { mod: replacing ? undefined : 'go' },
        ),
        h(Button, { type: 'submit', mod: 'quiet' }, 'Save idea'),
      ),
      h(Form.Hint, {}, 'Your idea and story save as you type.'),
    ),
  )
}

/** The finished pages a person may gather into this book. */
let Gather = ({ gather }: { gather: Offered[] }) =>
  h(
    Form,
    { 'data-collection-form': true },
    gather.map((item) =>
      h(
        Check,
        {},
        h(Check.Input, {
          type: 'checkbox',
          name: 'page',
          value: item.page.entity.eid,
        }),
        `${item.title} · page ${item.page.coloring_page.position}`,
      )
    ),
    !gather.length &&
      h(Tray.Note, {}, 'Your shelf has no finished pages to gather yet.'),
    h(Form.Actions, {}, h(Button, { type: 'submit' }, 'Gather selected pages')),
  )

/** The story, a paragraph a scene, and what a saved book does with it:
 * become pages, take a puzzle, gather pages, go to print. */
let Story = ({ book, gather, pages, preparing }: Studio) => {
  let s = book?.coloring_book
  return h(
    Card,
    {},
    h(
      Card.Head,
      {},
      h(Desk.Step, { mod: 'story' }, '2'),
      h(Card.Title, {}, 'Your story'),
    ),
    h(
      Card.Sub,
      {},
      'For a book, leave a blank line between scenes. Each scene gets its own page.',
    ),
    h(Field, {
      lines: true,
      name: 'body',
      placeholder: 'Write or paste your story here…',
      rows: 6,
      'data-story-text': true,
      'aria-label': 'Your story',
      defaultValue: book?.doc.body ?? '',
    }),
    h(
      Desk.Row,
      {},
      press(
        'outline',
        pages.length ? 'Replace pages from story' : 'Make pages from story',
      ),
      press('draw', pages.length ? 'Draw saved pages' : 'Draw pages', {
        mod: pages.length || book?.doc.body ? 'go' : undefined,
        disabled: book?.chat?.pending || !!book?.page_drawing,
      }),
    ),
    book?.page_failed && [
      h(Notice, { mod: 'negative' }, book.page_failed.message),
      h(
        Desk.Row,
        {},
        press('retry_character', 'Try drawing the character again'),
      ),
    ],
    s?.mode == 'free' &&
      h(Desk.Row, {}, press('freebook', 'Build a book from this page')),
    book && [
      h(
        Tray,
        { mod: 'ruled' },
        h(Tray.Title, {}, 'Add a puzzle'),
        h(
          Desk.Row,
          {},
          press('puzzle', 'Maze', { 'data-kind': 'maze' }),
          press('puzzle', 'Dot-to-dot', { 'data-kind': 'connect_the_dots' }),
          s?.age != '2-4' &&
            press('puzzle', 'Word search', { 'data-kind': 'word_search' }),
        ),
      ),
      h(
        Tray,
        { mod: 'ruled' },
        h(Tray.Title, {}, 'Add saved pages'),
        h(Desk.Row, {}, press('choose', 'Choose pages from your shelf')),
        gather && h(Gather, { gather }),
      ),
      h(
        Tray,
        { mod: 'ruled' },
        h(Tray.Title, {}, 'Prepare for print'),
        preparing
          ? h(State, { mod: 'info' }, 'Preparing your preview…')
          : h(Desk.Row, {}, press('prepare', 'Prepare print document')),
        h(
          Tray.Note,
          {},
          'Review every page and the cover before you check the price with shipping.',
        ),
      ),
    ],
  )
}

let Consent = ({ book }: { book: Book }) =>
  h(
    Card,
    {},
    h(
      Check,
      {},
      h(Check.Input, {
        type: 'checkbox',
        'data-gallery': true,
        defaultChecked: !!book.gallery_consent,
      }),
      'I give CrayonBloom permission to share artwork from this book in the public gallery.',
    ),
    h(
      Card.Sub,
      {},
      'Sharing is optional. We review each page first. This choice won’t sign you up for emails.',
    ),
  )

/** Deleting asks once more, and says any refusal beside the press. */
let Delete = (
  { book, discarding }: { book: Book } & Pick<Studio, 'discarding'>,
) =>
  discarding
    ? h(
      Card,
      { 'aria-label': 'Delete this book' },
      h(Card.Title, {}, `Delete “${book.doc.title}”?`),
      h(
        Card.Sub,
        {},
        'The book, its pages and its photos leave your shelf. You can’t undo this from the studio.',
      ),
      discarding.error &&
        h(Notice, { mod: 'negative', role: 'alert' }, discarding.error),
      h(
        Desk.Row,
        {},
        press('delete', 'Delete book', { mod: 'danger' }),
        press('keep', 'Keep it'),
      ),
    )
    : h(
      Desk.Row,
      {},
      press('discard', 'Delete this book', { mod: ['quiet', 'danger'] }),
    )

/** One book: its idea beside its story, then its pages, its print and
 * whether its artwork may be shared. */
export let Editor = (s: Studio) =>
  h(
    Desk,
    {},
    h(
      Desk.Head,
      {},
      h(Button, {
        mod: 'quiet',
        href: s.place.at('/studio'),
        'data-route': '',
      }, '← Your shelf'),
      h(Desk.Title, {}, s.book?.doc.title ?? 'Start a coloring book'),
      s.settings?.preview && h(
        Notice,
        { mod: 'fine' },
        'This book uses sample drawings and stories.',
      ),
    ),
    h(Said, s.notice),
    h(Receipt, { receipt: s.book?.book_print_receipt?.receipt }),
    s.chat &&
      h(Write, {
        key: s.chat.place,
        chat: s.chat,
        place: s.place,
        book: s.book,
      }),
    h(
      Fragment,
      { key: s.drawn },
      h(Desk.Pair, {}, h(Idea, s), h(Story, s)),
      s.book && s.pages.length > 0 &&
        h(Leaves, { place: s.place, book: s.book, pages: s.pages }),
      h(Print, {
        place: s.place,
        book: s.book,
        signed: s.signed,
        pages: s.pages,
      }),
      s.book && !s.book.photos && h(Consent, { book: s.book }),
      s.book && h(Delete, { book: s.book, discarding: s.discarding }),
    ),
  )

let Opening = ({ notice }: Studio) =>
  h(Desk, {}, h('p', {}, 'Opening your saved ideas…'), h(Said, notice))

let SCREENS = { opening: Opening, shelf: Shelf, book: Editor }

/** The whole page: the header, the screen the address names, the footer. */
export let Page = (s: Studio) =>
  h(
    Fragment,
    {},
    h(Top, { place: s.place, account: !s.signed }),
    h(SCREENS[s.screen], s),
    h(Bottom, { place: s.place }),
    s.book && h(LightboxShell, {}),
  )
