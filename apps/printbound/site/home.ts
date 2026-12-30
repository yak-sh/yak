/** Storefront. The book, ordering choices and sample are available before
 * garden.js adds the page turns, moving light and gift cover lettering. */
import { Fragment, type FunctionComponent, h } from 'preact'
import { Button } from '@yaks/ui/parts'
import { custom, extra, money, pricing } from '../offer.ts'
import { Head } from './frame.ts'
import { SendForm } from './send.ts'
import { Band, Bookshot, Copy, Hero } from './parts.ts'
import { SHOTS } from './shots.ts'
import garden from '../look/garden.css' with { type: 'text' }

let HARDCOVER = money(pricing.hardcover), SOFTCOVER = money(pricing.softcover)
let PAPERBACK = money(pricing.paperback)
let CUSTOM = money(custom.subtotal)
let EXTRA = money(extra('hardcover')), EXTRA_PAPERBACK = money(extra('text'))

// Where a person's assistant reaches PrintBound, as the setup guide gives it.
let MCP = 'https://printbound.net/mcp'

// What a visitor tells their AI to print a book.
let SAY = 'Print my book with PrintBound.'
let MAKE = 'Help me make a book with PrintBound.'

let HEAD = 'PrintBound — Custom picture books and book printing'
let DESCRIPTION =
  `Make your child, pet or grandparent the star of a ${custom.pages}-page hardcover picture book for ${CUSTOM} plus shipping and any sales tax, with extra copies ${EXTRA} each. Or print a book from a PDF, ChatGPT or Claude.`

// What an engine reads of the page: no ratings or review counts until there
// are some.
let data = (home: string) => ({
  '@context': 'https://schema.org',
  '@type': 'Service',
  'name': 'PrintBound',
  'url': home,
  'description': DESCRIPTION,
  'image': home + 'og.png',
  'offers': {
    '@type': 'AggregateOffer',
    'lowPrice': PAPERBACK.slice(1),
    'priceCurrency': 'USD',
    'description':
      `Custom picture books ${CUSTOM}. Print your own hardcover from ${HARDCOVER}, a softcover picture book from ${SOFTCOVER}, or a paperback from ${PAPERBACK}. Extra copies from ${EXTRA} for a hardcover or ${EXTRA_PAPERBACK} for a paperback. Shipping and applicable tax are extra.`,
    'availableDeliveryMethod': 'https://schema.org/ParcelService',
    'eligibleRegion': { '@type': 'Country', 'name': 'US' },
  },
  'publisher': {
    '@type': 'Organization',
    'name': 'PrintBound',
    'url': home,
    'email': 'hello@printbound.net',
  },
})

let PAGES = [
  [
    'page-dance',
    'Sample page: Maya dances in the moonlit garden among glowing blue flowers, with the words ‘Dance, Maya, dance!’ lettered in big glowing letters across the night sky.',
  ],
  [
    'page-goodnight',
    'Sample page: Maya kneels beside a glowing blue flower under a moonbeam, with the line ‘“Goodnight, garden,” whispered Maya.’ lettered into the night sky.',
  ],
  [
    'page-theend',
    'Last sample page: Maya waves goodbye in the moonlit garden as the words ‘The End’ appear in firefly lights across the starry sky.',
  ],
]

