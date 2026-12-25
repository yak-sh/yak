import { equal, match, test, throws } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { runs } from './space-trash-tools.ts'

// A space with one member at `email`, as the trash tools reach it.
let reaching = (space: object, email = 'ada@example.com') => {
  let did: string[] = []
  let row = { eid: 's1', slug: 'ada', ...space }
  let reach = {
    host: {},
    person: 'p1',
    bin: () => Promise.resolve({ space: row, who: { role: 'owner' } }),
    payments: () => Promise.resolve({ plans: { standing: () => 'active' } }),
    dir: {
      domainOrders: () => Promise.resolve([]),
      members: () => Promise.resolve(['p1']),
      nameAt: () => Promise.resolve('Ada'),
      emailAt: () => Promise.resolve(email),
      apps: () => Promise.resolve([]),
      hosts: () => Promise.resolve([]),
      zones: () => Promise.resolve([]),
      lines: () => Promise.resolve([]),
      space: () => Promise.resolve(row),
    },
    trash: () => Promise.resolve(void did.push('trash')),
    restore: () => Promise.resolve(void did.push('restore')),
    eraseTicket: () => Promise.resolve('ticket'),
    mail: () => Promise.resolve(void did.push('mail')),
    reported: () => {},
  } as unknown as Parameters<typeof runs>[0]
  let tools = runs(reach)
  let call = async (name: string, args: object = {}) => {
    let [said] = await tools[name](
      { entity: { eid: 'call' }, call: { args: { space: row.slug, ...args } } },
      undefined as unknown as Graph,
    ) as unknown as { content: { body: string } }[]
    return said.content.body
  }
  return { call, did }
}

test("a person's space is deleted only by the letter's link", async () => {
  let held = reaching({})
  match(
    await held.call('space_delete'),
    /^nothing is deleted\. ada is still there/,
  )
  await throws(() => held.call('space_restore'), 'is not in the trash')
  equal(held.did, ['mail'])
})

test('a space only test accounts sit in goes straight to the trash', async () => {
  let bot = reaching({}, 'x@bot.yak.sh')
  match(
    await bot.call('space_delete'),
    /ada\..* is in the trash\. Nothing was erased/,
  )
  equal(bot.did, ['trash'])
})

test('a reviewer space waits on its letter', async () => {
  let reviewed = reaching({ slug: 'grok-review' }, 'x@bot.yak.sh')
  for (let forever of [false, true]) {
    match(
      await reviewed.call('space_delete', { forever }),
      // Nothing live is mailed a link that erases it.
      /^nothing is deleted.*What it would stop/s,
    )
  }
  equal(reviewed.did, ['mail', 'mail'])
})

test('a space in the trash is not deleted twice, and comes back', async () => {
  let binned = reaching({ trashed: { at: '2000-01-01T00:00:00.000Z' } })
  match(await binned.call('space_delete'), /ada is already in the trash/)
  match(await binned.call('space_restore'), /^ada is back: https/)
  equal(binned.did, ['restore'])
})

test('a subscribed space is not deleted', async () => {
  let paid = reaching({ plan: { subscription: 'sub', status: 'active' } })
  await throws(() => paid.call('space_delete'), 'Cancel the subscription first')
  equal(paid.did, [])
})
