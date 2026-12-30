/** A working coloring desk, with the prompt and printable sheets available
 * even if a visitor can't run the crayon animation. */
import { h } from 'preact'
import type { ComponentChildren } from 'preact'
import { answered, type Place } from './frame.ts'
import { prices } from '../offer.ts'
import samples from './samples.json' with { type: 'json' }
import bloom from '../look/bloom.css' with { type: 'text' }

const line = (place: Place, file: string) =>
  place.at('/art/line/' + file + '.png')
const colored = (place: Place, file: string) =>
  place.at('/art/colored/' + file + '.webp')

const glyphs = {
  next: 'M4 12h16m-7-7 7 7-7 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  undo: 'M4 10a8 8 0 1 1 0 5M4 4v6h6',
  magic:
    'M3 18 15 6l3 3L6 21zM12 9l3 3M6 3v5M3.5 5.5h5M20 14v5M17.5 16.5h5M20 2v3M18.5 3.5h3',
  die:
    'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM8 8h.2M16 8h.2M12 12h.2M8 16h.2M16 16h.2',
  heart:
    'M12 21C4 15 2 12 2 8a5.4 5.4 0 0 1 10-2 5.4 5.4 0 0 1 10 2q0 5-10 13Z',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l13-8z',
}
const glyph = (name: keyof typeof glyphs) =>
  h('svg', {
    width: 21,
    height: 21,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
    stroke: 'currentColor',
    'stroke-width': 2.3,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    class: 'ink-' + name,
  }, h('path', { d: glyphs[name] }))

const tool = (key: string, label: string, ...children: ComponentChildren[]) =>
  h(
    'button',
    { type: 'button', class: key, title: label, 'aria-label': label },
    ...children,
  )

const bee = () =>
  tool(
    'bumble',
    'Plant a flower',
    h(
      'svg',
      { viewBox: '0 0 88 80', 'aria-hidden': true },
      h(
        'g',
        { stroke: '#36273b', 'stroke-width': 3.6, 'stroke-linecap': 'round' },
        h('path', {
          class: 'wings',
          fill: '#f9ffff',
          d: 'M49 41C71 35 82 9 66 6 52 2 47 22 49 41ZM47 39C49 8 27 0 23 15 20 27 34 35 47 39Z',
        }),
        h('path', { d: 'm68 41 13 2-9 8', fill: '#36273b' }),
        h('path', { d: 'M25 38Q20 21 9 26M33 35Q32 19 20 19', fill: 'none' }),
        h('path', {
          d: 'M14 59C6 30 55 19 70 37 94 67 23 88 14 59Z',
          fill: '#ffc924',
        }),
        h('path', {
          d: 'M37 31Q55 51 47 70L57 66Q64 47 48 30ZM58 31Q69 47 65 61L72 54Q74 42 67 34Z',
          fill: '#36273b',
          stroke: 'none',
        }),
        h('path', {
          class: 'eyes',
          d: 'M21 49v2m14-5v2m-10 8q5 5 9-2',
          fill: 'none',
        }),
        h('path', { d: 'M39 51h1m-21 5h1', stroke: '#ff826e' }),
      ),
    ),
  )
const crayon = () =>
  h(
    'svg',
    { viewBox: '0 0 50 200', class: 'wax', 'aria-hidden': true },
    h(
      'defs',
      {},
      h(
        'linearGradient',
        { id: 'wrapper' },
        ['#bd342d', '#ff6246', '#ff9370', '#ff533b', '#da392d'].map((
          color,
          i,
        ) => h('stop', { offset: i / 4, 'stop-color': color })),
      ),
    ),
    h(
      'g',
      { stroke: '#732124', 'stroke-width': 2, 'stroke-linejoin': 'round' },
      h('path', {
        fill: 'url(#wrapper)',
        d: 'M7 9C7 3 43 3 43 9V155L30 193Q25 200 20 193L7 155Z',
      }),
      h('path', { fill: '#ffa57c', d: 'M6 22Q25 16 44 22V143Q25 149 6 143Z' }),
      h('path', {
        d: 'M7 31Q25 25 43 31M7 134Q25 140 43 134',
        stroke: '#812636',
        'stroke-width': 6,
        fill: 'none',
      }),
      h('ellipse', {
        cx: 25,
        cy: 82,
        rx: 12,
        ry: 38,
        fill: '#e84535',
        stroke: 'none',
      }),
      h('path', {
        fill: '#ffe999',
        stroke: 'none',
        d: 'M25 63Q25 81 35 82Q25 83 25 101Q25 83 15 82Q25 81 25 63Z',
      }),
      h('path', {
        d: 'M11 24V141',
        opacity: .32,
        stroke: 'white',
        'stroke-width': 5,
      }),
    ),
  )

