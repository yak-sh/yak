/** The home page: what PrintBound prints, how an order goes, what it costs
 * and what a printed book looks like. */
import { type FunctionComponent, h } from 'preact'
import { Button, Card } from '@yaks/ui/parts'
import { Page } from './frame.ts'
import {
  Abreast,
  Band,
  Bookshot,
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

let HEAD = 'PrintBound — Your book, printed as a full-color hardcover'
let DESCRIPTION =
  `Made a picture book in ChatGPT, or finished one anywhere else? Upload its PDF and PrintBound prints it as a full-color hardcover and mails it to you. Hardcovers from ${HARDCOVER}, plus shipping.`

// The last day a hardcover ordered with Express shipping is sure to arrive
// before Christmas. Lulu's Express dates for a 9×7 hardcover ordered on
// 10 December were 22–24 December to DC, Minnesota and California; each day
// later moves them a day, so an order on the 11th could arrive on the 25th.
let EXPRESS_FOR_CHRISTMAS = '12-10'

/** Whether a hardcover ordered on `today` (YYYY-MM-DD) with Express shipping
 * still arrives before December 25. */
export let forChristmas = (today: string) =>
  today.slice(5) >= '11-01' && today.slice(5) <= EXPRESS_FOR_CHRISTMAS

// What an engine reads of the page: no ratings or review counts until there
// are some.
let data = (home: string) => ({
  '@context': 'https://schema.org',
  '@type': 'Service',
  'name': 'PrintBound',
  'url': home,
  'description':
    'PrintBound prints the book you made, from its PDF, as a full-color hardcover and mails it to you. A person checks every order before it goes to the press.',
  'image': home + 'og.png',
  'offers': {
    '@type': 'AggregateOffer',
    'lowPrice': SOFTCOVER.slice(1),
    'priceCurrency': 'USD',
    'description':
      `Hardcover books from ${HARDCOVER}, softcovers from ${SOFTCOVER}, plus shipping at cost and tax where it applies. The quote shows the exact price and delivery dates before you pay.`,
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
  ['Full-color hardcover', '9×7, 8.5×11 or 8.5×8.5'],
  [`From ${HARDCOVER}`, 'plus shipping'],
  ['Delivery dates up front', 'on your quote, before you pay'],
  ['Checked by a person', 'every order, before it prints'],
]

let GIFTS = [
  [
    'New babies & showers',
    "A first storybook with the new arrival's name on the cover.",
  ],
  [
    'Birthdays',
    "Make them the hero of their own adventure. It's the birthday book they hand straight back and ask you to read again.",
  ],
  [
    'Grandparents',
    'The grandkids, by name, in a hardcover Grandma and Grandpa can read aloud on the couch.',
  ],
  [
    'Christmas',
    'A book under the tree with their name on every page, built to last long after the wrapping paper.',
  ],
]

let MAKES = [
  [
    'Personalized storybooks',
    'A bedtime adventure starring your own kid by name, made in ChatGPT with the words painted into the art.',
  ],
  [
    'Alphabet & counting books',
    'A first-words or 1-2-3 book illustrated around the people, pets and places your little one already loves.',
  ],
  [
    'Comics & illustrated adventures',
    "A short comic, a hero's quest, a wordless picture journey, printed full-color to the edge of the page.",
  ],
  [
    'Family books & keepsakes',
    'A family memory, an art collection, a book you wrote and laid out yourself. If it is a finished PDF, it prints the same way.',
  ],
]

let PAGES = [
  [
    'page-dance',
    'Sample page: Maya dances joyfully in the moonlit garden among glowing blue flowers, the words ‘Dance, Maya, dance!’ hand-lettered in big glowing letters across the night sky.',
  ],
  [
    'page-goodnight',
    'Sample page: Maya kneels with hands clasped beside a glowing blue flower under a moonbeam, with the line ‘“Goodnight, garden,” whispered Maya.’ painted into the soft night sky.',
  ],
  [
    'page-theend',
    'Closing sample page: Maya waves goodbye in the moonlit garden as the words ‘The End’ form in glowing firefly lights across the starry sky.',
  ],
]

let FAQ = [
  [
    'Will my AI illustrations look good printed?',
    'They will if they were made big enough. When you upload your book we check every picture at its printed size, and a page that would print soft is flagged before you can order, so you can make it again at a higher resolution. For a 9×7 page that means about 2784×2176 pixels; the free guide shows how to ask ChatGPT for it.',
  ],
  [
    'What does the book look like?',
    'A casebound hardcover, the kind on a bookshop shelf, printed in premium full color on coated paper. Your PDF sets the size: 9×7 landscape, 8.5×11 portrait or 8.5×8.5 square. Most picture books run about 32 pages.',
  ],
  [
    'What does shipping cost, and when does it arrive?',
    'Shipping is charged at what the printer charges us, from standard mail to Express, and the quote shows each speed’s price and the dates it is due before you pay. We ship to addresses in the lower 48 US states. Sales tax is added where it applies.',
  ],
  [
    'Who prints it?',
    'Lulu, a print-on-demand press that prints and binds books one at a time. A person at PrintBound looks over every order before it goes to Lulu.',
  ],
  [
    'My PDF isn’t quite print-ready. Can you help?',
    'Yes. Send it to us instead of uploading it, and we check every page by hand, fix what would print badly or ask you about it, and email you the price, a preview and a payment link.',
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
export let Home: FunctionComponent<{ base: string; today: string }> = (
  { base, today },
) => {
  let to = (path = '') => base + path
  let start = h(
    Button,
    { mod: 'go', href: to('studio#new') },
    'Print your book',
  )
  let guide = h(
    Button,
    { href: to('make-a-picture-book-in-chatgpt') },
    'Make one in ChatGPT',
  )
  let send = h('a', { href: to('send-your-book') }, 'send it to us')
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
            h(Band.Eyebrow, {}, 'Your book, printed and bound'),
            h(
              Hero.Title,
              {},
              'The book you made, ',
              h(Hero.Spark, {}, 'made real.'),
            ),
            h(
              Hero.Sub,
              {},
              'Upload the PDF of a picture book you made in ChatGPT, or of any finished book, and we print it as a full-color hardcover and mail it to you.',
            ),
            h(Hero.Actions, {}, start, guide),
            h(
              Hero.Aside,
              {},
              forChristmas(today)
                ? 'In time for Christmas: a hardcover ordered now with Express shipping arrives before December 25. Your quote shows the dates before you pay.'
                : 'Your quote shows the price and the dates your book arrives before you pay.',
            ),
            h(
              Hero.Note,
              {},
              'Hardcover from ',
              h('strong', {}, HARDCOVER),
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
                  'Cover of the sample picture book Maya & the Moon Garden: the hand-lettered title glows in the night sky above a curly-haired girl in a yellow raincoat and red boots standing at a glowing iron gate into a moonlit garden of blue flowers.',
              }),
              h(Bookshot.Spine, { 'aria-hidden': true }),
            ),
            h(
              Bookshot.Caption,
              {},
              'Our sample book, printed as a full-color 9×7 landscape hardcover.',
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
            'From your PDF to a hardcover at your door.',
          ),
          h(
            Abreast,
            { as: 'ol', mod: 'three' },
            h(
              Card,
              { as: 'li' },
              h(Numeral, {}, '1'),
              h(Card.Title, { as: 'h3' }, 'Upload your book'),
              h(
                'p',
                {},
                'Add the PDF of your finished book, and a cover if it isn’t the first page. We check its size and every picture, and show you the pages as they will print.',
              ),
            ),
            h(
              Card,
              { as: 'li' },
              h(Numeral, {}, '2'),
              h(Card.Title, { as: 'h3' }, 'See the price and the dates'),
              h(
                'p',
                {},
                'Enter where it goes and pick a shipping speed. Your quote shows the book’s price, the shipping, any tax and the dates it is due, before you pay.',
              ),
            ),
            h(
              Card,
              { as: 'li' },
              h(Numeral, {}, '3'),
              h(Card.Title, { as: 'h3' }, 'We check it, then print it'),
              h(
                'p',
                {},
                'A person looks over every order before it goes to the press. Then it is printed, bound and mailed to the address you gave.',
              ),
            ),
          ),
          h(
            Band.Lede,
            { mod: 'after' },
            'Not sure your PDF is print-ready? ',
            send,
            ' and we check every page by hand and email you the price. Haven’t made the book yet? Our free guide shows ',
            h(
              'a',
              { href: to('make-a-picture-book-in-chatgpt') },
              'how to make a picture book in ChatGPT',
            ),
            ', starter prompt included.',
          ),
        ),
      ),
      h(
        Band,
        { mod: 'paper', id: 'chat', 'aria-labelledby': 'chat-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'In ChatGPT or Claude'),
          h(
            Band.Title,
            { id: 'chat-title' },
            'Or order it without leaving the chat.',
          ),
          h(
            Band.Lede,
            {},
            'Add PrintBound to ChatGPT or Claude once, then ask it to print the picture book you made together. It shows you the pages, quotes the price with the dates it arrives, and gives you a link to pay. Its address is ',
            h('code', {}, MCP),
            '.',
          ),
          h(
            Band.Actions,
            {},
            h(
              Button,
              { href: to('print-from-chatgpt-or-claude') },
              'Connect PrintBound',
            ),
          ),
        ),
      ),
      h(
        Band,
        { mod: 'night', id: 'gifts', 'aria-labelledby': 'gifts-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Made to be given'),
          h(
            Band.Title,
            { id: 'gifts-title' },
            'A gift with their name on every page.',
          ),
          h(
            Band.Lede,
            {},
            "A book starring the kid you love beats one more toy forgotten by New Year's, and a hardcover lasts for years on the shelf. Ship it straight to their address.",
          ),
          cards(GIFTS, 'four'),
          h(Band.Actions, {}, start),
        ),
      ),
      h(
        Band,
        { mod: 'paper', id: 'make', 'aria-labelledby': 'make-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Beyond bedtime stories'),
          h(
            Band.Title,
            { id: 'make-title' },
            'If your book is a finished PDF, we can print it.',
          ),
          h(
            Band.Lede,
            {},
            'PrintBound is built for picture books from ChatGPT, but a book made anywhere prints the same way, as long as its pages are 9×7, 8.5×11 or 8.5×8.5 inches.',
          ),
          cards(MAKES, 'two'),
          h(
            Band.Lede,
            { mod: 'after' },
            'Only have the words? Paste a chat or a Markdown file into the studio and we lay it out as a ',
            h('strong', {}, 'softcover'),
            `, from ${SOFTCOVER}.`,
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
                'The price covers printing and binding your book. Shipping is charged at what the printer charges us, and sales tax is added where it applies. No subscriptions, setup fees or minimums.',
              ),
              h(
                Sparks,
                {},
                h(
                  Sparks.Item,
                  {},
                  h('strong', {}, `Hardcover — from ${HARDCOVER}`),
                  ' · premium full color, casebound, for a book of up to about 80 pages',
                ),
                h(
                  Sparks.Item,
                  {},
                  'A longer book adds a little for each page, and your quote shows the exact price before you pay',
                ),
                h(
                  Sparks.Item,
                  {},
                  h('strong', {}, 'Shipping'),
                  ' · from standard mail to Express, each speed’s price and delivery dates shown at checkout',
                ),
                h(
                  Sparks.Item,
                  { mod: 'aside' },
                  `Only have the words? A softcover laid out from a pasted chat or Markdown file is from ${SOFTCOVER}.`,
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
              h(Price.Fine, {}, 'Tax added where it applies.'),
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
              'A peek inside our sample picture book.',
            ),
            h(
              Band.Lede,
              {},
              'We made and printed a sample of our own, ',
              h('em', {}, 'Maya & the Moon Garden'),
              ', in ChatGPT. These are pages from it, with the words painted into the artwork, full-color to the edge of the page.',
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
                  'An open two-page spread from Maya & the Moon Garden. Left page: Maya in a yellow raincoat waters glowing blue moonflowers beside a firefly, with the story line painted into the sky, ‘Maya & the firefly watered the moonflowers.’ Right page: she follows the firefly along a moonlit path toward a silver gate, the words woven into the night sky, ‘That night, Maya followed the firefly past the silver gate, where every moonflower opened just for her.’',
              }),
              h(
                Pages.Caption,
                {},
                'An open spread from the 9×7 landscape book, with the words painted into the art.',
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
              "These are pages from our own sample, not a customer's book. Printed one with us? ",
              h(
                'a',
                {
                  href:
                    'mailto:hello@printbound.net?subject=My%20PrintBound%20book',
                },
                'Send a photo',
              ),
              "; with your okay, we'd love to show it here.",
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
          h(Band.Eyebrow, {}, 'Ready when you are'),
          h(
            Band.Title,
            { id: 'start-title' },
            'See your book’s price and delivery dates.',
          ),
          h(
            Band.Lede,
            {},
            'Upload its PDF and your quote shows both before you pay. Still making it? The ',
            h(
              'a',
              { href: to('make-a-picture-book-in-chatgpt') },
              'free guide',
            ),
            ' walks you through a picture book in ChatGPT, copy-paste starter prompt included.',
          ),
          h(Band.Actions, {}, start, guide),
        ),
      ),
      h(
        Band,
        { 'aria-labelledby': 'faq-title' },
        h(
          Band.Inner,
          {},
          h(Band.Eyebrow, {}, 'Good to know'),
          h(Band.Title, { id: 'faq-title' }, 'The details, up front.'),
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
              h(Faq.Question, {}, 'Is my content private?'),
              h(
                Faq.Answer,
                {},
                'Your book is used only to print it, nothing more. We never sell your data, and we delete your content and the print-ready PDF within 30 days of fulfilment — or within 30 days of a refund, if we never print it. See our ',
                h('a', { href: to('privacy') }, 'Privacy Policy'),
                ' for the full details.',
              ),
            ),
          ),
        ),
      ),
    ),
  )
}
