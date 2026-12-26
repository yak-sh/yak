// What a page's socket tells its space's object, and what closing it does.
import type { Wire } from '@yaks/durable-object'
import { equal, test } from '@yaks/testing'
import { pages, type PagesHost } from './operator-pages.ts'

let socket = (attached: unknown): Wire & { sent: string[] } => {
  let sent: string[] = []
  return {
    sent,
    readyState: 1,
    send: (data) => void sent.push(data),
    serializeAttachment: (value) => attached = value,
    deserializeAttachment: () => attached,
  }
}

let opened = (sockets: Wire[]) => {
  let kept: unknown[] = [], ran: string[] = []
  let host: PagesHost = {
    sockets: () => sockets,
    space: () => Promise.resolve('sp'),
    stands: () => Promise.resolve(true),
    present: (said) => Promise.resolve(void kept.push(said)),
    working: () => false,
    warm: () => Promise.resolve(),
    run: (name, work) => (ran.push(name), work()),
    hold: () => {},
    report: (e) => {
      throw e
    },
  }
  return { kept, ran, pages: pages(host) }
}

let at = { visible: true, focused: true }
let away = { visible: false, focused: false }
let untaken = () => Promise.resolve(false)

test('a person is where their tabs say, until the last of them closes', async () => {
  let one = socket({ read: { person: 'ada' } })
  let two = socket({ read: { person: 'ada' }, tab: away })
  let { kept, ran, pages: p } = opened([one, two])
  await p.frame(one, JSON.stringify({ tab: at }), untaken)
  equal(ran, ['warm', 'whereabouts'])
  await p.closed(one)
  let states = kept.map((k) => (k as { state: string }).state)
  equal(states.length, 2)
  equal(states[0] != states[1], true)
  equal(kept[0], { person: 'ada', place: 'sp', state: states[0] })
})

test('a browser is lent through a socket until it closes', async () => {
  let ws = socket({ read: { person: 'ada', administrative: true } })
  let { pages: p } = opened([ws])
  equal(p.browsers.lends('ada'), false)
  await p.frame(ws, JSON.stringify({ lends: true }), untaken)
  equal(p.browsers.lends('ada'), true)
  equal(ws.deserializeAttachment(), {
    read: { person: 'ada', administrative: true },
    lends: { person: 'ada', space: 'sp', administrative: true },
  })
})

test('any other frame is left to the sockets, and only a page is heard', async () => {
  let ws = socket({ read: { person: 'ada' } })
  let { kept, pages: p } = opened([ws])
  let took = 0
  await p.frame(ws, '{"q":".doc"}', () => Promise.resolve(!!++took))
  equal([took, kept], [1, []])
  equal([p.admit(ws), p.admit(socket(null))], [true, false])
})
