// A session's Conversation view asks for its entries and draws each line as
// every transcript does: a call and the result that answered it are one line.
import { equal, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { resolve } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import type { Bundle } from '@yaks/graph'
import type { Io, View } from '@yaks/inspect'
import { asked, conversationViews, PAGE } from './talk.ts'

let entry = (eid: string, seq: number, comps: Record<string, unknown>) => ({
  entity: { eid },
  entry: { session: 's1', seq },
  ...comps,
})
let entries: Bundle[] = [
  entry('a', 1, { content: { body: 'Find the map' } }),
  entry('c', 2, { call: { to: 'read', args: { path: 'map' } } }),
  entry('r', 3, { result: { call: 'c' }, content: { body: 'the map' } }),
  entry('o', 4, { output: {}, content: { body: 'Found **it**.' } }),
]
let session = { entity: { eid: 's1' }, session: {} }
let asks: string[] = []
let io = {
  ask: (a: Record<string, string>) => {
    asks.push(...Object.values(a))
    return { entries: { rows: entries, ready: true } }
  },
  state: () => undefined,
  link: (eid: string) => `/${eid}`,
  set: () => {},
} as unknown as Io

let views = { renderers: conversationViews }
let view = resolve(views as never, session, 'Conversation', loadVocab([])) as
  | View
  | undefined
let html = renderToString(
  h(view!.Render, { e: session, io, got: {}, ctx: {} } as never),
)
let { document } = parseHTML(`<main>${html}</main>`)

test('a session draws as its conversation, from the entries it asks for', () => {
  equal(asks, [asked('s1', PAGE), '.entity.eid=read&*'])
  equal(
    [...document.querySelectorAll('[id^=row-]')].map((r) => r.id),
    ['row-a', 'row-c', 'row-o'],
  )
  equal(document.querySelector('#row-o strong')?.textContent, 'it')
  equal(
    document.querySelector('#row-a .Transcript_Bubble')?.textContent,
    'Find the map',
  )
  // A tool that says nothing of itself is said with what it was called with.
  equal(
    document.querySelector('#row-c summary')?.textContent,
    'Used a tool: map',
  )
  // Each line leads to its entry's own page.
  equal(document.querySelector('#row-o .Menu_More')?.getAttribute('href'), '/o')
  equal(document.querySelector('#row-o [data-disclosure-mark]'), null)
})
