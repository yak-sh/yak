import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import type { Bundle } from '@yaks/graph'
import { act } from '@yaks/react/testing'
import { render } from '@yaks/react/draw'
import { equal, lend, test } from '@yaks/testing'
import { confirmAsked, confirmedRow } from './operator-consent.ts'
import { contactCard, Pressing } from './views.ts'

let NUMBER = '+12695550142'
let row = {
  entity: { eid: 'c1' },
  operator_contact: { person: 'p', address: NUMBER },
} as unknown as Bundle

let open = (answers: Parameters<typeof confirmedRow>[1][]) => {
  let { document, Event } = parseHTML('<html><body><main></main></body></html>')
  let root = document.querySelector('main')!
  let back = lend('document', document)
  let sent: ReturnType<typeof confirmAsked>[] = []
  let press = (b: Bundle) => {
    sent.push(confirmAsked([b]))
    return Promise.resolve([confirmedRow('c1', answers.shift()!)])
  }
  let q = (sel: string) => root.querySelector(sel) as HTMLInputElement
  return {
    sent,
    q,
    draw: () =>
      act(() =>
        render(h(Pressing.Provider, { value: press }, contactCard(row)), root)
      ),
    send: () =>
      act(() => {
        q('form').dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
      }),
    [Symbol.dispose]() {
      render(null, root)
      back()
    },
  }
}

test('a contact’s form agrees to texts, asks for the code texted, then says the number is confirmed', async () => {
  using page = open([
    { pending: true, number: NUMBER, message: 'We texted you a code.' },
    { confirmed: NUMBER },
  ])
  await page.draw()
  equal(page.q('[data-contact-code]').hasAttribute('hidden'), true)
  page.q('[name=agreed]').checked = true
  await page.send()
  equal(page.q('[data-contact-code]').hasAttribute('hidden'), false)
  equal(page.q('[type=submit]').textContent, 'Confirm number')
  equal(page.q('[data-contact-status]').textContent, 'We texted you a code.')
  page.q('[name=code]').value = ' 123456 '
  await page.send()
  equal(page.sent, [
    { contact: 'c1', number: NUMBER, agreed: true, code: '' },
    { contact: 'c1', number: NUMBER, agreed: true, code: '123456' },
  ])
  equal(page.q('[type=submit]').hasAttribute('disabled'), true)
  equal(
    page.q('[data-contact-status]').textContent,
    'Number confirmed. Your Operator can send texts to the confirmed number.',
  )
})

test('a refused contact form says why and keeps its button', async () => {
  using page = open([{ refused: 'Tick the box to agree to texts.' }])
  await page.draw()
  await page.send()
  equal(page.sent[0]?.agreed, false)
  equal(
    page.q('form').textContent!.includes('Tick the box to agree to texts.'),
    true,
  )
  equal(page.q('[type=submit]').hasAttribute('disabled'), false)
})
