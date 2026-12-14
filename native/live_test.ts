import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { following, type Read } from './live.ts'

let settle = () => new Promise((done) => setTimeout(done))

// A chat page whose reads answer the task T1 standing at `standing`, and a
// page graph whose conversation row is set by hand.
let rig = (standing = 's1') => {
  let reads: string[] = [], got: string[] = [], lines: string[] = []
  let asked: string[] = [], hear: ((rows: Bundle[]) => void) | undefined
  let up: ((open: boolean) => void) | undefined
  let f = following({
    at: 'https://yaks.app/manage/s/operator',
    heard: {
      read: (r: Read) => got.push(`read ${r.task}`),
      lines: (l) => lines.push(JSON.stringify(l)),
      typing: (t) => got.push(`typing ${t}`),
      online: (o) => got.push(o ? 'online' : 'offline'),
    },
    read: (url) => (
      reads.push(url),
        Promise.resolve(Response.json({
          task: 'T1',
          standing,
          person: 'P',
          space: 'S',
        }))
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
  equal(r.got, ['read T1', 'online'])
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
