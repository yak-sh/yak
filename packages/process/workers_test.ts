// The decisions of ./workers.ts over a computer in memory: when a worker is
// started, rung and ended.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { processDoc } from './comp.ts'
import { type Machine, Unreached } from './machine.ts'
import { processes } from './plugin.ts'
import { FULL } from './rung.ts'
import { type Parent, workers } from './workers.ts'

let vocab = loadVocab([processDoc])

let owner = (
  { stillborn = false, ...more }:
    & { stillborn?: boolean }
    & Pick<Parent, 'room' | 'report'> = {},
) => {
  let time = clock(Date.parse('2027-01-01T00:00:00Z'))
  let g = graph({ storage: ram(vocab), vocab, plugins: [processes()] })
  let launched: string[] = []
  let rung: number[] = []
  let signalled: number[] = []
  // Each process by its entity: a worker mid-run outlives its signal.
  let up = new Map<string, number>()
  let busy = false
  let leaving = 0
  let dying = 0
  let full = new Set<number>()
  let beside: boolean[] = []
  let named: string[] = []
  let ran: string[] = []
  let on: Machine = {
    socket: (eid) => Promise.resolve(`/run/${eid}.sock`),
    launch: async (store, eid, spec) => {
      launched.push(spec.args![0])
      ran.push(eid)
      if (!stillborn) up.set(eid, launched.length)
      await store.apply([{
        entity: { eid },
        process: { pid: launched.length },
      }])
    },
    alive: (eid, pid) => Promise.resolve(up.get(eid) == pid),
    signal: (eid, pid) => {
      signalled.push(pid)
      if (!busy) up.delete(eid)
      return Promise.resolve()
    },
    reached: (eid) => Promise.resolve(up.has(eid)),
    fetch: (eid) => {
      let pid = up.get(eid)
      if (!pid) return Promise.reject(new Unreached(eid))
      if (pid == dying) {
        up.delete(eid)
        return Promise.reject(new TypeError('fetch failed'))
      }
      if (pid == leaving) {
        return Promise.resolve(new Response(null, { status: 410 }))
      }
      rung.push(pid)
      if (full.has(pid)) {
        return Promise.resolve(new Response(null, { status: FULL }))
      }
      return Promise.resolve(new Response(null, { status: 202 }))
    },
    upgrade: () => Promise.reject(new Error('no sockets here')),
    said: () => Promise.resolve(['no such module']),
  }
  let kept = workers({
    graph: g,
    works: (worker, start) => {
      beside.push(start.beside)
      named.push(start.eid)
      return Promise.resolve({ command: 'yak', args: [worker] })
    },
    ...more,
  }, { clock: time, machine: on })
  return {
    ...kept,
    g,
    time,
    launched,
    rung,
    signalled,
    beside,
    named,
    ran,
    fill: (...pids: number[]) => pids.forEach((pid) => full.add(pid)),
    drain: () => full.clear(),
    idle: () => up.clear(),
    leave: (pid: number) => void (leaving = pid),
    die: (pid: number) => void (dying = pid),
    hold: () => void (busy = true),
    finish: () => up.clear(),
  }
}

let shared = owner()
test('rings at once start one worker, and each reaches it', async () => {
  await Promise.all([shared.ring('letters'), shared.ring('letters')])
  await shared.ring('letters')
  equal([shared.launched, shared.rung], [['letters'], [1, 1, 1]])
})

let apart = owner()
test('each worker is a process of its own', async () => {
  await apart.ring('letters')
  await apart.ring('git')
  equal([apart.launched, apart.rung], [['letters', 'git'], [1, 2]])
})

let slept = owner()
await slept.ring('letters')
slept.idle()
test('a ring for a worker that went idle starts another', async () => {
  await slept.ring('letters')
  equal([slept.launched.length, slept.rung], [2, [1, 2]])
})

let left = owner()
await left.ring('letters')
left.leave(1)
test('a ring a worker refuses as it ends starts another', async () => {
  await left.ring('letters')
  equal([left.launched.length, left.rung], [2, [1, 2]])
})

let cut = owner()
await cut.ring('letters')
cut.die(1)
test('a ring cut off by a worker that went starts another', async () => {
  await cut.ring('letters')
  equal([cut.launched.length, cut.rung], [2, [1, 2]])
})

let failing = owner({ stillborn: true })
test('a worker that dies as it starts fails the ring with what it said', async () => {
  await throws(() => failing.ring('letters'), 'no such module')
})

let ending = owner()
await ending.ring('letters')
ending.hold()
test('closing waits for a worker to finish what it took, and starts none', async () => {
  let done = false
  let closing = ending.close().then(() => done = true)
  await ending.time.advance(60_000)
  let before = done
  ending.finish()
  while (!done) await ending.time.advance(50)
  await closing
  await ending.ring('letters')
  equal([before, ending.signalled, ending.launched.length], [false, [1], 1])
})

let unsaid = owner()
await unsaid.ring('letters')
test('closing waits for the exit of a worker that is gone to be recorded', async () => {
  let done = false
  let closing = unsaid.close().then(() => done = true)
  for (let i = 0; i < 20; i++) await unsaid.time.advance(50)
  let before = done
  await unsaid.g.apply([{ entity: { eid: unsaid.ran[0] }, exit: { code: 0 } }])
  let from = unsaid.time.now()
  while (!done) await unsaid.time.advance(50)
  await closing
  equal([before, unsaid.time.now() - from < 1000], [false, true])
})

let roomy = owner({ room: () => Promise.resolve(true) })
await roomy.ring('letters')
roomy.fill(1)
test('a full worker gets one process beside it, whatever rings at once', async () => {
  await Promise.all([roomy.ring('letters'), roomy.ring('letters')])
  equal([roomy.launched.length, roomy.beside], [2, [false, true]])
})

let thinning = owner({ room: () => Promise.resolve(true) })
await thinning.ring('letters')
thinning.fill(1)
await thinning.ring('letters')
thinning.drain()
test('the first process is rung first once it has room again', async () => {
  let before = thinning.rung.length
  await thinning.ring('letters')
  equal([thinning.rung.slice(before), thinning.launched.length], [[1], 2])
})

let space = false
let packed = owner({ room: () => Promise.resolve(space) })
test('a full machine runs one process of a worker, and a later ring asks for more', async () => {
  await packed.ring('git')
  packed.fill(1)
  await packed.ring('git')
  let before = packed.launched.length
  space = true
  await packed.time.advance(1000)
  await packed.ring('git')
  equal([before, packed.launched.length], [1, 2])
})

let unread: unknown[] = []
let blind = owner({
  room: () => Promise.reject(new Error('no reading')),
  report: (error) => void unread.push(error),
})
test('a machine nobody can read runs one process of a worker, and says so', async () => {
  await blind.ring('git')
  blind.fill(1)
  await blind.ring('git')
  equal([blind.launched.length, unread.length], [1, 1])
})

let deep = owner({ room: () => Promise.resolve(true) })
await deep.ring('letters')
deep.fill(1, 2)
test('a ring that comes as a process starts, and finds it full, starts the next', async () => {
  await Promise.all([deep.ring('letters'), deep.ring('letters')])
  equal([deep.launched.length, deep.beside], [3, [false, true, true]])
})

test('a worker is told the entity its process is kept on', async () => {
  let o = owner()
  await o.ring('letters')
  equal([o.ran.length, o.named], [1, o.ran])
})
