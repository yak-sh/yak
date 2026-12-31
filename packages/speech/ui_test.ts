// The voice and calls cards as a browser reads them: what their host offers,
// in the order offered, the one picked now checked in each field, and where
// each voice's sample plays from.
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { type Calls, CallsCard, type Offer, VoiceCard } from './ui.ts'

let offer: Offer = {
  setup: { voice: 'ash', pace: 'brisk' },
  voices: [
    { id: 'draco', name: 'Draco', about: 'Calm', like: 'a butler' },
    { id: 'ash', name: 'Ash', about: 'Warm' },
  ],
  paces: [
    { id: 'relaxed', name: 'Relaxed', about: 'Slow' },
    { id: 'brisk', name: 'Brisk', about: 'Fast' },
  ],
}
let calls: Calls = {
  setup: { model: 'quick', backend: 'big', speaker: 'calm' },
  ways: [
    { model: 'talky', about: 'At once' },
    { model: 'quick', about: 'After a pause' },
  ],
  backends: [
    { id: 'operator', about: 'It' },
    { id: 'big', about: 'Them' },
  ],
  speakers: [
    { model: 'flash', about: 'Soon' },
    { model: 'calm', about: 'Later' },
  ],
}
let { document } = parseHTML(renderToString(h(
  'div',
  null,
  h(VoiceCard, { name: 'Elihu', offer, sample: (id) => `/play?${id}` }),
  h(CallsCard, { offer: calls }),
)))
// Each choice a field offers, by the name it shows, and the one checked.
let names = (field: string) =>
  [...document.querySelectorAll(`[name=${field}]`)]
    .map((i) => i.closest('label')!.querySelector('b')!.textContent)
let picked = (field: string) =>
  document.querySelector(`[name=${field}]:checked`)?.getAttribute('value')

test('the voice card offers its voices in order, the one picked checked', () => {
  equal(names('voice'), ['Draco', 'Ash'])
  equal(picked('voice'), 'ash')
  equal(
    document.querySelector('[value=draco]')!.closest('label')!.textContent,
    'Draco (like a butler) Calm',
  )
  equal(
    [...document.querySelectorAll('[data-sample]')]
      .map((
        b,
      ) => [b.getAttribute('data-sample'), b.getAttribute('aria-label')]),
    [['/play?draco', 'Play Draco'], ['/play?ash', 'Play Ash']],
  )
  equal(names('voice_speed'), ['Relaxed', 'Brisk'])
  equal(picked('voice_speed'), 'brisk')
})

test('the rest of the voices and other languages fold under More voices', () => {
  let voice = (id: string) => ({ id, name: id, about: '' })
  let { document } = parseHTML(renderToString(h(VoiceCard, {
    name: 'Elihu',
    offer: {
      ...offer,
      more: [voice('sage')],
      others: [{ language: 'es', voices: [voice('lino')] }],
    },
    sample: (id) => id,
  })))
  let [fold] = document.querySelectorAll('details')
  equal(fold.querySelector('summary')!.textContent, 'More voices')
  equal(
    [...fold.querySelectorAll('[name=voice]')].map((i) =>
      i.getAttribute('value')
    ),
    ['sage', 'lino'],
  )
})

test('the calls card names each way, backend and speaker by its id, over what it means', () => {
  equal(names('voice_model'), ['talky', 'quick'])
  equal(names('voice_backend'), ['operator', 'big'])
  equal(names('voice_speaker'), ['flash', 'calm'])
  equal(
    ['voice_model', 'voice_backend', 'voice_speaker'].map(picked),
    ['quick', 'big', 'calm'],
  )
  equal(
    document.querySelector('[value=talky]')!.closest('label')!.textContent,
    'talky At once',
  )
})
