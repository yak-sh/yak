/** @jsxImportSource react */
import { equal, test, until } from '@yaks/testing'
import '../testing.ts'
import { createElement as h } from 'react'
import { type Bundle, Disclosure, disclosureAt } from '@yaks/ux'
import { parse } from '@yaks/query'
import { mint } from '@yaks/graph'
import { cache, clearResolved, type Comps, config, ent } from '../live.ts'
import { host } from '../host_testing.ts'
import { adaptViews, inspectIo } from './inspect.tsx'
import { extend } from './registry.ts'
import { Page } from './App.tsx'
import { mount } from './mount.ts'

test("a view's own page state, set through the inspector's io, redraws it", async () => {
  let eid = disclosureAt('inspect-test')
  let [view] = adaptViews([{
    view: 'Disclosure',
    match: parse('.entity'),
    Render: ({ io }) =>
      h(Disclosure, {
        e: io.state(eid) ?? { entity: { eid } },
        onChange: (b: Bundle) => io.set([b]),
        summary: 'more',
      }, 'the rest'),
  }])
  if (!('Render' in view)) throw Error('Missing inspector view')
  let mounted = mount(h(view.Render, { e: ent(eid) }))
  try {
    ;(mounted.root.querySelector('summary') as HTMLElement).click()
    await until(() => !!mounted.root.querySelector('details[open]'), {
      label: 'opened',
    })
  } finally {
    mounted.free()
  }
})

// The page an inspector view's link to `b` opens, held until it is `b`'s own.
// `b` is the cache's row and the wire's bundle at once.
let opens = async (b: Comps & Bundle) => {
  let eid = b.entity.eid
  cache.value = { [eid]: b }
  clearResolved()
  let wire = host(() => ({ bundles: [b] }))
  let mounted = mount(h(Page, { at: inspectIo.link(eid) }))
  try {
    await until(() => mounted.root.querySelector('[data-page=own]'), {
      label: `${eid}'s own page`,
    })
  } finally {
    mounted.free()
    wire.free()
    clearResolved()
    cache.value = {}
  }
}

test('an entity an inspector view links to opens on its own page, not Debug', async () => {
  let own = () => h('p', { 'data-page': 'own' }, 'its own page')
  let drop = extend([
    { view: 'Full', match: parse('.trace'), Render: own },
    { view: 'Full', match: parse('.effect'), Render: own },
  ])
  try {
    // A trace never travels the wire, so it opens from the cache, by the
    // pair its store gave it.
    await opens({
      entity: { eid: 't', num: 7, prefix: 'T' },
      trace: { op: 'effect', name: 'session_run' },
    })
    // One with no number is addressed by its short eid, as a vocabulary
    // entity is.
    await opens({
      entity: { eid: '64ce287e-9f00-4000-8000-000000000001' },
      effect: {},
    })
  } finally {
    drop()
  }
})

test('an inspector past link draws the fetched snapshot without replacing the live row', async () => {
  let eid = mint()
  let b = {
    entity: { eid },
    doc: { eid, title: 'Live note', body: 'Live words.' },
  }
  let tx = 'old'
  let wire = host(() => ({ bundles: [b] }))
  let oldHost = config.host
  let go = globalThis.fetch
  let asked: string[] = []
  config.host = 'box.test'
  globalThis.fetch = (input, init) => {
    let url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname != '/web/past') return go(input, init)
    asked.push(
      url.searchParams.get('id') ?? '',
      url.searchParams.get('at') ?? '',
    )
    return Promise.resolve(Response.json({
      state: 'kept',
      tx: { entity: { eid: tx }, _tx: { at: '2026-12-29T00:00:00Z' } },
      held: { content: { body: 'Kept words.' } },
      incomplete: true,
    }))
  }
  cache.value = { [eid]: b }
  clearResolved()
  let mounted = mount(h(Page, { at: inspectIo.past!(eid, tx) }))
  try {
    await until(() =>
      mounted.root.querySelector('.Body')?.textContent == 'Kept words.'
    )
    equal(asked, [eid, tx])
    equal(ent(eid).doc?.body, 'Live words.')
  } finally {
    mounted.free()
    globalThis.fetch = go
    config.host = oldHost
    wire.free()
    clearResolved()
    cache.value = {}
  }
})
