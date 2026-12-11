/** The home page: what PrintBound makes with a person, how a book gets made
 * and printed, what it costs and what a printed book looks like. */
import { type FunctionComponent, h } from 'preact'
import { Button, Card } from '@yaks/ui/parts'
import { Page } from './frame.ts'
import { SendForm } from './send.ts'
import {
  Abreast,
  Band,
  Bookshot,
  Copy,
  Faq,
  Hero,
  Numeral,
  Pages,
  Price,
  Sparks,
  Split,
  Strip,
} from './parts.ts'

// What a book sells for before shipping, as a quote prices the least of each
// (pricing.ts: Lulu's cost plus the seller's $20 margin, rounded up to .99,
// and the hardcover floor): a hardcover of up to about 80 pages, and a
// 32-page 6×9 softcover laid out from text, quoted live at $23.99.
let HARDCOVER = '$49.99', SOFTCOVER = '$23.99'

// Where a person's assistant reaches PrintBound, as the setup guide gives it.
let MCP = 'https://printbound.net/mcp'

// What a visitor tells their AI to print a book.
let SAY = 'Print my book with PrintBound.'

let HEAD = 'PrintBound — Print the book you make with AI'
let DESCRIPTION =
  `Tell ChatGPT, Claude or any AI to “print this,” and PrintBound shows you every page and the price, then prints your book and mails it to you. Hardcover picture books from ${HARDCOVER}, books of words from ${SOFTCOVER}, plus shipping.`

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
      `Hardcover picture books from ${HARDCOVER}, and paperbacks of words from ${SOFTCOVER}, plus shipping and any sales tax. You see the exact price before you pay.`,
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

let STRIP = [
  ['Works with any AI', 'ChatGPT, Claude or your own agent'],
  ['See it first', 'every page and the price, before you pay'],
  [`Hardcover from ${HARDCOVER}`, 'plus shipping'],
  ['Checked by a person', 'every book, before it prints'],
]

let STEPS = [
  [
    'Make it with your AI',
    'A picture book drawn in ChatGPT, or a memoir or family cookbook written with Claude: whatever you make together in the chat.',
  ],
  [
    'Tell your AI to print it',
    'Say “Print my book with PrintBound,” and your AI sends us the book. You see every page as it will print, and the price with shipping and tax.',
  ],
  [
    'Pay, and we print it',
    'You pay on a secure checkout page. A person at PrintBound checks your book, then it is printed, bound and mailed to the address you gave.',
  ],
]

let MAKES = [
  [
    'A picture book for your kid',
    'A story starring them, drawn in ChatGPT with the words in the pictures, printed as a full-color hardcover.',
  ],
  [
    'A grandparent’s memoir',
    'Their stories, written down with your AI’s help and printed as a paperback for the whole family.',
  ],
  [
    'A family cookbook',
    'The recipes everyone asks for, typed up with your AI and printed as one book.',
  ],
  [
    'A trip journal',
    'The places you went, one picture per page with a line about each, printed in full color.',
  ],
]

let GIFTS = [
  ['A new baby', 'A first storybook with the baby’s name on the cover.'],
  ['A birthday', 'A story where the birthday kid is the hero.'],
  ['Grandparents', 'A picture book of the grandkids to read aloud.'],
  [
    'Mother’s and Father’s Day',
    'A book of the stories they tell, or one the kids made for them.',
  ],
]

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
    'ChatGPT and Claude both connect to PrintBound, and so can any AI app or agent that lets you add a connector. Any of them can help you write a book of words, which we print as a paperback. For a picture book, use ChatGPT, which draws the pages.',
  ],
  [
    'Will pictures from ChatGPT look sharp in print?',
    'Yes, if they are big enough. PrintBound checks every picture at the size it will print and tells you before you order if a page would come out blurry. For a 9×7 page, ask ChatGPT for about 2784×2176 pixels; the free guide shows how.',
  ],
  [
    'What is the book like?',
    'A picture book is a 9×7-inch hardcover like the ones sold in bookstores, printed in full color on coated paper. A book of words is a 6×9-inch paperback printed in black and white. A PDF you upload can also be 8.5×11 or 8.5×8.5 inches.',
  ],
  [
    'What does shipping cost, and when will it arrive?',
    'Shipping costs what our printer charges us. You choose from standard mail to Express, and before you pay you see each one’s price and estimated delivery. It is an estimate, not a promise: when a book arrives is up to the printer and the carrier. We ship to the lower 48 US states, and add sales tax where it applies.',
  ],
]

