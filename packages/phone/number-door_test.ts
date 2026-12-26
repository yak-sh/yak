import { equal, test } from '@yaks/testing'
import { Unsent } from '@yaks/host/senders'
import { slowly } from '@yaks/phone/number-door'

test('a callback the provider was too slow to fill in is answered 503 for it to call again', async () => {
  let slow = await slowly(() => Promise.reject(new Unsent('voip.ms is slow')))
  equal([slow.status, slow.headers.get('retry-after')], [503, '60'])
  let ok = await slowly(() => Promise.resolve(new Response('ok')))
  equal(await ok.text(), 'ok')
})
