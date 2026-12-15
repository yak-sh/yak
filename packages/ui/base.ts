/**
 * The document's defaults, in a terminal: base.css's twin. @yaks/tui's
 * painter already knows what a heading, `strong` or `em` means, and what its
 * own widgets are without colour; this gives code, quotes and highlight.js's
 * syntax their colours, a bare anchor the link colour derived.css gives one
 * (@yaks/tui paints it with `Link`), and the painter's widgets (tables,
 * scrollbars, panels, the text entry, a selected row) the theme's, the way
 * base.css gives a browser's scrollbars theirs.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import type { Colors, Specimen } from './theme.ts'
import { Dot } from './Dot.ts'
import { Identity } from './Identity.ts'
import { More } from './More.ts'
import { Rows } from './Rows.ts'

/** What it is, in a line. */
export let description =
  'The page before any part: prose, code, quotes, tables and lists.'

/** The terminal entries, in `c`. */
export let sheet = (c: Colors): Sheet => ({
  Code: { fg: c.text, bg: c.card },
  Quote: { fg: c.text, bg: c.card },
  Link: { fg: c.link, underline: true },
  'hljs-keyword': { fg: c.keyword },
  'hljs-selector-tag': { fg: c.keyword },
  'hljs-literal': { fg: c.literal },
  'hljs-number': { fg: c.number },
  'hljs-string': { fg: c.string },
  'hljs-addition': { fg: c.positive },
  'hljs-title': { fg: c.fn },
  'hljs-section': { fg: c.heading, bold: true },
  'hljs-built_in': { fg: c.type },
  'hljs-type': { fg: c.type },
  'hljs-attr': { fg: c.attr },
  'hljs-variable': { fg: c.attr },
  'hljs-comment': { fg: c.muted, italic: true },
  'hljs-meta': { fg: c.muted },
  'hljs-deletion': { fg: c.negative },
  Muted: { fg: c.muted },
  Table_Border: { fg: c.dim, dim: true },
  Scrollbar: { fg: c.dim },
  Panel_Title: { fg: c.muted, bold: true },
  List_Selected: { bg: c.card },
  Entry: { fg: c.text },
  Entry_Hint: { fg: c.muted },
})

// Syntax, as highlight.js marks it up.
let hl = (kind: string, text: string) =>
  h('span', { className: `hljs-${kind}` }, text)

/** Prose, as the defaults dress it. */
export let specimens = (): Specimen[] => [
  [
    'type scale',
    h(
      'div',
      null,
      h('h1', null, 'Heading one'),
      h('h2', null, 'Heading two'),
      h('h3', null, 'Heading three'),
      h('h4', null, 'Heading four'),
      h('p', null, 'What a thing says, at --size.'),
      h('p', null, h('small', null, 'What describes it, at --small.')),
    ),
  ],
  [
    'text',
    h(
      'p',
      null,
      'A paragraph with ',
      h('strong', null, 'strong'),
      ', ',
      h('em', null, 'emphasis'),
      ', ',
      h('code', null, 'code'),
      ' and ',
      h('a', { href: '#base' }, 'a link'),
      '.',
    ),
  ],
  [
    'code',
    h(
      'pre',
      null,
      h(
        'code',
        null,
        hl('keyword', 'let'),
        ' ',
        hl('variable', 'n'),
        ' = ',
        hl('number', '1'),
        ' ',
        hl('comment', '// one'),
        '\n',
        hl('title', 'say'),
        '(',
        hl('string', "'hello'"),
        ')',
      ),
    ),
  ],
  ['quote', h('blockquote', null, 'Said elsewhere, quoted here.')],
  [
    'table',
    h(
      'table',
      null,
      h(
        'thead',
        null,
        h('tr', null, h('th', null, 'name'), h('th', null, 'value')),
      ),
      h(
        'tbody',
        null,
        h('tr', null, h('td', null, 'gap'), h('td', null, '0.75rem')),
      ),
    ),
  ],
  ['list', h('ul', null, h('li', null, 'one'), h('li', null, 'two'))],
  ['motion: the timings, opened to play', timings],
  ['motion: a list whose rows arrive, and one leaving', arriving],
]

// Each motion as a swatch springing or easing into place, played each time
// the fold holding it opens: the guide has no script, and a fold's opening
// draws what it holds afresh.
let play = (what: string, ...held: ReactNode[]) =>
  h(More, null, h(More.Summary, null, what), h(More.Body, null, ...held))

let swatch = (time: string, ease: string, says: string) =>
  h(
    'p',
    { key: time + ease, style: { display: 'flex', gap: '.75rem' } },
    h(Dot, {
      mod: 'active',
      style: {
        '--pop-rise': '-1.5rem',
        animation: `Pop var(${time}) var(${ease}) backwards`,
      },
    }),
    h('code', null, `${time} ${ease}`),
    h('small', null, says),
  )

let timings = play(
  'Play the timings',
  swatch('--motion-fast', '--ease-out', 'a press, a check, a chevron'),
  swatch('--motion', '--ease-out', 'a fold, a menu, a row'),
  swatch('--motion-slow', '--ease-out', 'a dialog or a panel'),
  swatch('--motion', '--ease-spring', 'a menu button, a done check'),
)

let friend = (name: string, note: string, leaving = false) =>
  h(
    Rows.Item,
    { key: name, as: 'li', ...leaving ? { 'data-leaving': '' } : {} },
    h(
      Identity,
      null,
      h(Identity.Avatar, { person: name }, name[0]),
      h(
        Identity.Text,
        null,
        h(Identity.Name, null, name),
        h(Identity.Note, null, note),
      ),
    ),
  )

let arriving = play(
  'Play the list',
  h(
    Rows,
    { as: 'ul', 'data-arrive': '' },
    friend('Ada', 'Active just now'),
    friend('Bo', 'Lunch?', true),
    friend('Cy', 'Away'),
    friend('Di', 'Last on yesterday'),
  ),
)
