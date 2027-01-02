import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { client } from '@yaks/client'
import { wireSql } from '@yaks/client/wire-sql'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { operatorTalkWords } from '@yaks/operator/operator-talk'
import { following, type Got } from './live.ts'

let settle = () => new Promise((done) => setTimeout(done))

// A chat page whose reads answer the task T1 standing at `standing`, and a
// page graph whose conversation row is set by hand.
let rig = (standing = 's1') => {
  let reads: string[] = [], got: string[] = [], lines: string[] = []
  let asked: string[] = [], hear: ((rows: Bundle[]) => void) | undefined
  let up: ((open: boolean) => void) | undefined
  let f = following({
    at: 'https://yaks.app/manage/s/operator',
    space: 'S',
    heard: {
      read: (r) => got.push(`read ${r.place}`),
      step: (s) => lines.push(JSON.stringify(s.lines)),
      typing: (t) => got.push(`typing ${t}`),
      online: (o) => got.push(o ? 'online' : 'offline'),
    },
    read: (url) => (
      reads.push(url),
        Promise.resolve(Response.json([{
          entity: { eid: 'r' },
          operatorReading: {
            space: 'S',
            task: 'T1',
            standing,
            person: 'P',
            begun: 'B',
          },
        }]))
    ),
    graph: {
      ready: Promise.resolve(),
      ent: () => undefined,
      graph: { get: () => [], apply: () => [] } as never,
      watch: (line: string) => {
        asked.push(line)
        return {
          subscribe: (fn: (rows: Bundle[]) => void) => (hear = fn, () => {}),
          close: () => {},
        } as never
      },
      wire: {
        connected: () => true,
        onConnection: (fn: (open: boolean) => void) => (up = fn, () => {}),
      } as never,
    },
  })
  let row = (told: object) =>
    hear!([{ entity: { eid: 'r' }, operatorTalk: told } as Bundle])
  return { f, reads, got, lines, asked, row, drop: () => up!(false) }
}

test('it reads the conversation, then follows its row in the page graph', async () => {
  let r = rig()
  await settle()
  equal(r.asked, ['.operatorTalk.space=S&.operatorTalk.task=T1&*'])
  equal(r.got, ['read operator:B', 'online'])
  equal(
    new URL(r.reads[0]).searchParams.get('q'),
    '.operatorReading.space=S',
  )
})

test('a row answered whole reads again only when the conversation moved', async () => {
  let r = rig('s1')
  await settle()
  r.row({ opened: 'a', n: 0, standing: 's1' })
  r.row({ opened: 'b', n: 0, standing: 's2' })
  await settle()
  equal(r.reads.length, 2)
})

test('each step draws its lines, and a skipped step reads again', async () => {
  let r = rig()
  await settle()
  r.row({ opened: 'a', n: 0, standing: 's1' })
  r.row({ opened: 'a', n: 1, step: { task: 'T1', lines: { lines: [1] } } })
  r.row({ opened: 'a', n: 2, step: { task: 'T2', lines: { lines: [2] } } })
  r.row({ opened: 'a', n: 4, step: { task: 'T1', lines: { lines: [4] } } })
  await settle()
  equal(r.lines, ['{"lines":[1]}', '{"lines":[4]}'])
  equal(r.reads.length, 2)
})

test('the reply as written is told as it grows, and once it ends', async () => {
  let r = rig()
  await settle()
  r.row({ opened: 'a', n: 0, standing: 's1', typing: 'He' })
  r.row({ opened: 'a', n: 0, standing: 's1', typing: 'Hello' })
  r.row({ opened: 'a', n: 1, standing: 's1', typing: '' })
  r.drop()
  equal(r.got.slice(2), ['typing He', 'typing Hello', 'typing ', 'offline'])
})

test('a failed conversation read reports its status and ray without its contents', async () => {
  let at = 'https://yaks.app/manage/s/operator'
  for (
    let [response, cause] of [
      [
        Response.json([{ doc: { body: 'private conversation' } }], {
          headers: { 'cf-ray': 'a71d3dca5d763443-ORD' },
        }),
        'Operator query: HTTP 200, no operatorReading row, ray a71d3dca5d763443',
      ],
      [
        new Response('private reply', {
          status: 503,
          headers: { 'cf-ray': 'not a ray' },
        }),
        'Operator query: HTTP 503, HTTP error',
      ],
    ] as const
  ) {
    let error = await new Promise<Error>((trouble) => {
      following({
        at,
        space: 'S',
        open: 'private conversation id',
        heard: { trouble },
        graph: {
          ready: Promise.resolve(),
          ent: () => undefined,
          watch: () => {
            throw new Error('A failed read must not start a watch')
          },
        } as never,
        read: () => Promise.resolve(response),
      })
    })
    equal(error.message, 'Your conversation could not be read.')
    equal(error.cause, cause)
  }
})

// A page graph over the phone's database, as a launch of the app opens it, with
// no server answering its socket.
let phone = open(':memory:')
let launch = () =>
  client(loadVocab([operatorTalkWords]), [], {
    url: 'https://yaks.app/reach',
    vault: false,
    wireVault: wireSql(() => phone),
    epoch: 'one',
    page: false,
    timer: () => {},
    connect: () =>
      ({
        readyState: 0,
        send: () => {},
        close: () => {},
        addEventListener: () => {},
      }) as never,
  })
let opens = (graph: ReturnType<typeof launch>, answer: Promise<Response>) => {
  let got = Promise.withResolvers<Got>()
  let f = following({
    at: 'https://yaks.app/manage/s/operator',
    space: 'S',
    heard: { read: got.resolve, trouble: got.reject },
    graph,
    read: () => answer,
  })
  return { got: got.promise, stop: f.stop }
}

test('a conversation read once is shown at the next launch before it is read again', async () => {
  let read = { task: 'T1', lines: [{ id: 'l1' }], entries: [] }
  let first = launch()
  let a = opens(
    first,
    Promise.resolve(Response.json([{
      entity: { eid: 'r' },
      operatorReading: {
        space: 'S',
        task: 'T1',
        person: 'P',
        begun: 'B',
        read,
      },
    }])),
  )
  await a.got
  await settle()
  await first.cache.idle()
  a.stop()
  first.close()

  let second = launch()
  let b = opens(second, new Promise(() => {}))
  let shown = await Promise.race([b.got, second.ready.then(settle)])
  equal(shown, { place: 'operator:B', read: read as never })
  b.stop()
  second.close()
})
