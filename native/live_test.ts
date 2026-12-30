import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { following } from './live.ts'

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
      read: (r) => got.push(`read ${r.person} ${r.place}`),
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
    graph: () => ({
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
    }),
  })
  let row = (told: object) =>
    hear!([{ entity: { eid: 'r' }, operatorTalk: told } as Bundle])
  return { f, reads, got, lines, asked, row, drop: () => up!(false) }
}

test('it reads the conversation, then follows its row in the page graph', async () => {
  let r = rig()
  await settle()
  equal(r.asked, ['.operatorTalk.space=S&.operatorTalk.task=T1&*'])
  equal(r.got, ['read P operator:B', 'online'])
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
        graph: () => {
          throw new Error('A failed read must not start a watch')
        },
        read: () => Promise.resolve(response),
      })
    })
    equal(error.message, 'Your conversation could not be read.')
    equal(error.cause, cause)
  }
})
