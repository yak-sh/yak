import { equal, test } from '@yaks/testing'
import { ticketed, unsubscribeLink } from './letter-links.ts'

let secret = 'a secret long enough to seal with'

test('an unsubscribe link names its one person, under its own secret', async () => {
  let link = new URL(
    await unsubscribeLink({ APEX: 'yaks.app' }, secret, 'ann'),
  )
  let t = link.searchParams.get('t')!
  equal(link.origin + link.pathname, 'https://yaks.app/unsubscribe')
  equal(await ticketed(t, secret), 'ann')
  equal(await ticketed(t, 'another secret, as long as it'), null)
  equal(await ticketed('forged', secret), null)
})
