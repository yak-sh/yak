import { DAY } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, ok, test } from '@yaks/testing'
import {
  activeSubscribers,
  captureSignup,
  claimGuideEmail,
  expireTriage,
  pendingGuideEmails,
  unsubscribe,
  vocab,
} from './list.ts'

let fresh = () => graph({ vocab, storage: ram(vocab) })
let now = Date.UTC(2026, 11, 12)
let email = 'reader@example.com'
let signup = {
  email,
  source: 'waitlist-form',
  utm: 'launch',
  ip_hash: 'hash',
  user_agent: 'reader',
}
let list = async (at = now) => {
  let g = fresh()
  await captureSignup(g, signup, at)
  let [to] = await activeSubscribers(g)
  return { g, to }
}

let race = fresh()
test('concurrent signups add one reader and a repeat keeps the same link', async () => {
  let add = () => captureSignup(race, signup, now)
  let result = await Promise.all([add(), add()])
  equal(result.filter((r) => r.created).length, 1)
  let readers = await activeSubscribers(race)
  equal(readers.length, 1)
  ok(/^[0-9a-f]{32}$/.test(readers[0].unsubscribe_token))
  equal(await add(), { created: false })
  equal(await activeSubscribers(race), readers)
})

let rejoin = await list()
test('rejoining invalidates old links and any pending delivery with that link', async () => {
  let { g, to } = rejoin
  let old = to.unsubscribe_token
  await unsubscribe(g, old, now)
  equal(await claimGuideEmail(g, email, now, old), false)
  equal(await captureSignup(g, signup, now), { created: true })
  equal(await claimGuideEmail(g, email, now, old), false)
  await unsubscribe(g, old, now)
  let [fresh] = await activeSubscribers(g)
  ok(fresh.unsubscribe_token !== old)
  equal(await pendingGuideEmails(g, 1, now), [fresh])
})

let due = await list(now - 7 * DAY)
test('the guide expires after a week but the launch email stays due', async () => {
  let { g, to } = due
  equal(await pendingGuideEmails(g, 1, now - 1), [to])
  equal(await pendingGuideEmails(g, 1, now), [])
  equal(await activeSubscribers(g), [to])
})

let held = await list(now - 30 * DAY)
test('after thirty days only abuse data expires', async () => {
  let { g, to } = held
  equal(await expireTriage(g, now), 0)
  equal(await expireTriage(g, now + 1), 1)
  equal(await g.read('.triage'), [])
  equal(await activeSubscribers(g), [to])
  equal((await g.read('.signup.utm=launch')).length, 1)
})
