import { equal, test } from '@yaks/testing'
import { invitableTo } from './people-rows.ts'

let people = ['bo', 'cy', 'di', 'fay'].map((name) => ({
  person: `person-${name}`,
  name,
}))
// Bo has a seat in the space, Cy is invited to it, Di holds the diary app.
let held = [
  { person: 'person-bo', on: 'space-gift' },
  { person: 'person-cy', on: 'space-gift' },
  { person: 'person-di', on: 'app-diary' },
]
let names = (app?: string) =>
  invitableTo(people, held, 'space-gift', app).map((p) => p.name)

test('invite suggestions leave out whoever already holds or is offered a place in the scope', () => {
  equal(names(), ['di', 'fay'])
  equal(names('app-diary'), ['fay'])
  equal(names('app-notes'), ['di', 'fay'])
})
