import { equal, ok, test } from '@yaks/testing'
import {
  AT,
  operatorRows,
  operatorView,
  page,
} from './operator-settings_fixture_test.ts'
import { parseHTML } from 'linkedom'
import { operatorSections } from '@yaks/dashboard/page-parts'

test('the texts card names the Operator and its numbers, over the words agreed to', () => {
  let at = page(
    operatorView({ from: '+18663141594', call: '+18663141594' }),
    operatorRows(),
  ).querySelector('#texts')!
  equal(at.getAttribute('data-save'), 'texts')
  ok(at.textContent!.includes('Text or call 866-314-1594'))
  ok(at.textContent!.includes('to contact your Operator.'))
  ok(
    at.querySelector('[name=agreed] + span')!.textContent!.endsWith(
      "Agreeing isn't required to use yaks.app.",
    ),
  )
})

test('the Operator goes by the name its settings hold, and its voice card plays each sample from the page', () => {
  let named = page(
    operatorView(),
    operatorRows({ settings: { name: 'Caleb', voice: 'marin' } }),
  )
  let form = named.querySelector('form#voice')!
  equal(form.getAttribute('data-save'), 'voice')
  equal(
    form.querySelector('[data-sample]')?.getAttribute('data-sample'),
    `${AT}?sample=draco`,
  )
  equal(form.textContent!.includes('How Caleb sounds'), true)
  equal(
    form.querySelector<HTMLInputElement>('[name=voice]:checked')?.value,
    'marin',
  )
  equal(
    named.querySelector<HTMLInputElement>('#name [name=name]')?.value,
    'Caleb',
  )
  let unnamed = page(operatorView(), operatorRows({ settings: {} }))
  equal(unnamed.textContent!.includes('Elihu is this space’s Operator.'), true)
})

test('a few voices are listed with the one picked, and the rest are folded', () => {
  let voices = [...'abcdefgh'].map((id) => ({ id, name: id, about: '' }))
  let offer = {
    setup: { voice: 'a', pace: 'calm' },
    voices,
    paces: [{ id: 'calm', name: 'Calm', about: '' }],
  }
  let split = (at: HTMLElement) => {
    let all = [...at.querySelectorAll('[name=voice]')]
    let ids = (folded: boolean) =>
      all.filter((i) => !!i.closest('details') == folded)
        .map((i) => i.getAttribute('value')).join('')
    return [ids(false), ids(true)]
  }
  let rows = operatorRows({ settings: { name: 'Elihu', voice: 'h' } })
  equal(split(page(operatorView({ offer }), rows)), ['abcdeh', 'fg'])
})

test('the name and voices are drawn before the settings are in, none picked', () => {
  let at = page(operatorView(), operatorRows({ settings: undefined }))
  equal(at.querySelector('#name [name=name]')?.getAttribute('value'), 'Elihu')
  equal(at.querySelectorAll('#voice [name=voice]').length, 2)
  equal(at.querySelector('#voice [checked]'), null)
})

test("the alerts card is drawn from the person's rows and the page's key", () => {
  let at = page(
    operatorView({ key: 'vapid' }),
    operatorRows({
      alerting: { channel: 'text', by: 'text', browsers: 2 },
      texting: { number: '+12695550142', at: '2026-11-01T00:00:00Z' },
    }),
  ).querySelector('#alerts')!
  equal(at.getAttribute('data-save'), 'alerts')
  equal(
    at.querySelector<HTMLInputElement>('[name=channel]:checked')?.value,
    'text',
  )
  equal(at.querySelector('[data-push]')?.getAttribute('data-push'), 'vapid')
  for (let to of ['269-555-0142', 'ada@example.test', '2 browsers']) {
    ok(at.textContent!.includes(to), to)
  }
})

test('the Operator page has a visible anchor for each section a jump lands on', () => {
  let { document } = parseHTML(`<body>${page().outerHTML}</body>`)
  for (let { id } of Object.values(operatorSections)) {
    let section = document.getElementById(id)
    ok(section && !section.closest('[hidden]'), id)
  }
})
