import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import type { Graph } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import {
  invitedWords,
  type Named,
  noteOf,
  type Row,
  seat,
  seatRuns,
} from './seats.ts'

test('a seat and a note are read as an owner gives them', () => {
  assertEquals(seat('viewer'), 'viewer')
  assertThrows(() => seat('admin'), CallError, 'one of owner, editor, viewer')
  assertEquals(noteOf(' see you\x07 there '), 'see you there')
  assertThrows(() => noteOf('x'.repeat(501)), CallError, 'at most 500')
})

// The space `ada`, its app `menu`, and what each call wrote and sent.
let space = { eid: 'space', slug: 'ada' }
let app = { eid: 'app', slug: 'menu' }
let tools = (o: {
  seats?: Record<string, Row>
  invites?: Row[]
  grants?: { eid: string }[]
} = {}) => {
  let wrote: Bundle[][] = [], sent: unknown[] = [], changed: unknown[] = []
  let { member_add, member_remove } = seatRuns<Named, Named>({
    address: (v) => String(v),
    time: (_stage, run) => run(),
    addressee: (args) =>
      Promise.resolve({
        email: String(args.email),
        them: { eid: `p:${args.email}`, write: [] },
      }),
    open: () =>
      Promise.resolve({
        space,
        app: (slug) =>
          slug == 'menu'
            ? Promise.resolve(app)
            : Promise.reject(new CallError('missing', `no app ${slug}`)),
        personAt: (email) => Promise.resolve(`p:${email}`),
        member: (person) => Promise.resolve(o.seats?.[person] ?? null),
        grants: () => Promise.resolve(o.grants ?? []),
        invites: () => Promise.resolve(o.invites ?? []),
        roles: (_app, names) => Promise.resolve(names as string[]),
        granting: (_app, person, _held, names) =>
          names.map((role) => ({ entity: { eid: role }, grant: { person } })),
        stamp: (b) => (wrote.push(b), Promise.resolve()),
        apply: (b) => (wrote.push(b), Promise.resolve()),
        platform: () => Promise.resolve(),
        change: (
          had,
          role,
        ) => (changed.push([had.eid, role]), Promise.resolve()),
        leftWith: () => Promise.resolve([{ eid: 'o', slug: 'bob' }]),
        left: () => Promise.resolve(),
        room: () => Promise.resolve({ entity: { eid: 'counted' } }),
        send: (letter) => sent.push(letter),
        link: ({ name, phone, roles }) => ({
          eid: 'link',
          named: name ?? phone!,
          url: 'https://x.test/invite/c',
          write: { entity: { eid: 'link' }, invite_link: { roles } },
        }),
        linked: () => {},
        linkAt: (eid) =>
          Promise.resolve(eid == 'link' ? { eid, named: 'Sam' } : null),
      }),
  })
  let run = (t: Runs[string]) => async (args: Record<string, unknown>) => {
    let call = { entity: { eid: 'call' }, call: { args } }
    let [said] = await t(call, null as unknown as Graph)
    return {
      text: String((said.content as { body: string }).body),
      value: (said.output as { value?: unknown } | undefined)?.value,
    }
  }
  return {
    add: run(member_add),
    remove: run(member_remove),
    wrote,
    sent,
    changed,
  }
}

test('somebody new is invited, counted on the inviter, and sent a letter', async () => {
  let t = tools()
  let { text, value } = await t.add({ email: 'cy@x.com', note: 'hi' })
  assertEquals(value, { invited: true })
  assertEquals(t.wrote[0].length, 2)
  assertEquals(t.wrote[0][0].invite, {
    to: 'space',
    person: 'p:cy@x.com',
    role: 'editor',
  })
  assertEquals(t.wrote[0][1].entity.eid, 'counted')
  assertEquals((t.sent[0] as { role: string }).role, 'editor')
  assert(text.startsWith('cy@x.com is invited as an editor of ada'), text)
})

