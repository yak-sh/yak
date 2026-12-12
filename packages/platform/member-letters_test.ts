import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Event } from '@yaks/effects'
import {
  letterEffects,
  type Mailroom,
  sentTo,
  ticketed,
  unsubscribeDoor,
  unsubscribeLink,
} from './member-letters.ts'

let env = { APEX: 'yaks.app' }
let person = (eid: string, address: string, more: object = {}): Bundle => ({
  entity: { eid },
  person: {},
  doc: { title: `${eid[0].toUpperCase()}${eid.slice(1)} Doe` },
  email: { address },
  ...more,
})

// A directory holding a letter and its members, which applies what the
// effects write and keeps each person's code. Its reads answer every person,
// so the effects' own rule says who reads.
let room = (...people: Bundle[]) => {
  let rows = new Map<string, Bundle>()
  let keep = (bs: Bundle[]) =>
    bs.forEach((b) =>
      rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
    )
  keep([{
    entity: { eid: 'l' },
    member_letter: { preview: 'What people built' },
    doc: { title: 'News', body: 'Hi {name},\n\n{invite}\n\nBye' },
  }, ...people])
  let at: Mailroom = {
    env,
    graph: {
      read: () => Promise.resolve([...rows.values()].filter((r) => r.person)),
      get: (eids: string[]) => Promise.resolve(eids.map((e) => rows.get(e)!)),
      apply: (bs: Bundle[]) => Promise.resolve(keep(bs)),
    } as unknown as Mailroom['graph'],
    code: (p) => Promise.resolve(`c-${p}`),
    unsubscribe: (p) => Promise.resolve(`https://yaks.app/unsubscribe?t=${p}`),
  }
  let fx = letterEffects(at)
  let fire = (name: string) =>
    fx[name]!({ entity: { eid: 'l' } } as Event, undefined!, undefined!)
  let letters = () => [...rows.values()].filter((r) => r.deliver)
  return { rows, keep, fire, letters }
}

test('a proof goes to its address alone, as the member there reads it', async () => {
  let r = room(person('ann', 'ann@example.com'), person('bo', 'bo@example.com'))
  r.keep([{
    entity: { eid: 'l' },
    member_letter_proof: { to: 'Ann@example.com', at: '1' },
  }])
  await r.fire('member_letter_prove')
  await r.fire('member_letter_prove')
  let [one, ...more] = r.letters()
  equal(more.length, 0)
  equal(one.deliver, { to: 'ann' })
  let body = (one.doc as { body: string }).body
  equal(
    body.startsWith('Hi Ann,\n\nYour invite link: https://yaks.app/i/c-ann'),
    true,
  )
  let mail = one.mail as Record<string, string>
  equal([mail.from, mail.name, mail.target], [
    'hello@yaks.app',
    'yaks.app',
    'l',
  ])
  equal(mail.unsubscribe, 'https://yaks.app/unsubscribe?t=ann')
  equal(mail.html.includes('yaks.app/i/c-ann'), true)
})

test('a letter goes once to each member, never to the unsubscribed or the fleet', async () => {
  let r = room(
    person('ann', 'ann@example.com'),
    person('bo', 'bo@example.com', {
      unsubscribed: { at: '2026-12-12T00:00:00Z' },
    }),
    person('cy', 'cy@bot.yak.sh'),
    person('di', 'di@example.com', { test: {} }),
    person('ed', 'ed@example.com'),
  )
  await r.fire('member_letter_send')
  await r.fire('member_letter_send')
  equal(
    r.letters().map((l) => [l.entity.eid, (l.deliver as { to: string }).to]),
    [[sentTo('l', 'ann'), 'ann'], [sentTo('l', 'ed'), 'ed']],
  )
})

let secret = 'a secret long enough to seal with'
let door = async (method: string, ticket: string) => {
  let off: string[] = []
  let r = await unsubscribeDoor(
    new Request(
      `https://yaks.app/unsubscribe?t=${encodeURIComponent(ticket)}`,
      { method },
    ),
    {
      person: (t) => ticketed(t, secret),
      off: (p) => Promise.resolve(off.push(p)),
      page: (title, _lead, status, ...parts) =>
        Response.json({ title, form: parts.length > 0 }, { status }),
    },
  )
  return { off, status: r.status, said: await r.json() }
}

test('the unsubscribe link asks first, and its press or one-click unsubscribes', async () => {
  let link = new URL(await unsubscribeLink(env, secret, 'ann'))
  let t = link.searchParams.get('t')!
  equal(link.origin + link.pathname, 'https://yaks.app/unsubscribe')
  equal(await door('GET', t), {
    off: [],
    status: 200,
    said: { title: 'Unsubscribe from yaks.app’s letters?', form: true },
  })
  equal((await door('POST', t)).off, ['ann'])
  equal((await door('POST', 'forged')).status, 400)
})
