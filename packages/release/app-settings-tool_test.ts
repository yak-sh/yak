import { equal, match, test, throws } from '@yaks/testing'
import { settings } from './app-settings-tool.ts'

// One app of a space, and the directory writes a change to it makes.
let reaching = (app: object = {}, role = 'owner') => {
  let wrote: unknown[] = []
  let row = {
    eid: 'a1',
    slug: 'site',
    slugs: ['old'],
    first: [],
    access: 'public',
    ...app,
  }
  let now = row
  let reach = {
    app: () =>
      Promise.resolve({
        space: { eid: 's1', slug: 'ada' },
        app: row,
        who: { person: 'p1', role },
      }),
  } as unknown as Parameters<typeof settings>[0]
  let work = {
    site: {},
    showcase: { skipping: () => Promise.resolve(null) },
    directory: {
      home: () => Promise.resolve(null),
      app: () => Promise.resolve(now),
      apply: (
        { entities }: { entities: { home?: { first?: string } | null }[] },
      ) => {
        wrote.push(...entities)
        let home = entities.find((e) => 'home' in e)?.home
        if (home) {
          now = {
            ...row,
            home: true,
            first: JSON.parse(home.first ?? '[]'),
          } as typeof row
        }
        return Promise.resolve()
      },
    },
  } as unknown as Parameters<typeof settings>[1]
  let set = async (args: Record<string, unknown>) =>
    (await settings(reach, work, args)).text
  return { set, wrote }
}

test('an owner makes an app the front page, with paths it answers first', async () => {
  let { set } = reaching()
  match(
    await set({ home: true, first: ['/recipes/*'] }),
    /it is the front page now.*it answers \/recipes\/\* before the apps that own them/,
  )
})

test('only an owner moves the front page or forgets an address', async () => {
  let { set, wrote } = reaching({}, 'editor')
  await throws(() => set({ home: true }), 'not an owner of ada')
  await throws(() => set({ forget: 'old' }), 'not an owner of ada')
  equal(wrote, [])
})

test('paths are refused whole, and only on the front page', async () => {
  let other = reaching()
  await throws(
    () => other.set({ first: ['/recipes/*'] }),
    'ada/site is not the front page',
  )
  let home = reaching({ home: true })
  await throws(() => home.set({ first: ['/ok/*', '/mcp'] }), 'reserved')
  equal([other.wrote, home.wrote], [[], []])
})

test('a forgotten address stops redirecting', async () => {
  let { set, wrote } = reaching()
  match(await set({ forget: 'old' }), /ada\..*\/old\/ stops redirecting/)
  equal(wrote.length, 1)
})

test('only an owner decides who gets in, who spends and what is shown', async () => {
  for (
    let [app, args] of [
      [{}, { access: 'friends' }],
      [{ access: 'friends' }, { access: 'public' }],
      [{}, { join: 'viewer' }],
      [{}, { chat: 'anyone' }],
      [{ installed: {} }, { sandboxed: false }],
      [{}, { gallery: true }],
      [{}, { screenshot: 'a'.repeat(64) }],
    ]
  ) {
    let { set, wrote } = reaching(app, 'editor')
    await throws(() => set(args), 'not an owner of ada')
    equal(wrote, [])
  }
})
