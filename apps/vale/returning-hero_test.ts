import { type Bundle, connect } from './net.ts'
import { loadVocab } from '@yaks/vocab'
import vocab from './vocab.json' with { type: 'json' }
import { seedThemes } from './themes_fixture.ts'

seedThemes()

const assert = (ok: unknown, message: string) => {
  if (!ok) throw Error(message)
}
const ids = (rows: Bundle[]) => rows.map((b) => b.entity.eid).sort().join(',')
const item = (eid: string, owner = 'hero'): Bundle => ({
  entity: { eid },
  item: { owner, kind: 'log', n: 1 },
  gathered: { node: 'tree', kind: 'log', at: 1 },
})
const tick = () => new Promise<void>((done) => setTimeout(done, 0))

function storePage(likely?: string) {
  const sent: { id: string; subscribe?: string }[] = []
  class Socket extends EventTarget {
    readyState = 0
    send(raw: string) {
      sent.push(JSON.parse(raw))
    }
    close() {
      this.readyState = 3
    }
    open() {
      this.readyState = 1
      this.dispatchEvent(new Event('open'))
    }
    answer(id: string, bundles: Bundle[]) {
      this.dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify({ id, bundles }) }),
      )
    }
  }
  const socket = new Socket()
  const page = connect(
    new URL('https://example.test/vale/api/'),
    loadVocab([vocab, {
      $defs: {
        created: { component: true, properties: { at: { type: 'number' } } },
      },
    }]),
    {
      connect: () => socket as unknown as WebSocket,
      fetch: () => Promise.resolve(Response.json([])),
      timer: () => {},
    },
  )
  const asks = (part: string) => sent.filter((a) => a.subscribe?.includes(part))
  const receive = (part: string, bundles: Bundle[] = []) => {
    const ask = asks(part).at(-1)
    if (!ask) {
      throw Error(
        `Missing watch: ${part}; sent ${JSON.stringify(sent).slice(0, 300)}`,
      )
    }
    socket.answer(ask.id, bundles)
  }
  return { page, net: page.world(likely), socket, asks, receive, sent }
}

Deno.test('a returning hero waits for one earned-row answer and keeps unrelated arrays stable', async () => {
  const { page, net, socket, asks, receive } = storePage()
  try {
    net.choose('hero')
    socket.open()
    let settled = false
    const done = net.settle().then(() => settled = true)
    receive('.entity.eid="hero"')
    receive('.directive.player="hero"')
    receive('.teleport_request.player="hero"')
    receive('.look.player')
    await tick()
    assert(!settled, 'settled before the earned-row answer')
    const fall: Bundle = {
      entity: { eid: 'fall' },
      slain: { by: 'hero', creature: 'slime', beast: 'slime', at: 1, xp: 1 },
    }
    const step: Bundle = {
      entity: { eid: 'step' },
      journal: { player: 'hero', quest: 'jelly', step: 'taken', at: 1 },
    }
    const held = [fall, step, item('log')]
    receive('.slain.by="hero"', held)
    await tick()
    assert(settled && net.settled(), 'did not settle on the earned-row answer')
    await done
    assert(
      asks('.item.owner="hero"').length === 1 &&
        asks('.slain.by="hero"')[0] === asks('.item.owner="hero"')[0],
      'earned rows used different watches',
    )
    assert(
      ids(net.mine('slain')) === 'fall' &&
        ids(net.mine('journal')) === 'step' &&
        ids(net.mine('item')) === 'log' && !net.mine('equip').length,
      'incorrect kinds',
    )
    const falls = net.mine('slain')
    net.keep(item('second'))
    assert(
      ids(net.mine('item')) === 'log,second' && net.mine('slain') === falls,
      'a new find changed the unrelated list',
    )
  } finally {
    page.close()
  }
})

Deno.test('the likely hero reuses their prefetched watch; a different hero never gets their rows', () => {
  const { page, net, socket, asks, receive } = storePage()
  try {
    net.prepare('hero')
    socket.open()
    receive('.item.owner="hero"', [item('log')])
    net.mine('item')
    assert(net.hero === null && !net.settled(), 'preparing selected the hero')
    net.choose('hero')
    assert(
      ids(net.mine('item')) === 'log' &&
        asks('.item.owner="hero"').length === 1,
      'did not reuse the prefetch',
    )
    net.choose('other')
    assert(!net.mine('item').length, 'the previous hero’s bag was visible')
    receive('.item.owner="other"', [item('other-log', 'other'), item('log')])
    assert(
      ids(net.mine('item')) === 'other-log',
      'a mixed answer exposed the previous hero’s rows',
    )
  } finally {
    page.close()
  }
})

Deno.test('the likely hero’s watches precede the first tile and do not select that hero', () => {
  const { page, net, socket, asks, receive, sent } = storePage('hero')
  try {
    socket.open()
    const tile = asks('.place.chunk=')[0]
    assert(tile, 'no map tile watch was sent')
    for (
      const part of [
        '.entity.eid="hero"',
        '.item.owner="hero"',
        '.directive.player="hero"',
        '.teleport_request.player="hero"',
      ]
    ) {
      const watch = asks(part)[0]
      assert(
        watch && sent.indexOf(watch) < sent.indexOf(tile),
        `${part} did not precede the first tile`,
      )
    }
    receive('.item.owner="hero"', [item('guessed-log')])
    assert(net.hero === null && !net.settled(), 'the guess selected the hero')
    net.choose('other')
    assert(
      net.hero === 'other' && !net.mine('item').length,
      'the selected hero inherited the guessed bag',
    )
    receive('.item.owner="other"', [
      item('other-log', 'other'),
      item('guessed-log'),
    ])
    assert(
      ids(net.mine('item')) === 'other-log',
      'the selected hero saw the guessed bag',
    )
  } finally {
    page.close()
  }
})
