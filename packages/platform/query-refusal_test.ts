import { equal, test } from '@yaks/testing'
import { queryRefusal } from './query-refusal.ts'

test('asking an app store for .connection points to connection_list and store_connection_list', async () => {
  let advice = await queryRefusal(
    new Error('unknown prop: .connection'),
    '.connection',
    'acme/recipes',
  )
  equal(
    advice?.message.includes('store_connection_list with space: "acme"'),
    true,
  )
  // The connector's connection_list is addressed by space; it takes no owner.
  equal(advice?.message.includes(' connection_list with space: "acme"'), true)
  equal(advice?.message.includes('owner:'), false)
})

test('asking the directory for .chat_account names the stores that hold it', async () => {
  let advice = await queryRefusal(
    new Error('unknown prop: .chat_account'),
    '.chat_account',
    'yak/platform',
  )
  equal(advice?.message.includes('app: "<space slug>/<app slug>"'), true)
  equal(advice?.message.includes('self: true'), true)
})
