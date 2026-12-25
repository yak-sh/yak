import { test, throws } from '@yaks/testing'
import { accounted } from './connector-roster.ts'

test('a credential narrowed to one space runs no tool on the whole account', async () => {
  let narrowed = { person: 'p', who: { space: 'two' } }
  let tool = { name: 'space_new', account: true }
  accounted({ name: 'app_list' }, narrowed)
  accounted(tool, { person: 'p' })
  await throws(
    () => accounted(tool, narrowed),
    'reaches two and no other space, and space_new acts on the whole account',
  )
})
