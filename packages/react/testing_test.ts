import { equal, test } from '@yaks/testing'
import { createElement as h, useEffect, useState } from 'react'
import { act } from './testing.ts'
import { mount } from './test-dom.ts'

// Each effect asks for one more render, so the count reaches 3 only after
// renders React schedules for itself.
let Count = () => {
  let [n, set] = useState(0)
  useEffect(() => void (n < 3 && set(n + 1)), [n])
  return h('p', null, n)
}

let views: ReturnType<typeof mount>[] = []
let draw = () => void views.push(mount(h(Count)))
let shown = async (...acts: Promise<void>[]) => {
  try {
    await Promise.all(acts)
    return views.map((v) => v.root.textContent)
  } finally {
    for (let v of views.splice(0).reverse()) v.free()
  }
}

test('act resolves once the renders and effects it started settle', async () => {
  equal(await shown(act(draw)), ['3'])
})

test('act settles what its callback starts after it awaits', async () => {
  let later = async () => {
    await null
    draw()
  }
  equal(await shown(act(later)), ['3'])
})

test('acts awaited together each settle', async () => {
  equal(await shown(act(draw), act(draw)), ['3', '3'])
})
