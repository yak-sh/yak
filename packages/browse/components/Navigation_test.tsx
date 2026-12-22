/** @jsxImportSource react */
// The sidebar is a short list of places, each a plain link to its own page.
import { test, until } from '../testing.ts'
import { docs as schemaDocs } from '@yaks/vocab/vocab'
import { learn, vocab } from '../types.ts'
import { assertEquals } from '@std/assert'
import { act } from '@yaks/react/testing'
import { config, owner } from '../live.ts'
import { host } from '../host_testing.ts'
import { bindHistory, route } from '../history.ts'
import { searchOpen } from '../live.ts'
import { Navigation } from './Navigation.tsx'
import { offerPlaces } from './offers.ts'
import { home as asks } from '@yaks/project/views'
import { mount } from './mount.ts'
import '../domain-host.tsx'

let chat = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

test('the sidebar lists its places, lights the one you are on, and goes where you ask', async () => {
  let docs = vocab.docs
  learn([...docs, ...schemaDocs])
  let prior = config.host
  config.host = 'browser.test'
  let wire = host(() => ({ bundles: [] }))
  owner.value = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  offerPlaces({
    destinations: [{ key: 'bugs', name: 'Bugs', icon: 'bug', query: '.task' }],
    pinned: [() => [{ eid: chat, name: 'Chat with Ada', icon: 'bot' }]],
  })
  bindHistory(undefined)
  let mounted!: ReturnType<typeof mount>
  act(() => {
    mounted = mount(<Navigation />)
  })
  let { root, free } = mounted
  let lines = () =>
    [...root.querySelectorAll('.Shell_Item')].map((a) => [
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
    [...root.querySelectorAll('.Shell_Item')].find((a) =>
      a.textContent == name
    )!
  try {
    assertEquals(lines(), [
      ['Home', '/'],
      ['Chat with Ada', '/bbbbbbbbbb'],
      ['New', '/?page=new'],
      ['Favorites', '/?page=favorites'],
      ['Recent', '/?page=recent'],
      ['Bugs', '/?page=bugs'],
      ['Sessions', '/?page=sessions'],
      ['Schema', '/?page=map'],
      ['Configuration', '/?page=config'],
    ])
    assertEquals(lit(), 'Home')
    await send(line('Bugs'), 'click')
    assertEquals([route.value, lit()], ['/?page=bugs', 'Bugs'])
    await send(line('Configuration'), 'click')
    assertEquals([route.value, lit()], ['/?page=config', 'Configuration'])
    await send(root.querySelector('[aria-label="Search (/)"]')!, 'click')
    assertEquals(searchOpen.value, true)
    assertEquals(route.value, '/?page=config')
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

test('the owner’s Asks lead the sidebar, saying how many wait', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let actor = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  let wire = host((a) =>
    a.subscribe.includes('.count')
      ? { bundles: [], tally: { '': 7 } }
      : { bundles: [] }
  )
  owner.value = actor
  offerPlaces({ home: asks })
  bindHistory(undefined)
  let mounted!: ReturnType<typeof mount>
  act(() => {
    mounted = mount(<Navigation />)
  })
  try {
    let first = () => mounted.root.querySelector('.Shell_Item')?.textContent
    await until(() => first() == 'Asks7')
  } finally {
    mounted.free()
    wire.free()
    owner.value = undefined
    offerPlaces({})
    config.host = prior
  }
})
