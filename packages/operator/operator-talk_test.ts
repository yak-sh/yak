import { clock, equal, test, tick } from '@yaks/testing'
import { parse } from '@yaks/query'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { pair } from '../sync/testing.ts'
import {
  heed,
  type Heeded,
  operatorTalk,
  operatorTalkWords,
  rereading,
  talkAsked,
  talkRow,
  type Told,
  warmTalk,
} from './operator-talk.ts'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import { type Hearing, pageTalk } from './operator-talk-browser.ts'

test('a conversation’s line says its space and the conversation shown, and parses as a query', () => {
  for (let task of ['T-1', undefined]) {
    let line = operatorTalk('space-home', task)
    parse(line)
    equal(talkAsked(line), { space: 'space-home', ...task ? { task } : {} })
  }
  equal(talkAsked('.operatorDraft.space=space-home&*'), undefined)
})

test('each person’s conversation is its own row', () => {
  let talk = { space: 'space-home', task: 'T-1' }, told = { opened: 'o', n: 0 }
  equal(talkRow('ada', talk, told).operatorTalk, {
    ...talk,
    typing: '',
    ...told,
  })
  equal(
    talkRow('ada', talk, told).entity.eid ==
      talkRow('bea', talk, told).entity.eid,
    false,
  )
})

test('only a focused conversation renews its Operator, until it closes', async () => {
  let time = clock()
  let frames: unknown[] = []
  let watch = warmTalk((frame) => frames.push(frame), time)
  let front = { visible: true, focused: true }
  watch.show(front)
  await time.advance(16_000)
  equal(frames, [{ tab: front, warm: true }, { tab: front, warm: true }])
  watch.show({ ...front, focused: false })
  await time.advance(8_000)
  equal(frames.length, 2)
  watch.show(front)
  watch.close()
  await time.advance(8_000)
  equal(frames.length, 2)
})

// However long the conversation, the page graph holds one row of it, each
// step's frame replacing the last's: the row the tab's page graph is sent for
// each of a long run's steps, as its door sends them, heard where the page
// hears them (operator-talk-browser.ts `pageTalk`).
test('a long conversation is one row in the page graph, whatever its steps', async () => {
  let socket = pair().client
  let c = client(loadVocab([operatorTalkWords]), [], {
    url: 'http://page',
    vault: false,
    wireVault: false,
    connect: () => socket,
    timer: () => {},
    fetch: () => Response.json([]),
  })
  let talk = { space: 'space-home', task: 'T-1' }, steps = 200
  let heard: number[] = []
  let page = pageTalk(talk.space, 'ada', talk.task, { graph: c })
  page.hear((told) => void heard.push(told.n))
  socket.emit('open')
  let { id } = socket.sent.find((m) =>
    (m as { subscribe?: string }).subscribe
  ) as {
    id: string
  }
  let told = (n: number, step?: Record<string, unknown>) =>
    socket.emit(
      'message',
      JSON.stringify({
        id,
        ...n ? {} : { reset: true },
        bundles: [
          talkRow('ada', talk, { opened: 'o', n, ...step ? { step } : {} }),
        ],
      }),
    )
  told(0)
  for (let n = 1; n <= steps; n++) {
    let line = crypto.randomUUID()
    told(n, {
      task: talk.task,
      lines: {
        lines: [{ id: line, uses: [line] }],
        entries: [{
          entity: { eid: line },
          entry: { session: talk.task, seq: 2000 + n },
          created: { at: new Date().toISOString() },
          output: {},
          content: { body: `Step ${n} of the long run` },
        }],
        helpers: [],
        offers: {},
        tools: {},
      },
      now: '',
    })
  }
  let rows = await c.graph.read('.operatorTalk&*')
  let bytes = new TextEncoder().encode(JSON.stringify(rows)).length
  page.close()
  c.close()
  equal(heard.at(-1), steps)
  equal(rows.length, 1)
  equal((rows[0].operatorTalk as { n: number }).n, steps)
  equal(bytes < 2_000, true, `its row is the last step's: ${bytes} B`)
})