let FAQ = [
  [
    'Do I need an AI account?',
    'No. You can write a picture book with our AI here or upload a finished PDF. If you prefer to print directly from your own chat, connect PrintBound to ChatGPT, Claude or another AI that supports custom MCP connectors.',
  ],
  [
    'When do I see my preview?',
    'For a custom book, you can read sample pages and descriptions of the pictures in the chat. Change the draft until you’re ready to order. After payment, we illustrate the book and send a preview of every page. You can request one round of small fixes before you approve it. If you bring a finished book, you see the full preview before you pay.',
  ],
  [
    'Will pictures from ChatGPT look sharp in print?',
    'Yes, if they are big enough. PrintBound checks every picture at the size it will print and tells you before you order if a page would come out blurry. For a 9×7 page, ask ChatGPT for about 2784×2176 pixels; the free guide shows how.',
  ],
  [
    'What is the book like?',
    'A picture book is a 9×7-inch hardcover like the ones sold in bookstores, printed in full color on coated paper. A text-only book is a 6×9-inch paperback printed in black and white. Want something else? Choose any of 16 sizes, from pocket to 11×8.5 landscape; a paperback, hardcover, linen hardcover with a dust jacket, coil binding that lies flat or a stapled booklet; black and white or color; white, cream or coated paper; and a gloss or matte cover. The price follows what you choose.',
  ],
  [
    'What does shipping cost, and when will it arrive?',
    'We ship to the lower 48 US states. You see shipping prices and any sales tax before you pay. Copies in one order ship together, so order them together to share shipping. For a custom book, allow time for us to make the book and for you to review it before printing. We can’t promise a delivery date.',
  ],
]

const paths = {
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14',
  chat:
    'M20 11a8 8 0 0 1-8 8H9l-5 3 1-6a8 8 0 1 1 15-5ZM9 11h.1m2.9 0h.1m2.9 0h.1',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  right: 'M3 12h17m-6-6 6 6-6 6',
  left: 'M21 12H4m6 6-6-6 6-6',
  close: 'M5 5l14 14M5 19 19 5',
  pause: 'M9 6v12m6-12v12',
  play: 'M7 5v14l11-7Z',
  pen:
    'm3 21 3-9L21 3l-9 15ZM3 21l7-7m-1-1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M14 8l3 3',
  parcel: 'm3 7 9-4 9 4v11l-9 4-9-4ZM3 7l9 4 9-4m-9 4v11m-4-17 9 4v4',
}
let glyph = (key: keyof typeof paths) =>
  h('svg', {
    class: 'Mark Mark-' + key,
    width: 21,
    height: 21,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.7,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': true,
    focusable: 'false',
  }, h('path', { d: paths[key] }))

// Each book idea has a matching gold stamp.
let motifs = [
  'M50 9a33 33 0 1 0 31 48A28 28 0 0 1 50 9ZM70 8q1 12 11 13-10 2-11 13-2-11-11-13 9-1 11-13ZM33 33q0 7 5 8-5 1-5 8-1-7-6-8 5-1 6-8Z',
  'M18 73Q58 78 82 73M37 74q14-8 10-36m16 36q-14-8-10-36M28 57Q6 45 21 34 16 17 34 19 48-3 64 19q15-4 15 13 17 11-6 25M47 59 30 38m23 15 16-20M50 30v-7M40 18l2 6M25 32l5-4m32-2 7-1M73 44l3-3',
  'M14 41h72Q79 72 50 72T14 41ZM38 74h24M17 49h66M48 41Q14 26 27 13q13-9 28 28ZM38 10l20 30M63 37Q65 15 80 14q0 13-17 23ZM64 26q-10-8-4-17 9 3 4 17Z',
  'M7 65 36 20l10 16 13-23 33 52ZM34 58l12-22m-24 6 13-4 4 7m9-12 12 5 5-9 8 7M11 73h51m7 0h10M20 15a6 6 0 1 0 .1 0Z',
]
let gifts = [
  [
    'Picture book',
    'Maya',
    'and the Moon Garden',
    'a child exploring a moonlit garden with a firefly',
    'Dusk',
  ],
  [
    'Memoir',
    'Eleanor',
    'A Life in Stories',
    'family stories and memories, told in the first person',
    'Pine',
  ],
  [
    'Cookbook',
    'Rose',
    'At My Table',
    'the family recipes and the people who passed them down',
    'Wine',
  ],
  [
    'Travel journal',
    'Elliot',
    'The Long Way Home',
    'a journey told through favorite stops and small discoveries',
    'Sea',
  ],
]

let arc = (key: string, name: string) =>
  h('a', { href: key, class: 'Thread' }, name, glyph('right'))

