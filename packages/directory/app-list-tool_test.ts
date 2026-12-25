import { equal, test } from '@yaks/testing'
import { monthOf } from '@yaks/billing/meter'
import type { Listing } from '@yaks/platform/directory-client'
import type { Host } from '@yaks/platform/host'
import { list, machine } from './app-list-tool.ts'

let MB = 1024 ** 2
let meter = {
  month: monthOf(new Date()),
  requests: 40_500,
  rows_read: 48358,
  rows_written: 1632,
  bytes: 241 * MB,
  files: 5 * MB,
  at: new Date().toISOString(),
}
let space = {
  eid: 's1',
  slug: 'ada',
  store: 'ada',
  title: 'Ada',
  tier: null,
  plan: null,
  seller: null,
  fee: null,
  budget: null,
  starter: 0,
  told: false,
  trashed: null,
  slugs: [],
  tunnel: null,
  meter,
}
let app = {
  eid: 'a1',
  space: 's1',
  slug: 'recipes',
  store: 'ada/recipes',
  title: 'Recipes',
  trashed: null,
  access: 'private',
  version: 1,
  home: false,
  meter,
}
let listing = {
  fee: 500,
  freeMonthly: null,
  seats: [{ seat: 'm1', own: true, space, role: 'owner' }],
  apps: [app],
  drafts: new Map(),
  bound: [],
  held: [],
  persons: new Map(),
  unsure: new Map(),
} as unknown as Listing

// Every read of the directory a listing makes.
let reads: string[] = []
let ask = (
  args: Record<string, unknown>,
  site: Partial<Host> = {},
  held: unknown = listing,
) =>
  list(
    { admin: () => Promise.resolve(false) },
    {
      person: 'ada',
      site: site as Host,
      directory: {
        listing:
          () => (reads.push('listing'), Promise.resolve(held as Listing)),
        listingIn: () => (
          reads.push('listingIn'), Promise.resolve(held as Listing)
        ),
        own: () => Promise.reject(new Error('has a space')),
        sampleRuns: () => Promise.resolve(new Map()),
      },
      listings: {
        seats: () => Promise.resolve(listing.seats),
        holding: () => Promise.resolve(space as never),
        missing: () => Promise.reject(new Error('missing')),
        broken: () => Promise.resolve(new Map()),
        plans: () => Promise.reject(new Error('no customer to ask about')),
        fee: () => Promise.resolve(500),
      },
    },
    args,
  )
await ask({ app: 'recipes' })

let spaces = async (args: Record<string, unknown>) => {
  let said = await ask(args)
  return (said.value as { spaces: import('./app-list-tool.ts').Listed[] })
    .spaces
}

test('app_list says what the month cost, what is held and where it stands', async () => {
  let [at] = await spaces({})
  equal(at.apps[0].usage, { requests: 40_500, bytes: 241 * MB })
  equal(at.apps[0].held, { bytes: 241 * MB, files: 5 * MB })
  equal(at.standing.limits.apps, { used: 1, limit: 5 })
  equal(at.standing.limits.requests?.used, 40_500)
  equal(at.standing.limits.files?.used, 5 * MB)
  let said = (await ask({})).text ?? ''
  for (
    let part of [
      '40,500 of 50,000 request units',
      'near the limit for request units',
      '5 MB of 1 GB of photos and files',
    ]
  ) equal(said.includes(part), true, part)
})

test('an app asked about says its mailbox and its month', async () => {
  let said = (await ask({ app: 'recipes' })).text ?? ''
  for (
    let part of [
      'email ada.recipes@yaks.app',
      'this month 40,500 request units',
    ]
  ) equal(said.includes(part), true, part)
})

test('a listing that restricts commerce says nothing of selling or billing', async () => {
  let sells = /space_sell|Plus plan|\/billing/
  equal(sells.test((await ask({})).text ?? ''), true)
  equal(
    sells.test((await ask({}, { commerceRestricted: true })).text ?? ''),
    false,
  )
})

test('an installed app says which published version it was taken at', async () => {
  let held = { ...app, installed: { version: 1 } }
  let said = await ask({ app: 'recipes' }, {}, { ...listing, apps: [held] })
  equal(
    said.text?.includes('installed from a published app at its version 1'),
    true,
    said.text,
  )
})

test('a listing names the machine only to the admin, in a space they sit in', () => {
  let space = { tunnel: {} } as Parameters<typeof machine>[0]['space']
  let owner = { space, role: 'owner' as const }
  equal(
    [
      machine(owner, true),
      machine(owner, false),
      machine({ ...owner, administrative: true }, true),
      machine({ ...owner, role: 'editor' as const }, true),
    ],
    [true, false, false, false],
  )
})

test('app_list reads the directory once, whatever it is asked about', async () => {
  for (let args of [{}, { space: 'ada' }, { app: 'recipes' }]) {
    reads.length = 0
    await ask(args)
    equal(reads, ['listing'], JSON.stringify(args))
  }
})
