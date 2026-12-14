// The box a key is pasted in, as a live page draws it: asked for while the
// connection needs a key or its last was refused, gone once it is connected;
// what was typed goes to `save`, and the box is emptied.
import { cleanup, test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { stage } from '../react/test-dom.ts'
import { KeyForm, type Pasted } from './form.ts'

type Stands = { held: boolean; refused?: string }
let needed: Stands = { held: false }
let connected: Stands = { held: true }

let drawn = (stands: Stands) => {
  let { root, free } = stage()
  cleanup(free)
  let saved: Pasted[] = []
  let draw = (stands: Stands) =>
    render(
      h(KeyForm, {
        id: 'c',
        title: 'Key for Cloudflare',
        fields: [{ name: 'key', label: 'Key' }],
        ...stands,
        save: (given) => (saved.push(given), Promise.resolve()),
      }),
      root,
    )
  draw(stands)
  return { root, saved, draw }
}

let submitted = async (stands: Stands, key: string) => {
  let drawing = drawn(stands)
  let { root, saved } = drawing
  root.querySelector('input')!.value = key
  let form = root.querySelector('form')!
  // linkedom's form has no reset, as a browser's has
  form.reset = () => root.querySelectorAll('input').forEach((i) => i.value = '')
  form.dispatchEvent(
    new root.ownerDocument.defaultView!.Event('submit', {
      bubbles: true,
      cancelable: true,
    }),
  )
  await until(() => saved.length > 0, { label: 'saved' })
  return drawing
}

test('a needed key is pasted into a masked box and handed to save', async () => {
  assertEquals(
    drawn(needed).root.querySelector('input')!.getAttribute('type'),
    'password',
  )
  assertEquals((await submitted(needed, 'cfut_live')).saved, [{
    key: 'cfut_live',
  }])
})

test('a saved key, once connected, says so and offers no box', async () => {
  let { root, draw } = await submitted(needed, 'cfut_live')
  await until(() => root.textContent!.includes('Saved.'), { label: 'said' })
  draw(connected)
  assertEquals(root.querySelector('input'), null)
  assertEquals(root.textContent!.includes('connected'), true)
  assertEquals(root.textContent!.includes('Saved.'), true)
})

test('a refused key is asked for again, and a connected one asks nothing', () => {
  assertEquals(
    drawn({ held: true, refused: 'Invalid token.' }).root.textContent
      ?.includes('refused the last key: Invalid token. Paste'),
    true,
  )
  assertEquals(drawn(connected).root.innerHTML, '')
})
