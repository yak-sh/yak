import { clock, equal, test } from '@yaks/testing'
import { parse } from '@yaks/query'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { pair } from '../sync/testing.ts'
import {
  operatorTalk,
  operatorTalkWords,
  talkAsked,
  talkRow,
  warmTalk,
} from './operator-talk.ts'
import { pageTalk } from './operator-talk-browser.ts'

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