// A page's moves on its conversation's row, heard in turn from where it
// opened, the conversation drawn standing at `standing`.
let heeding = (standing: string | undefined, ...rows: Told[]) => {
  let at: Heeded = { n: 0 }
  return rows.map((told) => {
    let { at: next, ...did } = heed(at, told, standing)
    at = next
    return did
  })
}
let row = (opened: string, n: number, more: Partial<Told> = {}): Told => ({
  opened,
  n,
  ...more,
})
let step = { task: 'T-1', now: '' }

test('a page reads its conversation again only when the answer whole says it moved', () => {
  equal(
    heeding(
      's:1',
      row('a', 0, { standing: 's:1' }),
      row('b', 0, { standing: 's:1' }),
      row('c', 0, { standing: 's:2' }),
      row('d', 0),
    ).map((did) => did.read),
    [false, false, true, true],
  )
})

test('each step after an answer is heard once, in order; one skipped reads the conversation and opens its watch again', () => {
  equal(
    heeding(
      's:1',
      row('a', 0, { standing: 's:1' }),
      row('a', 1, { step }),
      row('a', 1, { step }),
      row('a', 3, { step }),
      row('b', 0, { standing: 's:1' }),
      row('b', 1, { step }),
    ),
    [
      { read: false, recover: false },
      { read: false, recover: false, step },
      { read: false, recover: false },
      { read: true, recover: true, step },
      { read: false, recover: false },
      { read: false, recover: false, step },
    ],
  )
})

test('a move recovered with an answer whole is offered, never heard as a step', () => {
  let [did] = heeding('s:1', row('a', 0, { standing: 's:1', step }))
  equal(did, { read: false, recover: false, offered: step })
})

// Reads answered when the test says, each with where it stands.
let reader = () => {
  let asked: PromiseWithResolvers<{ standing: string } | undefined>[] = []
  let reads = rereading(() => {
    let one = Promise.withResolvers<{ standing: string } | undefined>()
    asked.push(one)
    return one.promise
  })
  // The `i`th read answers, standing at `standing`, and what it answered
  // is taken in.
  let answer = async (i: number, standing?: string) => {
    asked[i].resolve(standing == null ? undefined : { standing })
    await tick()
  }
  return { reads, asked, answer }
}

test('a read asked for while one is under way is read once more after it', async () => {
  let { reads, asked, answer } = reader()
  let first = reads.read()
  void reads.read(), void reads.read()
  await answer(0, 's:1')
  await answer(1, 's:1')
  await first
  equal(asked.length, 2)
})

test('a step heard during a read is read again only when the read did not hold it', async () => {
  let { reads, asked, answer } = reader()
  let held = reads.read()
  reads.heard('s:2')
  await answer(0, 's:2')
  await held
  equal(asked.length, 1)
  let missed = reads.read()
  reads.heard('s:3')
  await answer(1, 's:2')
  await answer(2, 's:3')
  await missed
  equal(asked.length, 3)
  reads.heard('s:4')
  equal(asked.length, 3, 'a step with no read under way reads nothing')
})

test('a page gone stops reading', async () => {
  let { reads, asked, answer } = reader()
  let gone = reads.read()
  reads.heard('s:2')
  await answer(0)
  await gone
  equal(asked.length, 1)
})

// The watch's answer can hold no row (a conversation not theirs any more, a
// store answering it after a restore): the page hears nothing of it, and
// what it shows stands.
test('an answer with no row is not heard', () => {
  let g = graph(() => Promise.resolve([]))
  let line = operatorTalk('space-home', 'T-1')
  let page = pageTalk('space-home', 'ada', 'T-1', {
    graph: g as unknown as Hearing['graph'],
  })
  let heard: Told[] = []
  page.hear((told) => void heard.push(told))
  g.set(line, [])
  g.set(line, [
    talkRow('ada', { space: 'space-home', task: 'T-1' }, row('a', 0)),
  ])
  page.close()
  equal(heard.map((t) => t.opened), ['a'])
})
