import { equal, test } from '@yaks/testing'
import { relative } from '@yaks/store/request'
import { receiptPage } from './receipt.ts'
import type { Environment } from './worker.ts'

let order = '00000000-0000-4000-8000-000000000001'
let asked = (method = 'GET') =>
  receiptPage(
    relative(
      new Request(`https://printbound.net/receipt?order=${order}`, {
        method,
        headers: { 'x-yak-mount': '/' },
      }),
    ),
    {} as Environment,
  )

test('a buyer back from checkout with no session here signs in and returns to the receipt', async () => {
  let res = await asked()
  equal(res.status, 303)
  equal(
    res.headers.get('location'),
    'https://printbound.net/_yaks/signin?return=' +
      encodeURIComponent(`https://printbound.net/receipt?order=${order}`),
  )
  equal((await asked('POST')).status, 403)
})