const easel = (place: Place) =>
  h(
    'div',
    {
      class: 'easel',
      id: 'colored',
      role: 'group',
      'aria-label': 'Try a sample coloring page',
    },
    h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'drawing' },
        h('img', {
          class: 'outline',
          width: 1024,
          height: 1536,
          src: line(place, samples[0].file),
          alt: samples[0].alt,
          fetchpriority: 'high',
        }),
        h('img', {
          class: 'peek',
          src: colored(place, samples[0].file),
          alt: '',
        }),
        h('canvas', { width: 720, height: 1080, 'aria-hidden': true }),
        crayon(),
      ),
      h('span', { class: 'tape', 'aria-hidden': true }),
      h(
        'span',
        { class: 'nudge', 'aria-hidden': true },
        'Color me!',
        h(
          'svg',
          { viewBox: '0 0 90 56' },
          h('path', {
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 3,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            d: 'M77 5C90 30 55 35 51 20S79 28 53 41Q36 50 7 40m12-8L6 40l11 11',
          }),
        ),
      ),
    ),
    h(
      'div',
      { class: 'crayon-tools' },
      tool('prev-sheet', 'Previous page', glyph('back')),
      tool(
        'fill-sheet',
        'Color it all',
        glyph('magic'),
        h('span', {}, 'Color it all'),
      ),
      tool('erase', 'Clear colors', glyph('undo')),
      tool('next-sheet', 'Next page', glyph('next')),
    ),
    h('div', { class: 'spoken', role: 'status' }, samples[0].title),
  )
const exampleArt = 'https://public.yak.sh/photo-book-examples/crayonbloom/'

const photoHero = (place: Place) =>
  h(
    'section',
    { class: 'photo-hero', 'aria-labelledby': 'photo-hero-heading' },
    h(
      'div',
      { class: 'photo-hero-inner' },
      h(
        'div',
        { class: 'photo-hero-copy' },
        h('p', { class: 'byline' }, glyph('heart'), 'Made for your family'),
        h(
          'h1',
          { id: 'photo-hero-heading' },
          h('span', {}, 'Turn your photos'),
          h('span', {}, 'into a ', h('em', {}, 'coloring book.')),
        ),
        h(
          'p',
          { class: 'photo-hero-promise' },
          'Give your family, your pet, or a favorite toy a story of their own. Made to read and color together.',
        ),
        h(
          'a',
          { class: 'sticker', href: place.at('/studio/new') },
          'Add a photo',
          glyph('next'),
        ),
      ),
      h(
        'figure',
        { class: 'photo-hero-example' },
        h(
          'div',
          { class: 'photo-hero-pair' },
          h(
            'div',
            { class: 'photo-hero-source' },
            h('img', {
              src: exampleArt + 'family-photo.jpg',
              width: 1000,
              height: 667,
              alt:
                'Illustrative example photo of a family laughing together on their porch',
              fetchpriority: 'high',
            }),
            h('span', {}, 'A family photo'),
          ),
          h(
            'svg',
            {
              viewBox: '0 0 72 52',
              class: 'photo-hero-arrow',
              'aria-hidden': true,
              fill: 'none',
            },
            h('path', {
              d: 'M5 12C23 37 44 39 64 24M48 19l17 4-5 16',
              stroke: 'currentColor',
              'stroke-width': 5,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            }),
          ),
          h(
            'div',
            { class: 'photo-hero-result' },
            h(
              'div',
              { class: 'photo-hero-spread' },
              h('img', {
                class: 'photo-hero-cover',
                src: place.at('/art/photo-book/roar-cover.webp'),
                width: 620,
                height: 802,
                alt: 'Cover of Nora, Theo and the Littlest Roar',
              }),
              h('img', {
                class: 'photo-hero-interior',
                src: place.at('/art/photo-book/roar-inside.webp'),
                width: 660,
                height: 825,
                alt:
                  'Inside the coloring book: Nora and Theo find a dinosaur in their wagon, with red crayon on the wagon and most of the outlines left to color',
                fetchpriority: 'high',
              }),
            ),
            h('span', {}, 'Their book, ready to color'),
          ),
        ),
        h('figcaption', {}, 'Example book · AI-generated family photo'),
      ),
    ),
  )

