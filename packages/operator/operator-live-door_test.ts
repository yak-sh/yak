// What a step outside an Operator's object tells it, and asks of the browsers
// lent to it.
import { equal, ok, test } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { CLOSED, type Said } from './operator-browser.ts'
import { type Live, liveOver, living } from './operator-live-door.ts'
import { workerDoor } from './operator-worker-door.ts'

let made = async (lose = (_n: number) => false) => {
  let heard: unknown[][] = []
  let hears = (verb: string) => (...args: unknown[]) =>
    void heard.push([verb, ...args])
  let live = {
    tell: hears('tell'),
    typing: hears('typing'),
    hearing: hears('hearing'),
    stepped: hears('stepped'),
    browsers: {
      lenders: () => ['ada'],
      lends: (person: string) => person == 'ada',
      ask: (person: string, tool: string) => {
        if (person == 'ada') return Promise.resolve(tool as unknown as Said)
        return Promise.reject(new CallError('browser', CLOSED))
      },
    },
  } as Live
  let posts = 0
  let lost: unknown[] = []
  let work: Promise<unknown>[] = []
  let over = await liveOver(async (path, init) => {
    let request = new Request(`http://store${path}`, init)
    let answer = await workerDoor({} as never, request, live)
    // The answer is lost after the object heard the batch.
    if (lose(posts++)) throw new Error('the reply was lost')
    return answer!
  }, {
    keep: (w) => void work.push(w),
    report: (e) => void lost.push(e),
  })
  return {
    over,
    heard,
    lost,
    posts: () => posts,
    done: () => Promise.all(work),
  }
}

let ordered = await made()
test('what a step tells arrives in order, in few trips', async () => {
  let { over, heard, posts, done } = ordered
  over.typing('s', 'One ', ['t1'])
  over.typing('s', 'two ')
  over.typing('s', 'three')
  over.stepped('s', false)
  over.tell('s')
  await done()
  equal(heard, [
    ['typing', 's', 'One ', ['t1']],
    ['typing', 's', 'two '],
    ['typing', 's', 'three'],
    ['stepped', 's', false],
    ['tell', 's'],
  ])
  // Who lends, the first words, then all told meanwhile.
  equal(posts(), 3)
})

let losing = await made((n) => n == 1)
test('words whose answer was lost are not sent again', async () => {
  let { over, heard, lost, done } = losing
  over.typing('s', 'One ')
  over.typing('s', 'two')
  await done()
  equal(heard.map((n) => n[2]), ['One ', 'two'])
  equal(lost.length, 1)
})

let lending = await made()
test('a lent browser answers a step outside, or refuses as it does inside', async () => {
  let { browsers } = lending.over
  equal(['ada', 'ben'].map(browsers.lends), [true, false])
  equal(await browsers.ask('ada', 'tab_read', {}) as unknown, 'tab_read')
  let err = await browsers.ask('ben', 'screen_read', {}, 'x')
    .then(() => undefined, (e) => e)
  ok(err instanceof CallError, `expected CallError, got ${err}`)
  equal(err.message, CLOSED)
})

test('what a step tells reaches pages and calls, and a failure is only reported', async () => {
  let heard: unknown[] = []
  let frame = { at: 1, ms: 2, stages: '' }
  let live = living({
    frames: {
      tell: () => Promise.reject(new Error('gone')),
      hearing: () => Promise.resolve(),
      typing: (_session, _text, _turns, measured) =>
        Promise.resolve(measured?.(frame)),
    },
    browsers: {} as Live['browsers'],
    calls: () =>
      Promise.resolve({
        typed: (session, text) => heard.push(['typed', session, text]),
        stepped: () => {
          throw new Error('hung up')
        },
      }),
    draw: (session, work) => (heard.push(['draw', session]), work()),
    replied: (turn, session) => heard.push(['replied', turn, session]),
    report: (e, to) => heard.push([to, (e as Error).message]),
  })
  live.typing('s', 'One', ['t1'])
  live.tell('s')
  await live.stepped('s', false)
  await new Promise((done) => setTimeout(done))
  equal(
    new Set(heard.map((h) => JSON.stringify(h))),
    new Set([
      '["replied","t1","s"]',
      '["draw","s"]',
      '["typed","s","One"]',
      '["socket","gone"]',
      '["call","hung up"]',
    ]),
  )
})
