/** The sign-in form's two steps, driven through its bundle. */
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { lend, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { frames } from '../preact/draw.ts'
import { SignIn, signInAt, signInOf, type SignInState } from './SignIn.ts'

let page = (start: SignInState, refuse?: string) => {
  let { document } = parseHTML('<main></main>')
  let backs = [lend('document', document), frames((f) => setTimeout(f))]
  let root = document.querySelector('main')!
  let calls: string[] = []
  let row: Bundle = { entity: { eid: signInAt('test') }, SignIn: start }
  let door = {
    ask: (address: string) => {
      calls.push(`ask ${address}`)
      return Promise.resolve(refuse)
    },
    spend: (address: string, code: string) => {
      calls.push(`spend ${address} ${code}`)
      return Promise.resolve(refuse)
    },
  }
  let done = 0
  let draw = () =>
    render(
      h(SignIn, {
        e: row,
        door,
        onChange: (b: Bundle) => {
          row = b
          draw()
        },
        onDone: () => void done++,
      }),
      root,
    )
  draw()
  let submit = () =>
    root.querySelector('form')!.dispatchEvent(
      new document.defaultView!.Event('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
  return {
    root,
    calls,
    submit,
    state: () => signInOf(row),
    done: () => done,
    [Symbol.dispose]: () => {
      render(null, root)
      for (let back of backs.reverse()) back()
    },
  }
}

test('an address asks for its code, and the code signs in', async () => {
  using p = page({ address: ' ada@example.com ' })
  assert(p.root.querySelector('[name=address]'))
  p.submit()
  await until(() => p.state().asked)
  assertEquals(p.calls, ['ask ada@example.com'])
  await until(() => p.root.querySelector('[name=code]'))
  using q = page({ address: 'ada@example.com', asked: true, code: '123456' })
  q.submit()
  await until(() => q.state().done)
  assertEquals(q.calls, ['spend ada@example.com 123456'])
  assertEquals(q.state().code, '')
  assertEquals(q.done(), 1)
  await until(() => q.root.textContent == 'You are signed in.')
})

test('a refused code says why and stays on its step', async () => {
  using p = page(
    { address: 'ada@example.com', asked: true, code: '000000' },
    'The code was mistyped.',
  )
  p.submit()
  await until(() => p.state().said)
  assertEquals(p.state().done, undefined)
  assertEquals(p.done(), 0)
  await until(() =>
    p.root.querySelector('[role=alert]')?.textContent ==
      'The code was mistyped.'
  )
  assert(p.root.querySelector('[name=code]'))
})
