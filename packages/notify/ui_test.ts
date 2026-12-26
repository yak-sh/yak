// The alerts card as a browser reads it: the ways offered, the one checked,
// and what is said of a browser that was lost.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { type Alerts, AlertsCard } from './ui.ts'

let card = (over: Partial<Alerts> = {}): HTMLElement =>
  parseHTML(`<html><body>${
    renderToStaticMarkup(h(AlertsCard, {
      title: 'Alerts',
      about: 'Choose how Kit reaches you.',
      by: 'text',
      browsers: 0,
      ...over,
    }))
  }</body></html>`).document.body
let checked = (at: HTMLElement) =>
  at.querySelector('[name=channel]:checked')?.getAttribute('value')
let ways = (at: HTMLElement) =>
  [...at.querySelectorAll('[name=channel]')].map((i) => i.getAttribute('value'))

test('alerts check the way chosen, else the way they go now, and offer this browser only where notifications are on', () => {
  let going = card()
  equal([checked(going), ways(going)], ['text', ['text', 'email', 'updates']])
  equal(going.querySelector('[data-push-device]'), null)
  let chosen = card({ channel: 'updates', by: 'push', browsers: 2, push: 'k' })
  equal([checked(chosen), ways(chosen)], [
    'updates',
    ['push', 'text', 'email', 'updates'],
  ])
  equal(chosen.querySelector('[data-push]')?.getAttribute('data-push'), 'k')
  equal(chosen.textContent!.includes('on the 2 browsers you allowed'), true)
  equal(
    chosen.querySelector('[data-push-device]')?.hasAttribute('hidden'),
    true,
  )
})

test('a person whose browser was lost is told which way alerts go', () => {
  let lost = card({ channel: 'push', by: 'email', push: 'k' })
  equal(lost.textContent!.includes('Alerts are going by email for now.'), true)
})
