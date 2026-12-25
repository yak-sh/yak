import { equal, test } from '@yaks/testing'
import { staffed } from './staffed.ts'

test('a directory leaves work only to the workers its host binds', () => {
  let config = { plugins: [] }
  equal(staffed(config, []), config)
  equal(staffed(config, ['nobody']), config)
})
