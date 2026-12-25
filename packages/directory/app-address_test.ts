// Which app a command's selector names, among those its asker reaches.
import { equal, test } from '@yaks/testing'
import type { Directory } from '@yaks/platform/directory-client'
import { resolveApp } from './app-address.ts'

let app = (space: string, slug: string) => ({
  space: { eid: space, slug: space },
  app: { slug },
})

// Each person's apps, as the directory answers their reach.
let reach: Record<string, ReturnType<typeof app>[]> = {
  owner: [app('ada', 'empty'), app('ada-two', 'empty'), app('ada', 'box')],
  member: [app('ada', 'empty')],
  stranger: [],
}
let dir = {
  reachable: (person: string) => Promise.resolve(reach[person]),
} as unknown as Directory

let ask = async (said: string, person?: string, space?: string) => {
  let who = person ? { person, space, spaceEid: space } : null
  let out = await resolveApp({}, dir, who, said)
  return 'status' in out ? [out.status, out.code] : [out.app, out.url]
}

let EMPTY = ['ada/empty', 'https://ada.yaks.app/empty/api']

test('an owner or a member resolves an app by either spelling', async () => {
  equal(await ask('box', 'owner'), [
    'ada/box',
    'https://ada.yaks.app/box/api',
  ])
  equal(await ask('empty', 'member'), EMPTY)
  equal(await ask('ada/empty', 'owner'), EMPTY)
})

test('nobody signed in is told no app', async () =>
  equal(await ask('ada/empty'), [401, 'sign_in']))

test('a stranger finds no app in another space', async () =>
  equal(await ask('ada/empty', 'stranger'), [404, 'not_found']))

test('a slug two spaces spell asks for the space', async () =>
  equal(await ask('empty', 'owner'), [400, 'arguments']))

test('a grant narrowed to a space resolves nothing past it', async () => {
  equal(await ask('empty', 'owner', 'ada'), EMPTY)
  equal(await ask('ada-two/empty', 'owner', 'ada'), [404, 'not_found'])
})

test('a selector that is no slug is refused', async () =>
  equal(await ask('https://elsewhere/empty', 'owner'), [400, 'arguments']))
