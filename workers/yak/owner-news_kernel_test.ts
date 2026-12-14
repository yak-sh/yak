// yaks.app's owners hear of people: a sign-up, an invitation sent and one
// accepted, a friend asked and one accepted, a plan paid for, renewed and
// ended (owner-news.ts), each in the `yak` space's Updates; and of a bot
// account, nothing.
import { test } from '@yaks/testing'
import { assert, assertStringIncludes } from '@std/assert'
import {
  accepted,
  apexPost,
  connector,
  kernel,
  seed,
  signIn,
  tagged,
  unique,
  WEBHOOK_SECRET,
} from './probe.ts'
import { delivered, fakeSub } from '@yaks/stripe/testing'
import { talkPath } from '@yaks/platform/routes'

let k = await kernel()
let platform = (await k.dir.platform())!
let heard = async () => {
  await k.deliveries()
  let r = await k.at(k.host, talkPath('updates', platform.slug), {
    headers: { cookie: k.owner.cookie },
  })
  return await r.text()
}
let tool = (p: { cookie: string }, name: string, args = {}) =>
  connector(k, p.cookie).tool(name, args)

test("a person's sign-up, invitation and friend request reach the owner", async () => {
  let ann = await signIn(k)
  assertStringIncludes(await heard(), `${ann.email} joined yaks.app`)

  let her = await signIn(k), bo = her.email
  await tool(ann, 'member_add', { email: bo })
  assertStringIncludes(await heard(), `invited ${bo} to `)
  await accepted(k, bo, her.cookie)
  assertStringIncludes(await heard(), `${bo} accepted ${ann.email}`)

  await tool(ann, 'friend_add', { person: her.person })
  assertStringIncludes(await heard(), `${bo} to be friends`)
  await tool(her, 'friend_add', { person: ann.person })
  let page = await heard()
  assertStringIncludes(
    page,
    `${bo} accepted ${ann.email}'s invitation to be friends`,
  )
})

test("a bot account's sign-up and invitation reach nobody", async () => {
  let before = await heard()
  let bot = await signIn(
    k,
    `probe-${crypto.randomUUID().slice(0, 8)}@bot.yak.sh`,
  )
  let friend = `${crypto.randomUUID().slice(0, 8)}@example.com`
  await tool(bot, 'member_add', { email: friend })
  let after = await heard()
  assert(!after.includes(bot.email), 'the bot signing up is told')
  assert(!after.includes(friend), "the bot's invitation is told")
  assertStringIncludes(after, 'joined yaks.app')
  assert(after.length >= before.length)
})

test('a plan paid for, renewed and ended reaches the owner, with its price', async () => {
  let slug = unique('payer')
  let { eids } = await seed(k, [{ slug, apps: [] }])
  let post = (type: string, sub: unknown, at: number) =>
    delivered(apexPost(k), '/stripe/webhook', WEBHOOK_SECRET, type, sub, '', at)
  let sub = fakeSub(tagged(eids[slug]))
  let now = Math.floor(Date.now() / 1000)
  await post('customer.subscription.updated', sub, now)
  assertStringIncludes(
    await heard(),
    `started the Plus plan for ${slug}: $12 a month`,
  )
  let next = { ...sub, current_period_end: sub.current_period_end + 86400 * 30 }
  await post('customer.subscription.updated', next, now + 1)
  assertStringIncludes(await heard(), `renewed the Plus plan for ${slug}`)
  await post('customer.subscription.deleted', {
    ...next,
    status: 'canceled',
    ended_at: now + 2,
  }, now + 2)
  assertStringIncludes(
    await heard(),
    `The Plus plan for ${slug} ended; it is on the free plan.`,
  )
})
