// The decisions of ./workers.ts over a computer in memory: when a worker is
// started, rung and ended.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { processDoc } from './comp.ts'
import { type Machine, Unreached } from './machine.ts'
import { processes } from './plugin.ts'
import { workers } from './workers.ts'

let vocab = loadVocab([processDoc])

let owner = (stillborn = false) => {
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
  let on: Machine = {
    socket: (eid) => Promise.resolve(`/run/${eid}.sock`),
    launch: async (store, eid, spec) => {
      launched.push(spec.args![0])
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
      return Promise.resolve(new Response(null, { status: 202 }))
    },
    upgrade: () => Promise.reject(new Error('no sockets here')),
    said: () => Promise.resolve(['no such module']),
  }
  let kept = workers({
    graph: g,
    works: (worker) => Promise.resolve({ command: 'yak', args: [worker] }),
  }, { clock: time, machine: on })
  return {
    ...kept,
    time,
    launched,
    rung,
    signalled,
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

let failing = owner(true)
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