const top = (place: Place, photos: boolean) =>
  h(
    'section',
    { class: 'meadow', 'aria-labelledby': 'dream' },
    h(
      'picture',
      { class: 'landscape' },
      h('source', {
        media: '(max-width: 800px)',
        srcset: place.at('/art/meadow-tall.webp'),
      }),
      h('img', {
        alt: '',
        src: place.at('/art/meadow.webp'),
        fetchpriority: 'high',
      }),
    ),
    h('div', { class: 'seeds', 'aria-hidden': true }),
    h(
      'div',
      { class: 'worktop' },
      h(
        'div',
        { class: 'pitch' },
        h(
          'p',
          { class: 'byline' },
          glyph('heart'),
          'Built by a parent, drawn for kids',
        ),
        h(
          'h2',
          { id: 'dream' },
          'Their wildest idea,',
          h('br', {}),
          ' ready to ',
          h(
            'span',
            { class: 'rainbow' },
            Array.from('color.').map((letter) => h('span', {}, letter)),
            h(
              'svg',
              { viewBox: '0 0 188 20', 'aria-hidden': true },
              h('path', {
                fill: 'none',
                stroke: '#ee4939',
                'stroke-width': 4.8,
                'stroke-linecap': 'round',
                d: 'M4 16Q72-1 179 10Q105 6 23 17Q116 8 184 15',
              }),
            ),
          ),
        ),
        h(
          'p',
          { class: 'promise' },
          photos
            ? 'Add a photo of your kid, pet or grandparent. We’ll draw them as the star of a printed coloring book.'
            : 'Make your kid, pet or grandparent the star of a printed coloring book. Or print a page at home for free.',
        ),
        h(
          'form',
          {
            id: 'start',
            class: 'sketchpad',
            action: place.at(photos ? '/studio/new' : '/studio'),
            method: 'get',
          },
          h(
            'label',
            { for: 'wish' },
            photos ? 'Story idea (optional)' : 'What should we draw?',
          ),
          h('textarea', {
            id: 'wish',
            name: 'prompt',
            required: !photos,
            maxlength: 200,
            placeholder: 'Grandpa and our dog open an ice cream shop…',
          }),
          h(
            'div',
            { class: 'do' },
            tool(
              'shuffle',
              'Surprise me with an idea',
              glyph('die'),
              'Surprise me',
            ),
            h(
              'button',
              { class: 'sticker', type: 'submit' },
              photos ? 'Add photos' : 'Start my book',
              glyph('next'),
            ),
          ),
          h('span', { class: 'spoken roll', role: 'status' }),
        ),
        h(
          'div',
          { class: 'shortcut' },
          h('a', { href: '#samples' }, 'Try a free coloring page'),
          ' or ',
          h('a', { href: '#keepsake' }, 'see the book'),
        ),
      ),
      easel(place),
      bee(),
    ),
    tool('motion', 'Pause animation', glyph('pause'), glyph('play')),
  )

