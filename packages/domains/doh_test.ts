import { equal, test, throws } from '@yaks/testing'
import { status } from '@yaks/graph/errors'
import { Unsent } from '@yaks/host/senders'
import { system } from '@yaks/fp'
import type { Observation } from '@yaks/outside'
import { answered, doh } from './doh.ts'
import type { Reply } from './doh.ts'

test('a failed lookup keeps the reply it failed on as its cause', async () => {
  for (let Status of [2, 5]) {
    let reply: Reply = { Status }
    let failed = await throws(() => answered(reply, 'ada.com', 'NS')) as Error
    equal(failed.cause, reply)
  }
})

test('SERVFAIL is a warning, and a status it does not expect is a bug', async () => {
  equal(
    status(await throws(() => answered({ Status: 2 }, 'ada.com', 'NS'))),
    503,
  )
  for (let Status of [1, 4]) {
    equal(
      status(await throws(() => answered({ Status }, 'ada.com', 'NS'))),
      500,
    )
  }
})

test('REFUSED is the DNS server not answering for now', async () => {
  let failed = await throws(() => answered({ Status: 5 }, 'ada.com', 'NS'))
  equal([failed instanceof Unsent, status(failed)], [true, 503])
})

test('records and no such name are answers, not failures', () => {
  equal(answered({ Status: 0, Answer: [] }, 'ada.com', 'NS').Status, 0)
  equal(answered({ Status: 3 }, 'ada.com', 'NS').Status, 3)
})

// Looks `ada.com` up of a server that gives each of `answers` in turn: how
// often it was asked, what was observed, and the reply or what was thrown.
let looked = async (...answers: (() => Response)[]) => {
  let asked = 0, seen: (boolean | string)[] = []
  let got = await doh(
    async () => await answers[asked++](),
    undefined,
    {
      clock: { ...system, pause: () => Promise.resolve() },
      observe: (e: Observation) =>
        void seen.push(e.kind == 'answered' ? e.kind : e.transient),
    },
  )('ada.com', 'NS').then(
    (reply) => answered(reply, 'ada.com', 'NS').Status as unknown,
    (e) => e,
  ).catch((e) => e)
  return { asked, seen, got }
}
let replied = (Status: number) => () => Response.json({ Status })
let failing = (status: number) => () => new Response('', { status })
let dropped = () => {
  throw new TypeError('Network connection lost.')
}

test('a lookup outlasts a hiccup, each failed ask counted', async () => {
  for (let hiccup of [replied(5), failing(503), failing(429), dropped]) {
    equal(await looked(hiccup, replied(0)), {
      asked: 2,
      seen: [true, 'answered'],
      got: 0,
    })
  }
})

test('a server that never answers is Unsent, already counted', async () => {
  for (let down of [replied(5), failing(503), dropped]) {
    let { asked, seen, got } = await looked(down, down, down)
    equal([asked, seen], [3, [true, true, true]])
    equal(got instanceof Unsent, true)
    let { counted, cause } = got as { counted?: boolean; cause?: unknown }
    equal(counted ?? (cause as { counted?: boolean }).counted, true)
  }
})

test("a name's SERVFAIL and an answer that is no use are taken at once", async () => {
  let servfail = await looked(replied(2))
  equal([servfail.asked, servfail.seen, status(servfail.got)], [
    1,
    ['answered'],
    503,
  ])
  for (let wrong of [failing(400), () => new Response('<html>')]) {
    let { asked, seen, got } = await looked(wrong)
    equal([asked, seen, status(got)], [1, [false], 500])
  }
})

test('a lookup one server refuses is asked of the next, and TXT reads the same from both', async () => {
  let hosts: string[] = []
  let ask = (Status: number, data = '') =>
    doh(
      (url) => {
        hosts.push(url.host)
        let first = url.host == 'cloudflare-dns.com'
        return Promise.resolve(Response.json(
          first ? { Status, Answer: [{ name: 'ada.com', type: 16, data }] } : {
            Status: 0,
            Answer: [{ name: 'ada.com.', type: 16, data: 'a "b" c' }],
          },
        ))
      },
      undefined,
      {
        clock: { ...system, pause: () => Promise.resolve() },
      },
    )('ada.com', 'TXT')
  let text = '"a \\"b\\" c"'
  equal((await ask(5)).Answer![0].data, text)
  equal(hosts, ['cloudflare-dns.com', 'dns.google'])
  equal((await ask(0, text)).Answer![0].data, text)
  equal((await ask(0, '"p=ab" "cd"')).Answer![0].data, '"p=ab" "cd"')
  equal(hosts.length, 4)
})