test('asking again revises the invitation that stands rather than adding one', async () => {
  let t = tools({ invites: [{ eid: 'had', role: 'viewer' }] })
  let { text } = await t.add({ email: 'cy@x.com', role: 'viewer' })
  assertEquals(t.wrote[0][0].entity.eid, 'had')
  assert(text.includes('had not accepted yet'), text)
})

test('a member is given another seat, and told which Operators that leaves out', async () => {
  let seats = { 'p:cy@x.com': { eid: 'seat', role: 'owner' } }
  let t = tools({ seats })
  let { text } = await t.add({ email: 'cy@x.com', role: 'viewer' })
  assertEquals(t.changed, [['seat', 'viewer']])
  assertEquals(
    text,
    "cy@x.com is now a viewer of ada (was owner); bob's Operator no longer works there",
  )
  await assertRejects(
    () => t.add({ email: 'cy@x.com', roles: ['cook'] }),
    CallError,
    'Name an app',
  )
})

test('removing withdraws an invitation first, and someone gone is nothing to do', async () => {
  let t = tools({ invites: [{ eid: 'inv', role: 'editor' }] })
  assertEquals(
    (await t.remove({ email: 'cy@x.com', app: 'menu' })).text,
    'the invitation for cy@x.com to ada/menu is withdrawn',
  )
  assertEquals(
    (await tools().remove({ email: 'cy@x.com' })).text,
    'cy@x.com is not a member of ada; nothing to remove',
  )
  assertEquals(
    (await tools().remove({ email: 'cy@x.com', app: 'menu' })).text,
    'cy@x.com is not a guest of ada/menu; nothing to remove',
  )
})

test('a name or a number alone makes one counted link, and mails nobody', async () => {
  for (let who of [{ name: 'Sam' }, { phone: '2695550142' }]) {
    let t = tools()
    let { text, value } = await t.add({ ...who, role: 'viewer' })
    assertEquals(value, {
      invited: true,
      link: 'https://x.test/invite/c',
      invite: 'link',
    })
    assertEquals(t.wrote[0].map((b) => b.entity.eid), ['link', 'counted'])
    assertEquals(t.wrote[0][0].invite_link, { roles: ['viewer'] })
    assertEquals(t.sent, [])
    assert(text.includes('https://x.test/invite/c'), text)
  }
})

test("a guest's grant is taken back from one app, and a member's seat from the space", async () => {
  let guest = tools({ grants: [{ eid: 'held' }] })
  await guest.remove({ email: 'cy@x.com', app: 'menu' })
  assertEquals(guest.wrote, [[{ entity: { eid: 'held' }, tombstone: {} }]])
  assertEquals(guest.changed, [])
  let member = tools({
    seats: { 'p:cy@x.com': { eid: 'seat', role: 'editor' } },
  })
  await member.remove({ email: 'cy@x.com' })
  assertEquals(member.changed, [['seat', null]])
})

test('naming one app for a member grants it and leaves their seat as it was', async () => {
  let t = tools({ seats: { 'p:cy@x.com': { eid: 'seat', role: 'editor' } } })
  await t.add({ email: 'cy@x.com', app: 'menu', role: 'viewer' })
  assertEquals(t.changed, [])
  assertEquals(t.wrote[0].map((b) => b.entity.eid), ['viewer'])
})

test('an unused invite link is withdrawn by its id', async () => {
  let t = tools()
  let gone = await t.remove({ invite: 'link' })
  assert(gone.text.includes('for Sam to ada is withdrawn'), gone.text)
  assertEquals(t.wrote, [[{ entity: { eid: 'link' }, tombstone: {} }]])
  let none = tools()
  await none.remove({ invite: 'other' })
  assertEquals(none.wrote, [])
})

test('a guest of one app is told apart from a member of the space', () => {
  let of = (app: Named | null) =>
    invitedWords({
      email: 'cy@x.com',
      role: 'editor',
      place: { space: { eid: 's', slug: 'ada' }, app },
      standing: false,
    })
  assert(
    of({ eid: 'a', slug: 'menu' }).includes('ada/menu and nothing else in ada'),
  )
  assert(!of(null).includes('nothing else'))
})