export let HomeHead: FunctionComponent<{ base: string }> = ({ base }) =>
  h(
    Fragment,
    {},
    h(Head, {
      base,
      head: HEAD,
      description: DESCRIPTION,
      path: '',
      data: data(base),
    }),
    h('style', { dangerouslySetInnerHTML: { __html: garden } }),
  )

export let Home: FunctionComponent<{ base: string; photos?: boolean }> = (
  { base, photos },
) => {
  let to = (path = '') => base + path
  let action = (path: string, name: string, accent = false) =>
    h(
      Button,
      { href: to(path), mod: accent ? 'go' : undefined },
      glyph(path === '#pdf' ? 'upload' : 'book'),
      name,
    )
  let make = action(
    'make-your-book',
    photos ? 'Start with a photo' : 'Start my book',
    true,
  )
  let pdf = action('#pdf', 'Print a PDF')
  let guide = 'make-a-picture-book-in-chatgpt'
  let setup = 'print-from-chatgpt-or-claude'
  let intro = (small: string, title: string, id: string) =>
    h(
      'div',
      { class: 'Chapter' },
      h(Band.Eyebrow, {}, small),
      h(Band.Title, { id }, title),
    )
  return h(
    'main',
    { id: 'main', class: 'Moon' },
    h(
      Hero,
      { 'aria-labelledby': 'garden-title' },
      h(
        'picture',
        { class: 'Grove', 'aria-hidden': true },
        h('source', {
          media: '(max-width: 800px)',
          srcset: to('img/garden-tall.webp'),
        }),
        h('img', {
          src: to('img/garden.webp'),
          alt: '',
          decoding: 'async',
          fetchpriority: 'high',
        }),
      ),
      h('canvas', { class: 'Sky', 'aria-hidden': true }),
      h(
        Hero.Inner,
        {},
        h(
          Hero.Copy,
          {},
          h(Band.Eyebrow, {}, 'Custom picture books'),
          h(
            Hero.Title,
            { id: 'garden-title' },
            'We make ',
            h(Hero.Spark, {}, 'your book.'),
          ),
          h(
            Hero.Sub,
            {},
            photos
              ? `Add a photo of your child, pet or grandparent. We’ll draw them as the star of a ${custom.pages}-page hardcover picture book.`
              : `Make your child, pet or grandparent the star of a ${custom.pages}-page hardcover picture book.`,
            ' Write the story with our AI.',
          ),
          h(
            Hero.Note,
            {},
            h('strong', {}, CUSTOM),
            ` plus shipping and any sales tax. Extra copies ${EXTRA} each, to give to grandparents. No AI account needed.`,
            h(
              'span',
              {},
              'Includes a full preview and one round of small fixes. A person checks every page before printing.',
            ),
          ),
          h(Hero.Actions, {}, make, pdf),
          h(
            Hero.Note,
            {},
            'Using ChatGPT or Claude? ',
            h('a', { href: to('#chat') }, 'Print from chat'),
          ),
        ),
        h(
          Bookshot,
          {},
          h(
            'a',
            {
              class: 'Peek',
              href: to('#proof'),
              'aria-label': 'Look inside Maya & the Moon Garden',
              'data-open-book': '',
            },
            h(
              'span',
              { class: 'Float' },
              h(
                Bookshot.Book,
                { as: 'span' },
                h('span', { class: 'Ribbon' }),
                h(Bookshot.Cover, {
                  src: to('img/cover.webp'),
                  width: 1120,
                  height: 860,
                  fetchpriority: 'high',
                  alt:
                    'Maya & the Moon Garden. A girl in a yellow raincoat discovers a glowing gate among blue flowers.',
                }),
                h(Bookshot.Spine, { 'aria-hidden': true }),
                h('span', { class: 'Foil' }),
              ),
            ),
            h(
              'span',
              { class: 'Look' },
              glyph('book'),
              'Look inside',
              glyph('right'),
            ),
          ),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'Motion',
          hidden: true,
          'aria-label': 'Pause animation',
          title: 'Pause animation',
        },
        glyph('pause'),
        glyph('play'),
      ),
    ),
    h(
      'section',
      { class: 'Bind', id: 'how', 'aria-label': 'How it works' },
      h(
        'ol',
        {},
        [
          [
            'pen',
            'Write together',
            photos
              ? 'Adjust the character drawings and story in chat.'
              : 'Read sample pages and revise the draft.',
          ],
          [
            'book',
            'Check every page',
            'After you pay, review the full book.',
          ],
          [
            'parcel',
            'Get it in the mail',
            'We print and mail the book you approve.',
          ],
        ].map(([mark, name, detail]) =>
          h(
            'li',
            { key: mark },
            h('span', { class: 'Seal' }, glyph(mark as keyof typeof paths)),
            h('div', {}, h('strong', {}, name), h('span', {}, detail)),
          )
        ),
      ),
    ),
    h(
      Band,
      { id: 'start', 'aria-labelledby': 'start-title' },
      h(
        Band.Inner,
        {},
        intro(
          'Print your own book',
          'Bring a book from a chat or PDF.',
          'start-title',
        ),
        h(
          'div',
          { class: 'Routes' },
          h(
            'div',
            {
              class: 'Choices',
              role: 'group',
              'aria-label': 'Choose the source of your book',
            },
            h(
              'a',
              { href: to('#chat'), 'aria-controls': 'chat' },
              glyph('chat'),
              'My AI chat',
            ),
            h(
              'a',
              { href: to('#pdf'), 'aria-controls': 'pdf' },
              glyph('upload'),
              'In a PDF',
            ),
          ),
          h(
            'section',
            { id: 'chat', 'aria-label': 'Print from a chat' },
            h('h3', {}, 'Connect PrintBound once.'),
            h(
              'p',
              {},
              'Follow the steps for ',
              h('a', { href: to(setup + '#chatgpt') }, 'ChatGPT'),
              ' or ',
              h('a', { href: to(setup + '#claude') }, 'Claude'),
              '. Paste the request that fits your book.',
            ),
            h(Copy, { label: 'I have a book', text: SAY, mod: 'say' }),
            h(Copy, { label: 'I’m starting a book', text: MAKE, mod: 'say' }),
            h(
              'details',
              {},
              h('summary', {}, 'Using another AI assistant?'),
              h(
                'p',
                {},
                'If it supports custom connectors, add PrintBound with this MCP server address and sign in with your email.',
              ),
              h(Copy, { label: 'Server address', text: MCP }),
            ),
            arc(to(guide), 'How to make a picture book in ChatGPT'),
          ),
          h(
            'section',
            { id: 'pdf', 'aria-label': 'Print from a PDF' },
            h('h3', {}, 'Preview your PDF in the studio.'),
            h('p', {}, 'Upload your pages, add a cover and check the price.'),
            h(
              Button,
              { href: to('studio#new'), mod: 'go' },
              glyph('upload'),
              'Upload a PDF',
            ),
            h('hr', {}),
            h('h3', {}, 'Prefer a hand with it?'),
            h(
              'p',
              {},
              'Send us your PDF here. We’ll review it by hand and email a preview, price and payment link. ',
              h(
                'a',
                { href: to('send-your-book') },
                'Send a separate cover or note.',
              ),
            ),
            h(SendForm, { base, brief: true }),
          ),
        ),
      ),
    ),
    h(
      Band,
      { id: 'make', mod: 'night', 'aria-labelledby': 'make-title' },
      h(
        Band.Inner,
        { id: 'gifts' },
        h(
          'div',
          { class: 'GiftWords' },
          intro('Gift ideas', 'Whose name goes on the cover?', 'make-title'),
          h(
            'p',
            {},
            'A bedtime adventure, a grandparent’s stories, the recipes everyone asks for. Try a name on one of these sample covers.',
          ),
          h(
            'div',
            { class: 'Genres', role: 'group', 'aria-label': 'Book idea' },
            gifts.map(([kind], i) =>
              h('button', {
                key: kind,
                type: 'button',
                'data-genre': i,
                'aria-pressed': i === 0 ? 'true' : 'false',
              }, kind)
            ),
          ),
          h('label', { for: 'lettering' }, 'Name on the book'),
          h('input', {
            id: 'lettering',
            type: 'text',
            dir: 'auto',
            placeholder: gifts[0][1],
            maxlength: 30,
            autocomplete: 'off',
            spellcheck: false,
          }),
        ),
        h(
          'div',
          { class: 'Keepsake' },
          h(
            'div',
            {
              class: 'Cloth',
              'data-color': gifts[0][4],
              role: 'img',
              'aria-label': 'Sample cover. Maya and the Moon Garden',
            },
            h(
              'div',
              { class: 'Stamp' },
              h('span', {}, '✦'),
              h('strong', { dir: 'auto' }, gifts[0][1]),
              h('em', {}, gifts[0][2]),
              h('svg', {
                viewBox: '0 0 100 84',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': 1.6,
                'stroke-linejoin': 'round',
                'stroke-linecap': 'round',
              }, h('path', { d: motifs[0] })),
              h('span', {}, '·  ✧  ·'),
            ),
          ),
          h(
            'span',
            { class: 'GiftCaption' },
            'Cover idea only. We don’t save the name.',
          ),
        ),
        h(
          'div',
          { class: 'Inspiration' },
          h(
            'details',
            {},
            h('summary', {}, 'Get a writing prompt for a new book'),
            h(Copy, {
              label: 'Start a new chat',
              text: `${MAKE} A picture book for ${
                gifts[0][1]
              }. Ask what makes this child one of a kind and build the story around that. Before writing or drawing, read PrintBound’s storybook_guide or ${
                to('llms.txt')
              } and follow it from the first questions through the wraparound cover.`,
            }),
            arc(to(guide), 'Read the picture book guide'),
          ),
        ),
        h('script', {
          type: 'application/json',
          id: 'ideas',
          dangerouslySetInnerHTML: {
            __html: JSON.stringify({ gifts, motifs }),
          },
        }),
      ),
    ),
    h(
      Band,
      { id: 'pricing', 'aria-labelledby': 'pricing-title' },
      h(
        Band.Inner,
        {},
        intro('Pricing', 'Extra copies cost much less.', 'pricing-title'),
        h(
          'div',
          { class: 'Rates' },
          ([[
            CUSTOM,
            'We make your book.',
            '9 × 7 in',
            `Write with our AI. We illustrate your ${custom.pages}-page hardcover and include a preview and one round of small fixes.`,
            `${CUSTOM} includes your first copy. Extra copies are ${EXTRA} each.`,
            'make-your-book',
            'Start my book',
            SHOTS.hardcover,
          ], [
            HARDCOVER,
            'Print your hardcover.',
            '9 × 7 in',
            'We print your finished pages in full color on coated paper.',
            `Extra copies from ${EXTRA} each.`,
            '#pdf',
            'Upload a PDF',
            SHOTS.hardcover,
          ], [
            SOFTCOVER,
            'Print your softcover picture book.',
            '9 × 7 in',
            'We print your illustrated pages in full color with a flexible cover.',
            `Extra copies from ${EXTRA_PAPERBACK} each.`,
            '#pdf',
            'Upload a PDF',
            undefined,
          ], [
            PAPERBACK,
            'Print your paperback.',
            '6 × 9 in',
            'We print your own stories, memoir or family recipes in black and white.',
            `Extra copies from ${EXTRA_PAPERBACK} each.`,
            '#chat',
            'Print from chat',
            undefined,
          ]] as const).map((
            [price, kind, size, note, more, path, link, shot],
          ) =>
            h(
              'article',
              { key: kind },
              shot && h('img', {
                src: to(shot.file),
                width: shot.width,
                height: shot.width,
                loading: 'lazy',
                alt: 'Maya & the Moon Garden as a 9 × 7 hardcover.',
              }),
              h('h3', {}, kind),
              h(
                'p',
                {},
                path !== 'make-your-book' && 'from ',
                h('strong', {}, price),
              ),
              h('p', {}, size, ' · ', note),
              h('p', {}, more),
              arc(to(path), link),
            )
          ),
        ),
        h(
          Band.Note,
          {},
          'Prices are for your first copy. Each extra copy costs less, whether you order it with the first or later. Order copies together to share shipping. Shipping and any sales tax are extra. We ship to the lower 48 US states. You see the total before you pay.',
        ),
      ),
    ),
    h(
      Band,
      { mod: 'paper', id: 'proof', 'aria-labelledby': 'proof-title' },
      h(
        Band.Inner,
        {},
        intro(
          'Inside our sample book',
          'Maya & the Moon Garden',
          'proof-title',
        ),
        h(
          Band.Lede,
          {},
          'We made this 9 × 7 hardcover in ChatGPT, with the words drawn right into the pictures. Here are a few of its pages.',
        ),
        h(
          'figure',
          { class: 'Album' },
          h(
            'a',
            {
              href: to('img/spread.webp'),
              'data-open-book': '',
              'aria-label': 'Open sample pages',
            },
            h('img', {
              src: to('img/spread.webp'),
              width: 1680,
              height: 653,
              loading: 'lazy',
              alt:
                'Maya and the firefly water the moonflowers. Maya follows the firefly through a silver gate.',
            }),
          ),
          h(
            'div',
            {},
            PAGES.map(([name, alt], i) =>
              h(
                'a',
                {
                  key: name,
                  href: to('img/' + name + '.webp'),
                  'data-open-book': i + 1,
                },
                h('img', {
                  src: to('img/' + name + '.webp'),
                  width: 1120,
                  height: 860,
                  loading: 'lazy',
                  alt,
                }),
              )
            ),
          ),
        ),
        h(Band.Actions, {}, arc(to(guide), 'Make a picture book like this')),
        h(
          Band.Note,
          {},
          'Printed with us? ',
          h('a', {
            href: 'mailto:hello@printbound.net?subject=My%20PrintBound%20book',
          }, 'Send us a photo'),
          ' and, with your permission, we’ll show it here.',
        ),
      ),
    ),
    h(
      Band,
      { id: 'faq', 'aria-labelledby': 'faq-title' },
      h(
        Band.Inner,
        {},
        h(Band.Title, { id: 'faq-title' }, 'Common questions.'),
        h(
          'details',
          {},
          h('summary', {}, 'Can I come back to my draft?'),
          h(
            'p',
            {},
            'Yes. We save your conversation. Use the same browser to ',
            h('a', { href: to('make-your-book') }, 'return to your book'),
            ' and keep working on it. Ask for changes until you’re ready to order.',
          ),
        ),
        ...FAQ.map(([question, answer]) =>
          h(
            'details',
            { key: question },
            h('summary', {}, question),
            h('p', {}, answer),
          )
        ),
        h(
          'details',
          {},
          h('summary', {}, 'Is my book private?'),
          h(
            'p',
            {},
            'We use your words and pictures only to make and print your book. For a custom book, OpenAI processes the details and photos you share. We never sell your data. See our ',
            h('a', { href: to('privacy') }, 'Privacy Policy'),
            '.',
          ),
        ),
        h(Band.Actions, {}, make, pdf),
      ),
    ),
    h(
      'dialog',
      { class: 'Reader', 'aria-labelledby': 'reader-title' },
      h(
        'div',
        { class: 'ReaderTop' },
        h('h2', { id: 'reader-title' }, 'Maya & the Moon Garden'),
        h('button', {
          type: 'button',
          'aria-label': 'Close book',
          class: 'Shut',
        }, glyph('close')),
      ),
      h('div', { class: 'BookDesk' }, h('div', { class: 'Leaves' })),
      h(
        'div',
        { class: 'Controls' },
        h('button', {
          type: 'button',
          class: 'Previous',
          'aria-label': 'Previous page',
        }, glyph('left')),
        h('span', { role: 'status', 'aria-live': 'polite' }),
        h('button', {
          type: 'button',
          class: 'Next',
          'aria-label': 'Next page',
        }, glyph('right')),
      ),
      h(
        'a',
        { href: to(guide), class: 'Afterword' },
        'Make a picture book like this',
      ),
    ),
  )
}