const wall = (place: Place) =>
  h(
    'section',
    { class: 'gallery', id: 'samples' },
    h(
      'div',
      { class: 'max' },
      h('p', { class: 'rubric' }, 'The fridge gallery'),
      h('h2', {}, 'Pick a page to color.'),
      h(
        'p',
        { class: 'intro' },
        'Play here, or download the outlines and break out the crayons.',
      ),
      h(
        'div',
        { class: 'switch', role: 'group', 'aria-label': 'Gallery view' },
        h('button', { type: 'button', 'aria-pressed': 'true' }, 'Outlines'),
        h('button', { type: 'button', 'aria-pressed': 'false' }, 'Colored in'),
      ),
      h(
        'div',
        { class: 'lineup' },
        samples.map((s, i) =>
          h(
            'article',
            { class: 'pin' },
            h(
              'a',
              { class: 'choose', href: line(place, s.file), 'data-index': i },
              h(
                'span',
                { class: 'artwork' },
                h('img', {
                  src: line(place, s.file),
                  width: 1024,
                  height: 1536,
                  loading: 'lazy',
                  decoding: 'async',
                  fetchpriority: 'low',
                  alt: s.alt,
                }),
                h('img', {
                  src: colored(place, s.file),
                  loading: 'lazy',
                  decoding: 'async',
                  fetchpriority: 'low',
                  alt: '',
                }),
              ),
              h('h3', {}, s.title),
            ),
            h(
              'p',
              {},
              '“' + s.prompt + '” ',
              h('a', {
                href: place.at(
                  '/studio?prompt=' + encodeURIComponent(s.prompt),
                ),
                'aria-label': 'Use this idea for a book, ' + s.title,
              }, 'Use this idea'),
            ),
            h(
              'div',
              { class: 'pin-tools' },
              h(
                'a',
                {
                  class: 'try',
                  href: '#colored',
                  'data-index': i,
                  'aria-label': 'Color this page, ' + s.title,
                },
                'Color this',
                glyph('next'),
              ),
              h(
                'a',
                {
                  href: line(place, s.file),
                  download: s.file + '.png',
                  'aria-label': 'Download PNG, ' + s.title + ' outline',
                },
                glyph('download'),
                'PNG',
              ),
            ),
          )
        ),
      ),
      h(
        'a',
        { class: 'sticker more', href: place.at('/coloring-pages') },
        'Find more coloring pages',
        glyph('next'),
      ),
    ),
  )

const book = (place: Place, photos: boolean) =>
  h(
    'section',
    { class: 'keepsake', id: 'keepsake' },
    h(
      'div',
      { class: 'max' },
      h(
        'div',
        { class: 'book-shot' },
        h('img', {
          src: place.at('/art/printed-book.webp'),
          loading: 'lazy',
          alt:
            'An open printed book with the lantern festival rabbit and boardwalk band colored in.',
          width: 1120,
          height: 825,
        }),
        h('span', { class: 'tape', 'aria-hidden': true }),
      ),
      h(
        'div',
        { class: 'story' },
        h('p', { class: 'rubric' }, 'How it works'),
        h('h2', {}, 'A whole book of their own.'),
        h(
          'ol',
          {},
          h(
            'li',
            {},
            h('strong', {}, 'Choose your characters.'),
            photos
              ? ' Add photos in the studio and ask for changes until the drawings look right.'
              : ' Tell us what they look like and what they love to do.',
          ),
          h(
            'li',
            {},
            h('strong', {}, 'Make the story yours.'),
            ' Edit the scenes, pick pictures to color and mix in mazes or dot-to-dots.',
          ),
          h(
            'li',
            {},
            h('strong', {}, 'Print it.'),
            prices(
              ' Get a book with __STORY_PAGES__ coloring pages for __COPY_PRICE__. Extra copies are __EXTRA_PRICE__ each, plus shipping and any tax.',
            ),
          ),
        ),
        h(
          'div',
          { class: 'links' },
          h(
            'a',
            { class: 'sticker', href: '#start' },
            'Make a book',
            glyph('next'),
          ),
          h('a', { href: place.at('/pricing') }, 'Printing & pricing'),
        ),
      ),
    ),
  )
export const home = (place: Place, photos = false): Response =>
  answered({
    place,
    title: 'CrayonBloom | Turn photos into coloring books',
    description:
      'Turn a photo of your family, pet, or favorite toy into a printed coloring book with a story of their own.',
    pageStyle: bloom,
    children: h(
      'main',
      { id: 'main', class: 'bloom' },
      photoHero(place),
      top(place, photos),
      wall(place),
      book(place, photos),
      h('script', { type: 'module', src: place.at('/bloom.js') }),
    ),
  })