// Cards in a list, each a title over a line.
let cards = (rows: string[][], mod: string) =>
  h(
    Abreast,
    { as: 'ul', mod: [mod, 'sparked'] },
    rows.map(([title, text]) =>
      h(
        Card,
        { as: 'li', key: title },
        h(Card.Title, { as: 'h3' }, title),
        h('p', {}, text),
      )
    ),
  )

/** The home page. */
export let Home: FunctionComponent<{ base: string }> = ({ base }) => {
  let to = (path = '') => base + path
  let start = h(
    Button,
    { mod: 'go', href: to('#start') },
    'Print your book',
  )
  let setup = h(
    'a',
    { href: to('print-from-chatgpt-or-claude') },
    'Here’s how.',
  )
  let guide = h(
    Button,
    { href: to('make-a-picture-book-in-chatgpt') },
    'Make a picture book',
  )
  return h(
    Page,
    { base, head: HEAD, description: DESCRIPTION, path: '', data: data(base) },
    h(
      'main',
      { id: 'main' },
      h(
        Hero,
        {},
        h(
          Hero.Inner,
          {},
          h(
            Hero.Copy,
            {},
            h(Band.Eyebrow, {}, 'Books printed from your AI chat'),
            h(
              Hero.Title,
              {},
              'Print the book you make ',
              h(Hero.Spark, {}, 'with AI.'),
            ),
            h(
              Hero.Sub,
              {},
              'When your book is ready, tell ChatGPT, Claude or any AI to print it. PrintBound shows you every page and the price, then prints your book and mails it to you.',
            ),
            h(Copy, { label: 'Say this to your AI', text: SAY, mod: 'say' }),
            h(
              Hero.Aside,
              {},
              'First time? Add PrintBound to your AI once. ',
              setup,
            ),
            h(
              Hero.Aside,
              { mod: 'drop' },
              'Already have your book as a PDF? Drop it here.',
            ),
            h(SendForm, { base, brief: true }),
            h(
              Hero.Note,
              {},
              'Picture books in hardcover from ',
              h('strong', {}, HARDCOVER),
              ', books of words from ',
              h('strong', {}, SOFTCOVER),
              ', plus shipping.',
            ),
          ),
          h(
            Bookshot,
            {},
            h(
              Bookshot.Book,
              {},
              h(Bookshot.Cover, {
                src: to('img/cover.webp'),
                width: 1120,
                height: 860,
                fetchpriority: 'high',
                decoding: 'async',
                alt:
                  'Cover of the sample picture book Maya & the Moon Garden: the title is lettered in the night sky above a curly-haired girl in a yellow raincoat and red boots, standing at a glowing iron gate into a moonlit garden of blue flowers.',
              }),
              h(Bookshot.Spine, { 'aria-hidden': true }),
            ),
            h(
              Bookshot.Caption,
              {},
              'Our sample picture book, made in ChatGPT and printed as a 9×7 hardcover.',
            ),
          ),
        ),
      ),
      h(
        Strip,
        { 'aria-label': 'At a glance' },
        h(
          Strip.Inner,
          {},
          STRIP.map(([name, note]) =>
            h(
              Strip.Item,
              { key: name },
              h(Strip.Name, {}, name),
              h(Strip.Note, {}, note),
            )
          ),
        ),
      ),
      h(
        Band,
        { id: 'how', 'aria-labelledby': 'how-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'How it works'),
          h(
            Band.Title,
            { id: 'how-title' },
            'From your chat to a printed book.',
          ),
          h(
            Abreast,
            { as: 'ol', mod: 'three' },
            STEPS.map(([title, text], i) =>
              h(
                Card,
                { as: 'li', key: title },
                h(Numeral, {}, String(i + 1)),
                h(Card.Title, { as: 'h3' }, title),
                h('p', {}, text),
              )
            ),
          ),
          h(Band.Actions, {}, start),
        ),
      ),
      h(
        Band,
        { mod: 'paper', id: 'make', 'aria-labelledby': 'make-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'What you can print'),
          h(
            Band.Title,
            { id: 'make-title' },
            'Books people make with AI.',
          ),
          cards(MAKES, 'two'),
          h(
            Band.Lede,
            { mod: 'after' },
            'Already have a finished book as a PDF? ',
            h('a', { href: to('studio#new') }, 'Upload it'),
            ' and see the price, or ',
            h('a', { href: to('send-your-book') }, 'send it to us'),
            ' and we check every page by hand first.',
          ),
        ),
      ),
      h(
        Band,
        { mod: 'night', id: 'gifts', 'aria-labelledby': 'gifts-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Gifts'),
          h(
            Band.Title,
            { id: 'gifts-title' },
            'A book about the person you give it to.',
          ),
          h(
            Band.Lede,
            {},
            'We can mail it straight to them.',
          ),
          cards(GIFTS, 'four'),
        ),
      ),
      h(
        Band,
        { mod: 'paper', id: 'chat', 'aria-labelledby': 'chat-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'ChatGPT, Claude or your own agent'),
          h(
            Band.Title,
            { id: 'chat-title' },
            'Add PrintBound to your AI once.',
          ),
          h(
            Band.Lede,
            {},
            'In ChatGPT or Claude, add PrintBound as a connector at ',
            h('code', {}, MCP),
            ' and sign in with your email. After that, ask it to print any book you make together.',
          ),
          h(
            Band.Lede,
            {},
            'Building your own agent? That address is PrintBound’s MCP server, and your agent can connect to it the same way.',
          ),
          h(
            Band.Actions,
            {},
            h(
              Button,
              { href: to('print-from-chatgpt-or-claude') },
              'See how to add it',
            ),
          ),
        ),
      ),
      h(
        Band,
        { id: 'pricing', 'aria-labelledby': 'pricing-title' },
        h(
          Band.Inner,
          {},
          h(
            Split,
            {},
            h(
              'div',
              {},
              h(Band.Eyebrow, {}, 'Pricing'),
              h(
                Band.Title,
                { id: 'pricing-title' },
                'One price per book, plus shipping.',
              ),
              h(
                Band.Lede,
                {},
                'The price pays for printing and binding your book. Shipping costs what the printer charges us, and sales tax is added where it applies. There is no subscription or setup fee.',
              ),
              h(
                Sparks,
                {},
                h(
                  Sparks.Item,
                  {},
                  h('strong', {}, `Hardcover picture book, from ${HARDCOVER}`),
                  ': full color, up to about 80 pages',
                ),
                h(
                  Sparks.Item,
                  {},
                  h('strong', {}, `Paperback of words, from ${SOFTCOVER}`),
                  ': a memoir, a cookbook or a story, in black and white',
                ),
                h(
                  Sparks.Item,
                  {},
                  'A longer book costs a little more for each page, and you see the exact price before you pay',
                ),
                h(
                  Sparks.Item,
                  {},
                  h('strong', {}, 'Shipping'),
                  ': you choose from standard mail to Express and see each one’s price',
                ),
              ),
            ),
            h(
              Price,
              { as: 'aside', 'aria-label': 'Lead price' },
              h(Price.Eyebrow, {}, 'Hardcover book'),
              h(
                Price.Amount,
                {},
                h(Price.From, {}, 'from'),
                ' ' + HARDCOVER.slice(0, -3),
                h(Price.Cents, {}, HARDCOVER.slice(-3)),
              ),
              h(Price.Unit, {}, 'per book, plus shipping'),
              start,
              h(Price.Fine, {}, 'Sales tax is added where it applies.'),
            ),
          ),
        ),
      ),
      h(
        Band,
        { mod: 'paper', id: 'proof', 'aria-labelledby': 'proof-title' },
        h(
          Band.Inner,
          {},
          h(
            Pages,
            {},
            h(Band.Eyebrow, {}, 'Our sample book'),
            h(
              Band.Title,
              { id: 'proof-title' },
              'Pages from our sample picture book.',
            ),
            h(
              Band.Lede,
              {},
              'We made ',
              h('em', {}, 'Maya & the Moon Garden'),
              ' in ChatGPT to test our printing. ChatGPT drew the words into each picture, and the art runs to the edge of the page.',
            ),
            h(
              Pages.Spread,
              {},
              h('img', {
                src: to('img/spread.webp'),
                width: 1680,
                height: 653,
                loading: 'lazy',
                decoding: 'async',
                alt:
                  'An open two-page spread from Maya & the Moon Garden. Left page: Maya in a yellow raincoat waters glowing blue moonflowers beside a firefly, with the line ‘Maya & the firefly watered the moonflowers.’ lettered into the sky. Right page: she follows the firefly along a moonlit path toward a silver gate, with the words ‘That night, Maya followed the firefly past the silver gate, where every moonflower opened just for her.’ across the night sky.',
              }),
              h(
                Pages.Caption,
                {},
                'Two facing pages of the 9×7 book.',
              ),
            ),
            h(
              Pages.Grid,
              {
                'aria-label':
                  'More pages from the sample picture book Maya & the Moon Garden',
              },
              PAGES.map(([name, alt]) =>
                h(
                  Pages.Page,
                  { key: name },
                  h('img', {
                    src: to(`img/${name}.webp`),
                    width: 1120,
                    height: 860,
                    loading: 'lazy',
                    decoding: 'async',
                    alt,
                  }),
                )
              ),
            ),
            h(
              Band.Note,
              {},
              'These pages are from our own sample, not a customer’s book. Printed a book with us? ',
              h(
                'a',
                {
                  href:
                    'mailto:hello@printbound.net?subject=My%20PrintBound%20book',
                },
                'Send us a photo',
              ),
              ', and with your OK we’ll show it here.',
            ),
          ),
        ),
      ),
      h(
        Band,
        { mod: 'night', id: 'start', 'aria-labelledby': 'start-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Start your book'),
          h(
            Band.Title,
            { id: 'start-title' },
            'Tell your AI to print your book.',
          ),
          h(
            Band.Lede,
            {},
            'Copy this into ChatGPT, Claude or any AI once your book is ready. Haven’t made one yet? Our free guide walks you through a picture book in ChatGPT.',
          ),
          h(Copy, { label: 'Say this to your AI', text: SAY, mod: 'say' }),
          h(
            Band.Actions,
            {},
            h(
              Button,
              { mod: 'go', href: to('print-from-chatgpt-or-claude') },
              'Add PrintBound to your AI',
            ),
            guide,
          ),
        ),
      ),
      h('script', { src: to('copy.js'), defer: true }),
      h('script', { type: 'module', src: to('send.ts') }),
      h(
        Band,
        { 'aria-labelledby': 'faq-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Questions'),
          h(Band.Title, { id: 'faq-title' }, 'Common questions.'),
          h(
            Faq,
            {},
            FAQ.map(([question, answer]) =>
              h(
                Faq.Item,
                { key: question },
                h(Faq.Question, {}, question),
                h(Faq.Answer, {}, answer),
              )
            ),
            h(
              Faq.Item,
              {},
              h(Faq.Question, {}, 'Is my book private?'),
              h(
                Faq.Answer,
                {},
                'We use your book only to print it. We never sell your data, and we delete your files whenever you ask. See our ',
                h('a', { href: to('privacy') }, 'Privacy Policy'),
                ' for the details.',
              ),
            ),
          ),
        ),
      ),
    ),
  )
}
