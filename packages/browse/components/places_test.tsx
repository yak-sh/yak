/** @jsxImportSource react */
// The sidebar is a short list of places, each a plain link to its own page.
import { test, until } from '../testing.ts'
import { docs as schemaDocs } from '@yaks/vocab/vocab'
import { learn, vocab } from '../types.ts'
import { assertEquals } from '@std/assert'
import { act } from '@yaks/react/testing'
import { config, owner } from '../live.ts'
import { host, reader } from '../host_testing.ts'
import { bindHistory, route } from '../history.ts'
import { searchOpen } from '../live.ts'
import { AppSidebar } from './places.tsx'
import { Page } from './App.tsx'
import { offerPlaces } from './offers.ts'
import { home as updates } from '@yaks/project/views'
import { mount } from './mount.ts'
import '../domain-host.tsx'

test('the sidebar lists its places, lights the one you are on, and goes where you ask', async () => {
  let docs = vocab.docs
  learn([...docs, ...schemaDocs])
  let prior = config.host
  config.host = 'browser.test'
  let wire = host(() => ({ bundles: [] }))
  owner.value = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  offerPlaces({
    places: [{
      href: '/bugs',
      label: 'Bugs',
      icon: [],
      page: { query: '.task' },
    }],
    pinned: [
      () => [{ href: '/bbbbbbbbbb', label: 'Chat with Ada', icon: [] }],
    ],
  })
  bindHistory(undefined)
  let mounted!: ReturnType<typeof mount>
  act(() => {
    mounted = mount(<AppSidebar />)
  })
  let { root, free } = mounted
  let lines = () =>
    [...root.querySelectorAll('[data-side-part=places] .SideNav_Link')].map((
      a,
    ) => [
      a.textContent,
      a.getAttribute('href'),
    ])
  let lit = () => root.querySelector('[aria-current=page]')?.textContent
  // An unmodified press, or a key, as a person's would arrive.
  let send = (el: Element, type: string, key?: string) =>
    act(() => {
      let ev = new root.ownerDocument.defaultView!.Event(type, {
        bubbles: true,
        cancelable: true,
      })
      el.dispatchEvent(Object.assign(ev, { key, button: 0 }))
    })
  let line = (name: string) =>
    [...root.querySelectorAll('.SideNav_Link')].find((a) =>
      a.textContent == name
    )!
  try {
    assertEquals(lines(), [
      ['Home', '/'],
      ['Chat with Ada', '/bbbbbbbbbb'],
      ['New', '/new'],
      ['Favorites', '/favorites'],
      ['Recent', '/recent'],
      ['Bugs', '/bugs'],
      ['Sessions', '/sessions'],
      ['Schema', '/map'],
      ['Configuration', '/config'],
    ])
    assertEquals(lit(), 'Home')
    await send(line('Bugs'), 'click')
    assertEquals([route.value, lit()], ['/bugs', 'Bugs'])
    await send(line('Configuration'), 'click')
    assertEquals([route.value, lit()], ['/config', 'Configuration'])
    await send(root.querySelector('a[href="#search"]')!, 'click')
    assertEquals(searchOpen.value, true)
    assertEquals(route.value, '/config')
    searchOpen.value = false
  } finally {
    free()
    wire.free()
    owner.value = undefined
    offerPlaces({})
    config.host = prior
    learn(docs)
  }
})

test('the owner’s Updates lead the sidebar, saying how many wait', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let actor = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  let wire = host((a) =>
    a.subscribe.includes('.count')
      ? { bundles: [], tally: { '': 7 } }
      : { bundles: [] }
  )
  owner.value = actor
  offerPlaces({ home: updates })
  bindHistory(undefined)
  let mounted!: ReturnType<typeof mount>
  act(() => {
    mounted = mount(<AppSidebar />)
  })
  try {
    let first = () =>
      mounted.root.querySelector('[data-side-part=places] .SideNav_Link')
    await until(() => first()?.textContent == 'Updates7')
  } finally {
    mounted.free()
    wire.free()
    owner.value = undefined
    offerPlaces({})
    config.host = prior
  }
})

test('Recent interleaves records by last change, including untouched creations', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let stamp = (day: number) => ({ at: `2026-12-${day}T00:00:00Z` })
  let records = [
    {
      entity: { eid: 'edited' },
      task: {},
      doc: { title: 'A task edited last' },
      created: stamp(10),
      updated: stamp(20),
    },
    {
      entity: { eid: 'letter' },
      mail: {},
      doc: { title: 'A new letter' },
      created: stamp(19),
    },
    {
      entity: { eid: 'entry' },
      entry: {},
      doc: { title: 'A transcript line' },
      created: stamp(21),
    },
    {
      entity: { eid: 'design' },
      design: {},
      doc: { title: 'An older design' },
      created: stamp(15),
    },
  ]
  let read = reader(records)
  let wire = host((a) => ({
    bundles: /\.order=-(updated|created)\.at/.test(a.subscribe)
      ? read(a.subscribe)
      : [],
  }))
  let drawn = mount(<Page at='/recent' />)
  try {
    let text = () => drawn.root.textContent ?? ''
    await until(() => text().includes('An older design'))
    assertEquals(text().includes('A transcript line'), false)
    assertEquals(
      text().indexOf('A task edited last') < text().indexOf('A new letter'),
      true,
    )
    assertEquals(
      text().indexOf('A new letter') < text().indexOf('An older design'),
      true,
    )
    assertEquals(
      wire.asked().some(({ subscribe }) =>
        subscribe.includes('.entity.eid=recent')
      ),
      false,
    )
  } finally {
    drawn.free()
    wire.free()
    config.host = prior
  }
})
