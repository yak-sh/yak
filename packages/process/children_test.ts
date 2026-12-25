// The decisions of ./children.ts over a computer in memory: which children are
// started, and when each is stopped and started again.
import { graph } from '@yaks/graph'
import { line, whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { clock, equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effectDoc } from '@yaks/effects'
import { tick, wakeDoc, wakes } from '@yaks/wake'
import { children } from './children.ts'
import { processDoc } from './comp.ts'
import { effects } from './effects.ts'
import { type Machine, Unreached } from './machine.ts'
import { processes } from './plugin.ts'

let IDLE = 60_000
let vocab = loadVocab([processDoc, wakeDoc, effectDoc])
let store = () =>
  graph({ storage: ram(vocab), vocab, plugins: [processes(), wakes()] })

// A computer whose processes are a map. A child's graph outlives its process,
// as its file does.
let computer = () => {
  let up = new Map<string, number>()
  let graphs = new Map<string, ReturnType<typeof store>>()
  let of = (eid: string) => {
    let g = graphs.get(eid)
    if (!g) graphs.set(eid, g = store())
    return g
  }
  let launches: string[] = []
  let dropping = 0
  let on: Machine = {
    socket: (eid) => Promise.resolve(`/run/${eid}.sock`),
    launch: async (g, eid, spec) => {
      launches.push(spec.args!.join(' '))
      up.set(eid, launches.length)
      await g.apply([{
        entity: { eid },
        process: { pid: launches.length },
        exit: null,
      }])
    },
    alive: (eid, pid) => Promise.resolve(up.get(eid) == pid),
    signal: (eid) => Promise.resolve(up.delete(eid)),
    reached: (eid) => Promise.resolve(up.has(eid)),
    fetch: async (eid, request) => {
      if (dropping && dropping--) up.delete(eid)
      if (!up.has(eid)) throw new Unreached(eid)
      let q = new URL(request.url).searchParams.get('q')
      return q == null
        ? new Response(
          `${await request.text() || request.url} from ${up.get(eid)}`,
        )
        : Response.json(await of(eid).read(whole(q)))
    },
    upgrade: () => Promise.reject(new Error('no sockets here')),
    said: () => Promise.resolve([]),
  }
  return { on, up, of, launches, drop: () => dropping++ }
}

let meta = () => {
  let time = clock(Date.parse('2027-01-01T00:00:00Z'))
  let box = computer()
  let g = store()
  let host = {
    graph: g,
    config: { stacks: { app: {}, git: {} } },
    serves: (kind: string, name: string) =>
      Promise.resolve({ command: 'yak', args: [kind, name] }),
  }
  let options = { idle: IDLE, clock: time, machine: box.on }
  // The parent's web and its worker, two processes over one graph.
  let web = children(host, options)
  let worker = effects(host, options)
  // Work that waits on the clock, with the clock moved until it is done.
  let run = async <T>(work: Promise<T>): Promise<T> => {
    let done = false
    let end = () => void (done = true)
    work.then(end, end)
    while (!done) await time.advance(50)
    return await work
  }
  return {
    time,
    box,
    g,
    ask: (kind: string, name: string, init?: RequestInit) =>
      run(
        web.child(kind, name).fetch(new Request(`http://${name}.test/`, init))
          .then((r) => r.text()),
      ),
    stop: (kind: string, name: string) => run(web.child(kind, name).stop()),
    // Time passes, and the parent's wakes and effects run.
    pass: async (ms: number) => {
      await time.advance(ms)
      for (let wake of (await tick(g, time.now())).fired) {
        await run(worker.stack_look({ entity: wake.entity }))
      }
    },
    child: async (name: string) =>
      (await g.read(line`.stack.name=${name}&*`))[0].entity.eid,
  }
}

let pair = meta()
test('each child starts on its first request and stops when idle', async () => {
  let { ask, pass, box } = pair
  equal(await ask('app', 'ada'), 'http://ada.test/ from 1')
  equal(await ask('git', 'bo'), 'http://bo.test/ from 2')
  equal(await ask('app', 'ada'), 'http://ada.test/ from 1')
  equal([box.up.size, box.launches], [2, ['app ada', 'git bo']])
  await pass(IDLE / 2)
  equal(box.up.size, 2)
  await pass(IDLE)
  equal(box.up.size, 0)
  equal(await ask('app', 'ada'), 'http://ada.test/ from 3')
})

let used = meta()
test('a child in use stays up', async () => {
  for (let i = 0; i < 5; i++) {
    await used.ask('app', 'ada')
    await used.pass(IDLE / 2)
  }
  equal(used.box.launches.length, 1)
})

let asleep = meta()
await asleep.ask('app', 'ada')
test("a stopped child is started when its own graph's wake is due", async () => {
  let { box, g, pass, time } = asleep
  let eid = await asleep.child('ada')
  let at = new Date(time.now() + 10 * IDLE).toISOString()
  await box.of(eid).apply([{ entity: { eid: 'w' }, wake: { at } }])
  await pass(IDLE + 1000)
  equal(box.up.size, 0)
  equal((await g.get([eid]))[0].wake, { at })
  await pass(5 * IDLE)
  equal(box.up.size, 0)
  await pass(5 * IDLE)
  equal(box.up.size, 1)
})

let soon = meta()
await soon.ask('app', 'ada')
test('a child with a wake due within the idle time is left up', async () => {
  let at = new Date(soon.time.now() + IDLE * 1.5).toISOString()
  await soon.box.of(await soon.child('ada')).apply([
    { entity: { eid: 'w' }, wake: { at } },
  ])
  await soon.pass(IDLE + 1000)
  equal(soon.box.up.size, 1)
})

let dropped = meta()
await dropped.ask('app', 'ada')
test('a request its child stopped under is sent to the next one', async () => {
  dropped.box.drop()
  equal(await dropped.ask('app', 'ada'), 'http://ada.test/ from 2')
  dropped.box.drop()
  let sent = { method: 'POST', body: 'kept' }
  equal(await dropped.ask('app', 'ada', sent), 'kept from 3')
})

let orphan = meta()
await orphan.ask('app', 'ada')
test('a child claimed by a process that died is started in the end', async () => {
  let { box, g } = orphan
  let eid = await orphan.child('ada')
  box.up.clear()
  await g.apply([{ entity: { eid }, process: { pid: null }, exit: null }])
  equal(await orphan.ask('app', 'ada'), 'http://ada.test/ from 2')
})

let raced = meta()
test('requests at once start one process', async () => {
  let said = await Promise.all([
    raced.ask('app', 'ada'),
    raced.ask('app', 'ada'),
  ])
  equal([new Set(said).size, raced.box.launches.length], [1, 1])
})

let odd = meta()
test('a kind the config does not name is refused', async () => {
  await throws(() => odd.ask('shop', 'ada'), 'this config has no stacks.shop')
})

test('a stopped child is gone, and its next request starts it afresh', async () => {
  let { ask, stop, box, time } = meta()
  await stop('app', 'ada')
  equal(box.launches.length, 0)
  equal(await ask('app', 'ada'), 'http://ada.test/ from 1')
  let from = time.now()
  await stop('app', 'ada')
  equal(box.up.size, 0)
  // It was asked to end, not killed once its time to start ran out.
  equal(time.now() - from < 1000, true)
  equal(await ask('app', 'ada'), 'http://ada.test/ from 2')
})
