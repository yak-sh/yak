// Who a space's Operator's object lets in, on the kernel's word or a seat it
// reads itself.
import { QueryPage } from '@yaks/durable-object'
import type { Space } from '@yaks/platform/directory-types'
import { equal, ok, test, throws } from '@yaks/testing'
import {
  type Access,
  admitted,
  answerOf,
  kernelAsk,
  kernelOnly,
  seated,
  tooLarge,
} from './operator-seat.ts'

let space = { eid: 'sp', slug: 'ada', title: 'Ada’s 🌻' } as unknown as Space

let asked = (headers: Record<string, string>) =>
  new Request('https://builder/api/query', { headers })
let bare = { 'x-space-eid': 'sp', 'x-yak-person': 'ada' }

let ask = async (
  headers: Record<string, string>,
  access: Access = { space, role: 'owner' },
  viewing = false,
) => {
  let reads = 0
  let got = await admitted(asked(headers), {
    open: () => Promise.resolve('store'),
    seat: () => (reads++, access),
    viewing: () => viewing,
    panel: false,
  })
  return [got.refused ? got.refused.status : got.role, reads]
}

test('a seat the kernel said is taken, and one it did not is read', async () => {
  let said = (role: 'owner' | 'viewer') =>
    seated(space, { person: 'ada', role })
  equal([
    await ask(said('owner')),
    await ask(said('viewer')),
    await ask(said('viewer'), {}, true),
    await ask(bare),
    await ask(bare, { space, role: null }),
    await ask(bare, { space: null }),
    await ask(bare, { space, role: null, administrative: true }),
    await ask({ 'x-space-eid': 'sp' }),
  ], [
    ['owner', 0],
    [403, 0],
    ['viewer', 0],
    ['owner', 1],
    [403, 1],
    [404, 1],
    ['owner', 1],
    [401, 0],
  ])
})

test('a seat removed stops being answered at the next request', async () => {
  let access: Access = { space, role: 'editor' }
  let asking = () => ask(bare, access)
  equal(await asking(), ['editor', 1])
  access = { space, role: null }
  equal(await asking(), [403, 1])
})

test('the store opens while the seat is still being read', async () => {
  let seat = Promise.withResolvers<Access>()
  let opened = false
  let got = admitted(asked(bare), {
    open: () => Promise.resolve(opened = true),
    seat: () => seat.promise,
    viewing: () => false,
    panel: false,
  })
  ok(opened)
  seat.resolve({ space, role: 'editor' })
  let answer = await got
  equal(!answer.refused && answer.role, 'editor')
})

test('the kernel’s own paths answer nobody without its word', () => {
  let at = (path: string, kernel?: string) =>
    kernelOnly(
      new Request(`https://builder${path}`, {
        headers: kernel ? { 'x-yak-kernel': kernel } : {},
      }),
      ['/copy'],
    )?.status
  equal(
    ['/wake', '/warm', '/restore', '/wipe', '/copy', '/api/query'].map((p) =>
      at(p)
    ),
    [403, 403, 403, 403, 403, undefined],
  )
  equal(at('/wake', '1'), undefined)
})

test('a read too large to hold is refused in words, not failed', async () => {
  let answer = tooLarge(new QueryPage(1, 2))
  equal(answer.status, 400)
  ok((await answer.json()).message.includes('too large to read'))
  throws(() => tooLarge(new TypeError('broken')))
})

test('a writer may ask anything, and an app’s panel only at its own paths, whoever holds it', async () => {
  let asks = async (
    role: 'editor' | 'viewer' | 'owner',
    panel: boolean,
    contentApp?: string,
  ) => {
    let got = await admitted(
      asked(seated(space, { person: 'ada', role, contentApp })),
      {
        open: () => Promise.resolve('store'),
        seat: () => ({ space, role }),
        viewing: () => false,
        panel,
      },
    )
    return got.refused ? got.refused.status : 'in'
  }
  equal([
    await asks('editor', false),
    await asks('viewer', true, 'recipes'),
    await asks('owner', false, 'recipes'),
  ], ['in', 'in', 403])
})

test('the kernel asks in its own word, whole on every try', async () => {
  let ask = kernelAsk(async (make) => {
    await make().text()
    let again = make()
    return Response.json({
      path: new URL(again.url).pathname,
      let: kernelOnly(again) == null,
      space: again.headers.get('x-space-eid'),
      person: again.headers.get('x-yak-person'),
      body: await again.json(),
    })
  }, 'sp')
  equal(
    await answerOf(
      await ask('/operator/ready', { on: 'funds' }, {
        'x-yak-person': 'ada',
        'x-space-eid': 'other',
      }),
    ),
    {
      path: '/operator/ready',
      let: true,
      space: 'sp',
      person: 'ada',
      body: { on: 'funds' },
    },
  )
})

test("a refusal is thrown as the caller's own, and a failure as the object's", async () => {
  let said = (status: number) =>
    answerOf(Response.json({ error: 'Refused', message: 'no' }, { status }))
      .then(() => null, (e) => [e.code ?? e.status, e.message])
  equal([await said(404), await said(503)], [['missing', 'no'], [503, 'no']])
})
