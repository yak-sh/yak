// How a directory row reads in the inspector, and what the admin opens from
// its page.
import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { render } from '@yaks/react'
import type { Bundle } from '@yaks/render'
import type { Props } from '@yaks/inspect'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { views } from './views.ts'
import { inspectViews } from './inspect.ts'

let vocab = loadVocab([kernelDoc, {
  $id: 'directory-views-test',
  $defs: Object.fromEntries(
    ['person', 'space', 'app', 'email'].map((name) => [
      name,
      { component: true, type: 'object', properties: {} },
    ]),
  ),
}], [kernelKeywords])
let ann: Bundle = {
  entity: { eid: 'ann' },
  person: {},
  doc: { title: 'Ann' },
  email: { address: 'ann@x.com' },
}
let home: Bundle = { entity: { eid: 'home' }, space: { slug: 'ann' } }
let notes: Bundle = {
  entity: { eid: 'notes' },
  app: { slug: 'notes', space: 'home', access: 'private' },
  doc: { title: 'Field notes' },
}
let host = {
  name: (eid: string) => eid == 'home' ? 'ann' : eid,
  link: (eid: string) => `/${eid}`,
}
let said = (b: Bundle, view: string) =>
  renderToStaticMarkup(render(views, b, view, vocab, host)!)
    .replace(/<[^>]*>/g, '')

test('a person, a space and an app each read by name, with their address', () => {
  equal([ann, home, notes].map((b) => said(b, 'List.Tile')), [
    'Ann ann@x.com',
    'ann',
    'Field notes ann/notes · private',
  ])
  equal(said(home, 'Title'), 'ann')
})

test("a space's page opens its Operator, visits, contract and each owner's Connections", () => {
  let answer = (rows: Bundle[]) => ({ rows, ready: true })
  let io = {
    ...host,
    vocab,
    get: () => undefined,
    id: (b: Bundle) => b.entity.eid,
    kind: () => 'space',
    when: (at: string) => at,
    edits: false,
    can: () => false,
    show: () => null,
    state: () => undefined,
    ask: (asks: Record<string, string>) =>
      Object.fromEntries(
        Object.keys(asks).map((k) => [k, answer(k == 'people' ? [ann] : [])]),
      ),
  } as unknown as Props['io']
  let seat: Bundle = {
    entity: { eid: 'seat' },
    member: { person: 'ann', space: 'home', role: 'owner' },
  }
  let links = (i: number, e: Bundle) =>
    [
      ...renderToStaticMarkup(
        h(inspectViews[i].Render, {
          e,
          io,
          ctx: {},
          got: { owners: answer([seat]) },
        }),
      ).matchAll(/href="(\/admin[^"]*)"/g),
    ].map((m) => m[1].replaceAll('&amp;', '&'))
  for (let i of [0, 2]) {
    equal(links(i, home), [
      '/admin/home/_web/sessions',
      '/admin/visits/home',
      '/admin/support-contracts/home',
      '/admin/connections?space=ann&person=ann',
    ])
  }
  for (let i of [1, 4]) equal(links(i, notes), ['/admin/visits/notes'])
})
