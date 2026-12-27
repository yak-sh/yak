// The digest is written when its wake fires, once a day, from the bug rows.
import { equal, ok, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import { graph } from '@yaks/graph'
import { effectDoc, effects as registry } from '@yaks/effects'
import { type Sender, stash } from '@yaks/mail'
import { effects as mail } from '@yaks/mail/effects'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { fixture, vocab } from './fixture_test.ts'
import { digest, send, series, wake } from './digest.ts'
import { comp, str } from './model.ts'
import { plot, query } from './chart.ts'
import { read } from '@yaks/chart'
import { effects } from './effects.ts'

let now = Date.parse('2026-11-20T12:00:00Z')
let bug = (eid: string, rest: object) => ({
  entity: { eid },
  doc: { title: `Error: ${eid} | broke` },
  bug: { fault: eid, hits: 1 },
  ...rest,
})
let rows = [
  bug('new', {
    bug: {
      first: '2026-11-20T09:00:00Z',
      hits: 4,
      account: 'person',
      people: 2,
    },
  }),
  bug('fixed', {
    bug: { first: '2026-11-19T11:00:00Z' },
    resolved: { at: '2026-11-19T13:00:00Z', cause: 'a leak' },
  }),
  bug('taken', {
    bug: { first: '2026-11-10T12:00:00Z', hits: 9 },
    taken: { task: 'T-12' },
  }),
  bug('old', { bug: { first: '2026-09-01T00:00:00Z' }, archived: {} }),
]
let places = {
  bug: (eid: string) => `https://bugs.example/${eid}`,
  chart: 'https://c.example/chart.png',
}

test('the digest names new, fixed and open bugs, whom they reached and who is on them', () => {
  let { title, body } = digest(rows, now, places)
  equal(title, 'Bugs, Nov 20: 1 new, 1 fixed, 2 open, 1 reached a person')
  ok(
    body.includes(
      '| [Error: new \\| broke](https://bugs.example/new) | 4 | **2 people** |  |',
    ),
  )
  ok(
    body.includes(
      '| [Error: fixed \\| broke](https://bugs.example/fixed) | 2h |  |',
    ),
  )
  ok(
    body.includes(
      '| [Error: taken \\| broke](https://bugs.example/taken) | 10d | 9 |  | T-12 |',
    ),
  )
  ok(body.includes('| nobody |'))
  ok(!body.includes('Error: old'))
  ok(
    body.startsWith(
      '![Bugs opened and fixed each day, warnings, and time to fix](https://c.example/chart.png?t=Bugs&d=2026-11-07&',
    ),
  )
})

test('the chart counts openings, fixes and warnings on their days, and its address carries them', () => {
  let warned = ['2026-11-20T10:00:00Z', '2026-11-20T11:00:00Z', '2026-10-01']
  let drawn = series(
    rows,
    now,
    warned.map((at) => ({ at: Date.parse(at), hits: 3 })),
  )
  equal(drawn.length, 14)
  equal(drawn.at(-1), { day: '2026-11-20', opened: 1, fixed: 0, warned: 6 })
  equal(drawn.at(-2), {
    day: '2026-11-19',
    opened: 1,
    fixed: 1,
    warned: 0,
    fix: 7_200_000,
  })
  equal(drawn[3], { day: '2026-11-10', opened: 1, fixed: 0, warned: 0 })
  equal(read(new URLSearchParams(query(drawn))), plot(drawn))
})

test('a fix that took weeks, and thousands of warnings, still draw', () => {
  let drawn = [{
    day: '2026-11-20',
    opened: 1,
    fixed: 1,
    warned: 12_000,
    fix: 30 * 86_400_000,
  }]
  equal(read(new URLSearchParams(query(drawn))), plot(drawn))
})

test('a firing writes one digest for its day and replaces only older scheduled sends', async () => {
  let jeff = crypto.randomUUID()
  let config = {
    to: jeff,
    from: 'task@bot.yak.sh',
    store: 's',
    chart: places.chart,
  }
  let time = now, words = loadVocab([...vocab.docs, effectDoc])
  let clock = { ...system, now: () => time }
  let fx = registry(words, {
    clock,
    defer: true,
    singleOwner: true,
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g = graph({
    vocab: words,
    storage: ram(words),
    plugins: [fx],
    clock,
  })
  let senders: Record<string, Sender> = {}
  fx.handle({
    ...effects({ graph: g }, config),
    ...mail({ senders }, { sender: { via: 'post' } }),
  })
  await g.apply([
    { entity: { eid: jeff }, email: { address: 'jeff@example.test' } },
    wake(now),
  ], { trusted: true })
  let fire = async (at: string) => {
    await g.apply([{ entity: wake(now).entity, fired: { at } }], {
      trusted: true,
    })
    await fx.work(g)
  }
  await fire('2026-11-20T12:00:00.000Z')
  await fire('2026-11-20T12:05:00.000Z')
  let letters = await g.read('.mail *')
  equal(letters.length, 1)
  equal(str(comp(letters[0], 'deliver').to), jeff)
  equal(str(comp(letters[0], 'mail').from), 'task@bot.yak.sh')
  ok(str(comp(letters[0], 'doc').title).startsWith('Bugs, Nov 20:'))
  await send(g, now, { ...config, key: new Date(now).toISOString() })
  await fire('2026-11-21T12:00:00.000Z')
  equal((await g.read('.mail')).length, 3)
  let waiting = await g.read('.mail .deliver .fields=mail.at')
  equal(waiting.map((b) => comp(b, 'mail').at).sort(), [
    '2026-11-20T12:00:00.000Z',
    '2026-11-21T12:00:00.000Z',
  ])
  equal((await g.get([letters[0].entity.eid]))[0].deliver, undefined)
  let post = senders.post = stash()
  time += 60_000
  await fx.work(g)
  equal(post.sent.map((m) => m.subject).sort(), [
    'Bugs, Nov 20: 0 new, 0 fixed, 0 open',
    'Bugs, Nov 21: 0 new, 0 fixed, 0 open',
  ])
  ok(
    post.sent.every((m) =>
      m.to == 'jeff@example.test' &&
      m.html.includes('https://c.example/chart.png?')
    ),
  )
})

test("the host's own sections lead the digest, and one that fails is reported, never the letter", async () => {
  let jeff = crypto.randomUUID()
  let failed: unknown[] = []
  let send = async (more: () => Promise<string[]>) => {
    let g = fixture({
      to: jeff,
      store: 's',
      more,
      report: (e) => void failed.push(e),
    })
    await g.apply([
      { entity: { eid: jeff }, email: { address: 'jeff@example.test' } },
      ...rows,
      wake(now),
    ], { trusted: true })
    await g.apply([{
      entity: wake(now).entity,
      fired: { at: '2026-11-20T12:00:00.000Z' },
    }], { trusted: true })
    return str(comp((await g.read('.mail *'))[0], 'doc').body)
  }
  ok(
    (await send(() => Promise.resolve(['## Trials\n\n3 begun']))).startsWith(
      '## Trials',
    ),
  )
  ok((await send(() => Promise.reject(new Error('no')))).includes('## New'))
  equal(failed.length, 1)
})

test("a section lists fifteen, a person's first, and counts the rest", () => {
  let many = Array.from({ length: 20 }, (_, i) =>
    bug(`b${i}`, {
      bug: {
        first: '2026-11-20T09:00:00Z',
        hits: i,
        ...i == 0 ? { account: 'person', people: 1 } : {},
      },
    }))
  let { body } = digest(many, now, places)
  let open = body.slice(body.indexOf('## Open (20)'))
  equal(open.split('\n').filter((l) => l.startsWith('| [')).length, 15)
  ok(open.indexOf('b0 \\|') < open.indexOf('b19 \\|'))
  ok(open.includes('And 5 more.'))
})
