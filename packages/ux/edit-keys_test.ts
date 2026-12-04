/** A field's keys: Enter keeps, Escape cancels, each taking its key. */
import { equal, test } from '@yaks/testing'
import { type EditKeys, editKeys } from './edit-keys.ts'

// Press `key` in a field bound with `o`: what was called, whether the key was
// taken, and whether the field still holds the focus.
let press = (o: EditKeys, key: string, more = {}) => {
  let said: string[] = [], held = true, taken = false
  let ev = {
    key,
    ...more,
    currentTarget: { blur: () => held = false },
    preventDefault: () => taken = true,
  }
  editKeys({
    multi: o.multi,
    keep: o.keep && (() => said.push('keep')),
    cancel: o.cancel && (() => said.push('cancel')),
  })(ev as unknown as KeyboardEvent)
  return { said, taken, held }
}

let both = { keep: () => {}, cancel: () => {} }

test('Enter keeps and Escape cancels, each taking its key', () => {
  equal(press(both, 'Enter'), { said: ['keep'], taken: true, held: true })
  equal(press(both, 'Escape'), { said: ['cancel'], taken: true, held: true })
  equal(press(both, 'a'), { said: [], taken: false, held: true })
})

test('Enter with nothing to keep types, and Escape alone leaves the field', () => {
  equal(press({}, 'Enter'), { said: [], taken: false, held: true })
  equal(press({}, 'Escape'), { said: [], taken: true, held: false })
})

test('a field of many lines keeps on Ctrl+Enter, types a line on Enter', () => {
  let multi = { ...both, multi: true }
  equal(press(multi, 'Enter').said, [])
  equal(press(multi, 'Enter', { ctrlKey: true }).said, ['keep'])
})
