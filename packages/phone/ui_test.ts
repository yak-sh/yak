// The texts card as a browser reads it: the numbers to text and call, and
// what someone who agreed to texts, or has not yet, can do.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { type Texts, TextsCard } from './ui.ts'

let N = '+18663141594'
let texting = { number: '+12695550142', at: '2026-11-01T00:00:00Z' }
let card = (over: Partial<Texts> = {}): HTMLElement =>
  parseHTML(`<html><body>${
    renderToStaticMarkup(h(TextsCard, {
      title: 'Texts',
      about: 'Text Kit.',
      who: 'Kit',
      consent: 'I agree to receive texts.',
      ...over,
    }))
  }</body></html>`).document.body
let link = (at: HTMLElement, scheme: string) => {
  let a = at.querySelector(`a[href^="${scheme}:"]`)
  return a && [a.getAttribute('href'), a.textContent]
}
let says = (at: HTMLElement, words: string) =>
  equal(at.textContent!.includes(words), true, words)

test('the texts card names the numbers to text and call, to anyone', () => {
  let both = card({ texting, from: N, call: N })
  equal(link(both, 'sms'), [`sms:${N}`, 'Text'])
  equal(link(both, 'tel'), [`tel:${N}`, '866-314-1594'])
  says(both, 'Text or call 866-314-1594 to contact Kit.')
  says(card({ from: N, call: N }), 'from the mobile number you agree')
  says(card({ texting, call: N }), 'Call 866-314-1594 to contact Kit.')
  let text = card({ texting, from: N })
  equal(link(text, 'tel'), null)
  says(text, 'Text 866-314-1594 to contact')
  let none = card({ texting })
  equal(link(none, 'sms'), null)
  says(none, 'reply to the number your welcome text came from.')
})

test('a number agreed to changes behind a button, beside Stop texts; without one the field shows', () => {
  let shown = (at: HTMLElement) =>
    !at.querySelector('#texts-number')!.closest('[hidden]')
  let on = card({ texting })
  let reveal = on.querySelector('[data-reveal]')
  let stop = on.querySelector('[data-stop-texts]')
  equal([reveal?.textContent, stop?.textContent], [
    'Change number',
    'Stop texts',
  ])
  equal(reveal?.parentElement === stop?.parentElement, true)
  equal(shown(on), false)
  let fresh = card()
  equal(fresh.querySelector('[data-reveal], [data-stop-texts]'), null)
  equal(shown(fresh), true)
  equal(
    [...fresh.querySelectorAll('input')].map((i) => i.getAttribute('name')),
    ['number', 'agreed'],
  )
})

test('once a code was texted the card asks for it, with the number still showing', () => {
  for (let at of [card({ coded: true }), card({ texting, coded: true })]) {
    let code = at.querySelector('#texts-code')
    equal([!!code, !!code?.closest('[hidden]')], [true, false])
  }
})
