// A form over a desk whose changes this page's Preact cannot see (a yaks
// app's client.js drafts, bundled apart): a draft typed in another tab, or
// restored once the person is known, still draws.
import { createElement as h, useState } from 'react'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { parseHTML } from 'linkedom'
import { equal, lend, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { Submit } from './Submit.ts'

let texts = new Map<string, string>()
let followers = new Set<() => void>()
let desk = {
  text: (place: string) => texts.get(place) ?? '',
  type: (place: string, text: string) => {
    texts.set(place, text)
    for (let fn of followers) fn()
  },
  spend: (place: string) => desk.type(place, ''),
  follow: (fn: () => void) => {
    followers.add(fn)
    fn()
    return () => followers.delete(fn)
  },
}
let Form = () => {
  let [e, setE] = useState<Bundle>()
  return h(Submit<object>, {
    at: 'note',
    place: 'note:body',
    drafts: desk,
    e,
    onChange: setE,
    read: () => Promise.resolve({}),
    send: () => Promise.resolve(undefined),
    render: ({ state }) => h('p', {}, String(state.values?.body ?? '')),
  })
}

test('a draft typed elsewhere draws, and stops being followed on unmount', async () => {
  let { document } = parseHTML('<html><body><main></main></body></html>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  try {
    await act(() => render(h(Form, {}), root))
    await until(() => root.querySelector('p'))
    equal(root.textContent, '')
    await act(() =>
      desk.type('note:body', JSON.stringify({ body: 'Back on Monday' }))
    )
    equal(root.textContent, 'Back on Monday')
    await act(() => render(null, root))
    equal(followers.size, 0)
  } finally {
    back()
  }
})

test('a form with nothing to read draws on its first frame', async () => {
  let { document } = parseHTML('<html><body><main></main></body></html>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let Bare = () => {
    let [e, setE] = useState<Bundle>()
    return h(Submit<object>, {
      at: 'bare',
      place: 'bare:body',
      drafts: desk,
      e,
      onChange: setE,
      send: () => Promise.resolve(undefined),
      render: () => h('form', {}, 'ready'),
    })
  }
  try {
    await act(() => render(h(Bare, {}), root))
    equal(root.querySelector('form')?.textContent, 'ready')
    equal(root.querySelector('.Loading'), null)
    await act(() => render(null, root))
  } finally {
    back()
  }
})
