// The rule an app is off the offer by (offer.ts `offerBlock`), and the words
// `offerRefusal` gives for each state, from a directory the test holds. The
// words are checked by the calls they name and whose call each one is, which
// is what a caller acts on (T-8592).
import { equal, ok, test } from '@yaks/testing'
import type { App, Space } from '@yaks/platform/directory-types'
import { offerBlock, type OfferDirectory, offerRefusal } from './offer.ts'

let inTrash = { at: '2026-11-01', by: 'yoder' }
let space = { eid: 's1', slug: 'yoder', trashed: null } as unknown as Space
let trashed = { ...space, trashed: inTrash } as unknown as Space
let app = {
  eid: 'a1',
  slug: 'privacyguard',
  space: 's1',
  published: { at: '2026-10-01' },
  trashed: null,
  access: 'public',
  version: 2,
} as unknown as App
let made = (over: object) => ({ ...app, ...over }) as unknown as App

// The directory a refusal reads: these spaces, and these apps.
let holding = (spaces: Space[], apps: App[]): OfferDirectory => ({
  space: (slug) => spaces.find((s) => s.slug == slug) ?? null,
  apps: () => Promise.resolve(apps),
})

let says = (name: string, spaces: Space[], apps: App[]) =>
  offerRefusal(holding(spaces, apps), name)

// The calls a refusal names, in order, with the arguments its words show.
let named = (text: string) =>
  [...text.matchAll(/([a-z_]+) (\{[^}]*\})/g)].map(([, tool, json]) => ({
    tool,
    args: JSON.parse(json) as Record<string, string>,
  }))
let tools = (text: string) => named(text).map(({ tool }) => tool)

// Whose call a refusal names for `tool`: the line just above the call says so.
let whose = (text: string, tool: string) => {
  let lines = text.split('\n')
  let at = lines.findIndex((line) => line.startsWith(`${tool} {`))
  let above = at > 0 ? lines[at - 1] : ''
  return above.startsWith('The owner of ')
    ? 'owner'
    : above.startsWith('An owner or editor of ')
    ? 'owner or editor'
    : above.startsWith('A member of ')
    ? 'member'
    : above.startsWith('Anyone ')
    ? 'anyone'
    : null
}

test('an app is off the offer for the first reason that holds', () => {
  equal(offerBlock(space, app), null)
  equal(offerBlock(undefined, app), 'no-space')
  equal(offerBlock(space, undefined), 'no-app')
  equal(offerBlock(trashed, app), 'space-trashed')
  equal(offerBlock(space, made({ trashed: inTrash })), 'app-trashed')
  equal(offerBlock(space, made({ published: null })), 'unpublished')
  equal(offerBlock(space, made({ access: 'friends' })), 'friends')
  equal(
    offerBlock(space, made({ trashed: inTrash, access: 'friends' })),
    'app-trashed',
  )
  equal(
    offerBlock(trashed, made({ trashed: inTrash, access: 'friends' })),
    'space-trashed',
  )
})

test('an app never deployed is cleared by a deploy, then a publish', async () => {
  let text = await says('yoder/privacyguard', [space], [
    made({ published: null, version: null }),
  ])
  equal(tools(text), ['app_deploy', 'app_publish'])
  equal(whose(text, 'app_deploy'), 'owner or editor')
  equal(whose(text, 'app_publish'), 'owner')
  equal(named(text)[1].args, { space: 'yoder', app: 'privacyguard' })
})

test('an app deployed but not published is cleared by its owner publishing it', async () => {
  let text = await says('yoder/privacyguard', [space], [
    made({ published: null }),
  ])
  equal(tools(text), ['app_publish'])
  equal(whose(text, 'app_publish'), 'owner')
})

test('a trashed app or space is cleared by restoring it', async () => {
  let inBin = await says('yoder/privacyguard', [space], [
    made({ trashed: inTrash }),
  ])
  equal(tools(inBin), ['app_restore'])
  equal(whose(inBin, 'app_restore'), 'owner or editor')
  let spaceBin = await says('yoder/privacyguard', [trashed], [app])
  equal(tools(spaceBin), ['space_restore'])
  equal(whose(spaceBin, 'space_restore'), 'owner')
})

test('friends access is cleared by its owner setting the access to public', async () => {
  let text = await says('yoder/privacyguard', [space], [
    made({ access: 'friends' }),
  ])
  equal(tools(text), ['app_set'])
  equal(whose(text, 'app_set'), 'owner')
})

test('a name no app or space answers to names the call that lists them', async () => {
  let noApp = await says('yoder/nothing', [space], [app])
  equal(tools(noApp), ['app_list'])
  equal(whose(noApp, 'app_list'), 'member')
  let noSpace = await says('nowhere/privacyguard', [space], [app])
  equal(tools(noSpace), ['app_published'])
  equal(whose(noSpace, 'app_published'), 'anyone')
  equal(tools(await says('draft', [space], [app])), ['app_published'])
  equal(
    tools(await says('yoder/privacyguard/extra', [space], [app])),
    ['app_published'],
  )
})

test('the live app at an address is the one named, and an app on offer names no call', async () => {
  let twin = await says('yoder/privacyguard', [space], [
    made({ trashed: inTrash }),
    made({ published: null }),
  ])
  equal(tools(twin), ['app_publish'])
  let on = await says('yoder/privacyguard', [space], [app])
  ok(on.includes('is on offer now'))
  equal(tools(on), [])
})
