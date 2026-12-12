/** Storefront. The book, ordering choices and sample are available before
 * garden.js adds the page turns, moving light and gift cover lettering. */
import { Fragment, type FunctionComponent, h } from 'preact'
import { Button } from '@yaks/ui/parts'
import { Head } from './frame.ts'
import { SendForm } from './send.ts'
import { Band, Bookshot, Copy, Hero } from './parts.ts'
import garden from '../look/garden.css' with { type: 'text' }

// What a book sells for before shipping, as a quote prices the least of each
// (pricing.ts: Lulu's cost plus the seller's $20 margin, rounded up to .99,
// and the hardcover floor): a hardcover of up to about 80 pages, and a
// 32-page 6×9 softcover laid out from text, quoted live at $23.99.
let HARDCOVER = '$49.99', SOFTCOVER = '$23.99'

// Where a person's assistant reaches PrintBound, as the setup guide gives it.
let MCP = 'https://printbound.net/mcp'

// What a visitor tells their AI to print a book.
let SAY = 'Print my book with PrintBound.'
let MAKE = 'Help me make a book with PrintBound.'

let HEAD = 'PrintBound — Print the book you make with AI'
let DESCRIPTION =
  `Print a book from ChatGPT, Claude or a finished PDF. Preview the pages and see your price before you order. Hardcover picture books from ${HARDCOVER}, paperbacks from ${SOFTCOVER}, plus shipping.`

// What an engine reads of the page: no ratings or review counts until there
// are some.
let data = (home: string) => ({
  '@context': 'https://schema.org',
  '@type': 'Service',
  'name': 'PrintBound',
  'url': home,
  'description':
    'PrintBound prints the books people make with ChatGPT, Claude and other AI, and mails them. A person checks every book before it is printed.',
  'image': home + 'og.png',
  'offers': {
    '@type': 'AggregateOffer',
    'lowPrice': SOFTCOVER.slice(1),
    'priceCurrency': 'USD',
    'description':
      `Hardcover picture books from ${HARDCOVER}, and paperbacks from ${SOFTCOVER}, plus shipping and any sales tax. You see the exact price before you pay.`,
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
    'Which AI can I use?',
    'Connect PrintBound to ChatGPT, Claude or another AI that supports custom MCP connectors. If your plan doesn’t include connectors, you can still upload a PDF.',
  ],
  [
    'Will pictures from ChatGPT look sharp in print?',
    'Yes, if they are big enough. PrintBound checks every picture at the size it will print and tells you before you order if a page would come out blurry. For a 9×7 page, ask ChatGPT for about 2784×2176 pixels; the free guide shows how.',
  ],
  [
    'What is the book like?',
    'A picture book is a 9×7-inch hardcover like the ones sold in bookstores, printed in full color on coated paper. A text-only book is a 6×9-inch paperback printed in black and white. A PDF you upload can also be 8.5×11 or 8.5×8.5 inches.',
  ],
  [
    'What does shipping cost, and when will it arrive?',
    'Shipping costs what our printer charges us. You choose from standard mail to Express, and before you pay you see each one’s price and estimated delivery. Delivery dates depend on the printer and carrier. We ship to the lower 48 US states, and add sales tax where it applies.',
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

export let Home: FunctionComponent<{ base: string }> = ({ base }) => {
  let to = (path = '') => base + path
  let action = (path: string, name: string, accent = false) =>
    h(
      Button,
      { href: to(path), mod: accent ? 'go' : undefined },
      glyph(path === '#pdf' ? 'upload' : path === '#chat' ? 'chat' : 'book'),
      name,
    )
  let ask = action('#chat', 'Print from chat', true)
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
          h(Band.Eyebrow, {}, 'Custom book printing'),
          h(
            Hero.Title,
            { id: 'garden-title' },
            'Print the book ',
            h('br', {}),
            'you made ',
            h(Hero.Spark, {}, 'with AI.'),
          ),
          h(
            Hero.Sub,
            {},
            'Turn a story from ChatGPT, a memoir from Claude or a finished PDF into a book you can hold. See every page and the price before you pay.',
          ),
          h(Hero.Actions, {}, ask, pdf),
          h(
            Hero.Note,
            {},
            'Hardcover from ',
            h('strong', {}, HARDCOVER),
            ' · Paperback from ',
            h('strong', {}, SOFTCOVER),
            h('span', {}, 'Plus shipping and applicable tax.'),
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
          ['pen', 'Bring your book', 'Start in your chat or use a PDF.'],
          ['book', 'Check every page', 'See your preview and full price.'],
          [
            'parcel',
            'Get it in the mail',
            'We check each book by hand before printing.',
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
        intro('Print your book', 'Where’s your book?', 'start-title'),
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
              'In a chat',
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
            h('summary', {}, 'Get a writing prompt for this book'),
            h(Copy, {
              label: 'Start a new chat',
              text:
                `${MAKE} A picture book for Maya called “Maya and the Moon Garden” about Maya exploring a moonlit garden with a firefly. Ask me three questions so the book feels personal. Then propose a page-by-page outline. Before drawing, read PrintBound’s storybook_guide or ${
                  to('llms.txt')
                } and follow it from the outline through the covers.`,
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
        intro('Pricing', 'Start with one copy.', 'pricing-title'),
        h(
          'div',
          { class: 'Rates' },
          [[
            HARDCOVER,
            'Hardcover picture book',
            '9 × 7 in',
            'Full color on coated paper, up to about 80 pages at the starting price.',
          ], [
            SOFTCOVER,
            'Paperback',
            '6 × 9 in',
            'Black and white for memoirs, stories and family recipes.',
          ]].map(([price, kind, size, note]) =>
            h(
              'article',
              { key: kind },
              h('h3', {}, kind),
              h('p', {}, h('span', {}, 'from '), h('strong', {}, price)),
              h('p', {}, size, ' · ', note),
            )
          ),
        ),
        h(
          Band.Note,
          {},
          'Longer books cost more. Shipping to the lower 48 US states and any sales tax are shown before you pay. No subscription or setup fee.',
        ),
        h(Band.Actions, {}, action('#start', 'Print your book', true)),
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
        h(Band.Title, { id: 'faq-title' }, 'Common questions'),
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
            'We use your book only to print it. We never sell your data, and we delete your files whenever you ask. See our ',
            h('a', { href: to('privacy') }, 'Privacy Policy'),
            '.',
          ),
        ),
        h(Band.Actions, {}, action('#start', 'Print your book', true)),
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
