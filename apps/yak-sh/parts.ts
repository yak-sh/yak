// The parts of the page below the story, each drawn from its section doc: a
// numbered heading on the left with what it says, and what it holds on the
// right. A part's body is markdown: the heading's words, a rule, then what it
// holds, where an `sh` block is commands to copy, a `ts` block is a file, and a
// `###` heading starts a numbered item. The title block signs the page off.
import { createElement as h, type FunctionComponent, useState } from 'react'
import { Copy as Copied } from '@yaks/ui/parts'
import { Packages } from './packages.ts'
import { Prose, words } from './prose.ts'
import type { Bundle } from '@yaks/graph'
import type { Ctx } from './views.ts'
import { text } from './told.ts'
import { ANCHORS } from './site.ts'
import { Logo } from './idle.ts'

/** A command, and the kit's button that copies it. */
export let Copy = ({ line }: { line: string }) => {
  let [done, set] = useState(false)
  return h(
    Copied,
    {
      mod: done ? 'copied' : undefined,
      what: 'the command',
      go: {
        onClick: () =>
          navigator.clipboard?.writeText(line).then(() => {
            set(true)
            setTimeout(() => set(false), 1500)
          }),
      },
    },
    h('code', { className: 'Copy_Code' }, [
      h('span', { className: 'Copy_Sign', key: 's' }, '$ '),
      line,
    ]),
  )
}

/** A piece of what a part holds. */
export type Piece =
  | { kind: 'md'; text: string }
  | { kind: 'sh'; lines: string[] }
  | { kind: 'file'; name: string; text: string }
  | { kind: 'item'; title: string }
  | { kind: 'packages' }

/** A part's body as its heading's words and the pieces it holds, in order. */
export let partOf = (body: string) => {
  let at = body.indexOf('\n\n---\n\n')
  let head = at < 0 ? body : body.slice(0, at)
  let held = at < 0 ? '' : body.slice(at + 7)
  let pieces: Piece[] = []
  let prose = (s: string) => {
    for (let chunk of s.split(/^(### .*)$/m)) {
      if (chunk.startsWith('### ')) {
        pieces.push({ kind: 'item', title: chunk.slice(4).trim() })
      } else if (chunk.trim()) pieces.push({ kind: 'md', text: chunk.trim() })
    }
  }
  let last = 0
  for (let m of held.matchAll(/```(\w+)( [^\n]*)?\n([\s\S]*?)\n```/g)) {
    prose(held.slice(last, m.index))
    last = m.index! + m[0].length
    let [, lang, name = '', code] = m
    pieces.push(
      lang == 'sh'
        ? { kind: 'sh', lines: code.split('\n').filter(Boolean) }
        : lang == 'packages'
        ? { kind: 'packages' }
        : { kind: 'file', name: name.trim() || lang, text: code },
    )
  }
  prose(held.slice(last))
  return { head, pieces }
}

let piece = (p: Piece) =>
  p.kind == 'packages'
    ? h(Packages, {})
    : p.kind == 'md'
    ? h(Prose, { source: p.text })
    : p.kind == 'sh'
    ? h(
      'div',
      { className: 'Part_Lines' },
      p.lines.map((line) => h(Copy, { line })),
    )
    : p.kind == 'file'
    ? h('div', { className: 'File' }, [
      h('div', { className: 'File_Bar' }, p.name),
      h('pre', { className: 'File_Source' }, h('code', null, p.text)),
    ])
    : null

// What a part holds: the pieces before its first item, then its items as a
// numbered list.
let held = (pieces: Piece[]) => {
  let loose = pieces.findIndex((p) => p.kind == 'item')
  let before = loose < 0 ? pieces : pieces.slice(0, loose)
  let items: { title: string; pieces: Piece[] }[] = []
  for (let p of loose < 0 ? [] : pieces.slice(loose)) {
    if (p.kind == 'item') items.push({ title: p.title, pieces: [] })
    else items.at(-1)!.pieces.push(p)
  }
  return [
    ...before.map(piece),
    items.length
      ? h(
        'ol',
        { className: 'Part_List' },
        items.map((it) =>
          h('li', { className: 'Part_Item' }, [
            h('h3', { className: 'Part_Title' }, words(it.title)),
            ...it.pieces.map(piece),
          ])
        ),
      )
      : null,
  ]
}

/** A part's number: its place among the page's parts, the sections drawn
 * as one (`Part`, and `Setup`, which is a part with a form). */
export let numbered = (yak: Ctx['yak'], eid: string) =>
  yak.rows()
    .filter((b) => ['Part', 'Setup'].includes(text(b, 'pane', 'view')))
    .sort((a, b) =>
      Number(text(a, 'pane', 'order')) - Number(text(b, 'pane', 'order'))
    )
    .map((b) => text(b, 'pane', 'content'))
    .indexOf(eid) + 1

let Part: FunctionComponent<Ctx & { e: Bundle }> = ({ e, yak }) => {
  let eid = e.entity.eid
  let { head, pieces } = partOf(text(e, 'doc', 'body'))
  return h(
    'section',
    { className: 'Part', id: ANCHORS[eid], 'data-eid': eid },
    [
      h('div', { className: 'Part_Head' }, [
        h('span', { className: 'Bubble' }, String(numbered(yak, eid))),
        h('h2', null, words(text(e, 'doc', 'title'))),
        h(Prose, { source: head }),
      ]),
      h('div', { className: 'Part_Body' }, held(pieces)),
    ],
  )
}

/** The title block: the site's name and line, then `- term: value` lines. */
let Block: FunctionComponent<Ctx & { e: Bundle }> = ({ e }) => {
  let [line, ...rest] = text(e, 'doc', 'body').split('\n')
  let facts = rest.flatMap((l) => {
    let m = l.match(/^- ([^:]+): (.*)$/)
    return m ? [[m[1], m[2]]] : []
  })
  return h('footer', { className: 'Block', 'data-eid': e.entity.eid }, [
    h('div', { className: 'Block_Sign' }, [
      h(Logo, {
        className: 'Block_Logo',
        sizes: '(max-width: 760px) 60vw, 30vw',
        width: 440,
        height: 440,
        loading: 'lazy',
      }),
      h('strong', { className: 'Block_Name' }, words(text(e, 'doc', 'title'))),
      h('span', { className: 'Block_Line' }, words(line)),
    ]),
    h(
      'div',
      { className: 'Block_Facts' },
      facts.map(([term, value]) =>
        h('dl', null, [
          h('dt', { className: 'Block_Key' }, term),
          h('dd', { className: 'Block_Value' }, h(Prose, { source: value })),
        ])
      ),
    ),
  ])
}

/** The views this module draws, for views.ts's registry. */
export let parts = [
  { view: 'Part', Render: Part },
  { view: 'Block', Render: Block },
]
