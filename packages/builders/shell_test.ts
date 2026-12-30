import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Clock } from '@yaks/fp'
import { line } from '@yaks/query'
import { type Proc, type Stat, tooBig, type Workspace } from '@yaks/machine'
import { type Runner, toolEid } from '@yaks/tools'
import { Busy, CallError, Interrupted } from '@yaks/tools/errors'
import { type Lend, PATIENCE, SHELL, shellTool } from './shell.ts'
import { ASKS, CUTS } from './effects.ts'
import { shop } from './testing.ts'

let comp = (b: Bundle, name: string) => b[name] as Comp
let NL = String.fromCharCode(10)

// Runs every shell call the builders wrote that nothing has run yet.
let run = async (g: Graph, r: Runner) => {
  for (let c of await g.read(line`.call.to=${toolEid(SHELL)}&*`)) {
    if (comp(c, 'execution')?.state != 'done') await r.due(c.entity.eid)
  }
}

// A clock whose waits pass at once, so a job's wait costs no real time.
let virtual = (): Clock => {
  let at = 0
  return {
    now: () => at,
    after: (ms, callback) => {
      at += ms
      callback()
      return () => {}
    },
  }
}

// What the fake's commands do: the setup's exit code, the job's exit code (null
// for one the workspace cannot learn), the lines it printed, whether it keeps
// running, whether reading its tail fails, and the outputs.json it writes for a
// source. A test may change it between runs.
type Ran = {
  setup?: number
  exit?: number | null
  tail?: string[]
  running?: boolean
  tailFails?: boolean
  cuts?: number
  // Job starts a restart cuts off before the process starts, as many as this says.
  unstarted?: number
  // Runs as the next setup starts, as a revision that lands meanwhile does.
  during?: () => unknown
  // Runs before the next job's process exists, as a revision that lands between
  // a run's last check and its start does.
  starting?: () => unknown
  // The exit code a kill leaves: 137, or null if the workspace lost it.
  killed?: number | null
  output?: (source: string) => string | undefined
}

// A workspace in memory. A setup that exits 0 leaves its marker file, as a real
// one does; a job reads its input.json and writes what `output` says for its
// source. A start under a receipt names its process, as a real one does.
let fake = (ran: Ran = {}) => {
  let files = new Map<string, string>()
  let starts: {
    command: string
    cwd?: string
    call?: string
    alive: number
  }[] = []
  let jobs = new Set<string>()
  let kills: string[] = []
  let procs = new Map<string, Proc>()
  let tails = new Map<string, string[]>()
  let receipts = new Map<string, string>()
  let ws: Workspace = {
    start: async (command, cwd, call) => {
      if (cwd && ran.unstarted) {
        ran.unstarted--
        throw new Interrupted('The process restarted')
      }
      if (cwd && ran.starting) {
        let starting = ran.starting
        ran.starting = undefined
        await starting()
      }
      let id = `proc-${starts.length + 1}`
      let alive = [...procs.values()].filter((p) => !p.exit).length
      starts.push({ command, cwd, call, alive })
      if (cwd) jobs.add(id)
      if (call) receipts.set(call, id)
      if (!cwd) {
        // A setup runs in the workspace root; its marker is the command's last
        // word.
        let code = ran.setup ?? 0
        if (code == 0) files.set(command.split(' ').at(-1)!, '')
        tails.set(id, code == 0 ? [] : ['Could not fetch the toolchain'])
        procs.set(id, { pid: 1, exit: { code } })
        let during = ran.during
        ran.during = undefined
        await during?.()
      } else if (ran.running) {
        procs.set(id, { pid: 1 })
      } else {
        let source = JSON.parse(files.get(`${cwd}/input.json`)!).entities[0]
        let text = ran.output?.(source)
        if (text != null && ran.exit === undefined) {
          files.set(`${cwd}/outputs.json`, text)
        }
        tails.set(id, ran.tail ?? [])
        procs.set(id, {
          pid: 1,
          exit: { code: ran.exit === undefined ? 0 : ran.exit },
        })
      }
      return id
    },
    receipt: (call) => Promise.resolve(receipts.get(call)),
    look: (id) => {
      // A restart cuts a job's wait short, as many times as `cuts` says; the
      // process itself goes on in the workspace.
      if (ran.cuts && jobs.has(id)) {
        ran.cuts--
        return Promise.reject(new Interrupted('The process restarted'))
      }
      return Promise.resolve(procs.get(id) ?? null)
    },
    tail: (id, n) =>
      ran.tailFails
        ? Promise.reject(new Error('The tail was lost'))
        : Promise.resolve((tails.get(id) ?? []).slice(-n)),
    kill: (id) => {
      kills.push(id)
      let p = procs.get(id)
      let code = ran.killed === undefined ? 137 : ran.killed
      if (p && !p.exit) procs.set(id, { ...p, exit: { code } })
      return Promise.resolve()
    },
    read: (path) => {
      let text = files.get(path)
      return text == null
        ? Promise.reject(new CallError('path', `No file ${path}`))
        : Promise.resolve(text)
    },
    readBytes: (path, max) => {
      let text = files.get(path)
      if (text == null) {
        return Promise.reject(
          new CallError('path', `File is not a readable regular file: ${path}`),
        )
      }
      let bytes = new TextEncoder().encode(text)
      return bytes.length > max
        ? Promise.reject(tooBig(path, bytes.length, max))
        : Promise.resolve(bytes)
    },
    stat: (paths) =>
      Promise.resolve(
        paths.map((path): Stat =>
          files.has(path)
            ? { kind: 'file', canonical: path }
            : { kind: 'missing' }
        ),
      ),
    write: (path, content) => {
      files.set(path, content)
      return Promise.resolve()
    },
  }
  return { ws, files, starts, kills }
}

let SOURCE = 'module Main exposing (main)'
let input = (eid: string, body = SOURCE): Bundle => ({
  entity: { eid },
  doc: { title: 'Source', body },
})
// What a job writes for one source: one take of its body.
let answer = (source: string): string =>
  JSON.stringify({
    outputs: [{
      slot: 'js',
      inputs: [source],
      components: { doc: { body: `var ${source}` } },
    }],
  })
let job = (over: Record<string, unknown> = {}) => ({
  command: 'elm make src/Main.elm',
  setup: 'echo elm',
  files: { 'src/Main.elm': '$source' },
  timeout: 60,
  ...over,
})
// The builder that compiles every source, with its shell job.
let compile = (shell: object): Bundle[] => [{
  entity: { eid: 'compile' },
  doc: { title: 'Compile' },
  builder: {
    query: '$s .doc.title=Source, doc.body=$source',
    to: toolEid(SHELL),
    immediate: true,
  },
  shell_job: shell,
}]

// The workspace a job is lent, for as long as the job runs.
let lent =
  (ws: Workspace): Lend =>
  <T>(_call: Bundle, _graph: Graph, body: (ws: Workspace) => Promise<T>) =>
    body(ws)

// A shop that lends `lend` to each job, over the sources given, and hears the
// tool's faults through `report`.
let lending = async (
  lend: Lend,
  { sources = [input('a')], shell = job(), report }: {
    sources?: Bundle[]
    shell?: object
    report?: (err: unknown) => void
  } = {},
) => {
  let made = await shop({}, [], [shellTool(lend, { clock: virtual(), report })])
  await made.g.apply([...sources, ...compile(shell)])
  await run(made.g, made.runner)
  return made
}

let setUp = async (
  ran: Ran,
  sources: Bundle[] = [input('a')],
  shell: object = job(),
) => {
  let w = fake(ran)
  let made = await lending(lent(w.ws), { sources, shell })
  return { ...made, ...w }
}

test('a job runs in its own directory, its setup runs once, and its outputs answer each build', async () => {
  let { g, failed, files, starts } = await setUp(
    { output: answer },
    [input('a'), input('b')],
  )
  assertEquals(
    (await g.read('.built.current=true&*')).map((b) => comp(b, 'doc').body)
      .toSorted(),
    ['var a', 'var b'],
  )
  // The setup runs in the workspace root, not a job's directory, once for both
  // builds, as a script that stops at its first failing line.
  let setups = starts.filter((s) => !s.cwd)
  assertEquals(setups.length, 1)
  assertEquals(setups[0].command.split(NL)[0], 'set -e')
  assertEquals(setups[0].command.split(NL)[1], 'echo elm')
  let jobs = starts.filter((s) => s.cwd)
  assertEquals(
    jobs.map((s) => s.command),
    ['elm make src/Main.elm', 'elm make src/Main.elm'],
  )
  assertEquals(jobs.every((s) => s.cwd?.startsWith('jobs/')), true)
  assertEquals(
    [...files.keys()].filter((k) => k.endsWith('/src/Main.elm')).length,
    2,
  )
  assertEquals(failed, [])
})

test('an input that is unchanged asks nothing, and a changed one asks again', async () => {
  let { g, runner } = await setUp({ output: answer })
  let asked = async () =>
    (await g.read(line`.call.to=${toolEid(SHELL)}&*`)).length
  assertEquals(await asked(), 1)
  await g.apply([input('a')])
  await run(g, runner)
  assertEquals(await asked(), 1)
  await g.apply([input('a', 'module Other exposing (..)')])
  assertEquals(await asked(), 2)
})

test('a command that exits nonzero fails its build with its cause and last lines', async () => {
  let { g, failed } = await setUp({
    exit: 2,
    tail: ['Error: I cannot find module Main'],
    output: answer,
  })
  let [build] = await g.read('.build&.failed&*')
  assertEquals(
    String(comp(build, 'failed').reason),
    ['The command exited 2', 'Error: I cannot find module Main'].join(NL),
  )
  assertEquals((await g.read('.built.current=true&*')).length, 0)
  assertEquals(failed, [])
})

test('a job still running at its timeout is killed and fails its build', async () => {
  let { g, kills } = await setUp(
    { running: true },
    [input('a')],
    job({ timeout: 5 }),
  )
  assertEquals(kills.length, 1)
  let [build] = await g.read('.build&.failed&*')
  assertStringIncludes(
    String(comp(build, 'failed').reason),
    'did not finish within 5 s',
  )
})

test('an outputs.json that is missing, not JSON, too big or off the contract fails its build', async () => {
  let made: Record<string, string | undefined> = {
    a: undefined,
    b: 'nope',
    c: JSON.stringify({ outputs: [{ slot: 'x' }] }),
    d: 'x'.repeat((1 << 20) + 1),
  }
  let { g, failed } = await setUp(
    { output: (source) => made[source] },
    Object.keys(made).map((eid) => input(eid)),
  )
  let reasons = Object.fromEntries(
    (await g.read('.build&.failed&*')).map((b): [string, string] => [
      String(comp(b, 'build').for),
      String(comp(b, 'failed').reason),
    ]),
  )
  assertStringIncludes(reasons.a, 'wrote no outputs.json')
  assertStringIncludes(reasons.b, 'is not JSON')
  assertStringIncludes(
    reasons.c,
    'each output needs inputs, components and a unique slot',
  )
  assertStringIncludes(reasons.d, `over the ${1 << 20} byte limit`)
  assertEquals(failed, [])
})

test('a setup that fails fails its build and is reported, and the next call runs it again', async () => {
  let reported: unknown[] = []
  let ran: Ran = { setup: 1, output: answer }
  let w = fake(ran)
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  let reason = String(comp(build, 'failed').reason)
  assertStringIncludes(reason, 'Setup: ')
  assertStringIncludes(reason, 'exited 1')
  assertStringIncludes(reason, 'Could not fetch the toolchain')
  assertEquals(reported.length, 1)
  ran.setup = 0
  await made.g.apply([input('a', 'module Next exposing (..)')])
  await run(made.g, made.runner)
  assertEquals(
    (await made.g.read('.built.current=true&*')).map((b) =>
      comp(b, 'doc').body
    ),
    ['var a'],
  )
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

test('a command whose exit code the workspace cannot learn is a fault: reported, and it fails its build', async () => {
  let reported: unknown[] = []
  let w = fake({ exit: null, output: answer })
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertStringIncludes(
    String(comp(build, 'failed').reason),
    'could not learn the exit code',
  )
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

test('a workspace the host refuses fails the build with the refusal, and is not reported', async () => {
  let reported: unknown[] = []
  let made = await lending(() => {
    throw new CallError('config', 'No compute seconds are left this month')
  }, { report: (err) => void reported.push(err) })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(
    String(comp(build, 'failed').reason),
    'No compute seconds are left this month',
  )
  assertEquals(reported.length, 0)
  assertEquals(made.failed, [])
})

test('a defect is reported, and fails its build with its message', async () => {
  let reported: unknown[] = []
  let made = await lending(() => {
    throw new Error('the sandbox crashed')
  }, { report: (err) => void reported.push(err) })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(String(comp(build, 'failed').reason), 'the sandbox crashed')
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

test('a file naming a variable the query does not bind fails its build as a refusal', async () => {
  let reported: unknown[] = []
  let w = fake({ output: answer })
  let made = await lending(lent(w.ws), {
    shell: job({ files: { 'src/Main.elm': '$nope' } }),
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertStringIncludes(
    String(comp(build, 'failed').reason),
    'has no $nope binding',
  )
  assertEquals(reported.length, 0)
  assertEquals(made.failed, [])
})

test('a host with no workspace free is asked again silently, and fails its build once PATIENCE is spent, which is reported', async () => {
  let reported: unknown[] = []
  let time = Date.now()
  let made = await shop({}, [], [shellTool(() => {
    throw new Busy('Every sandbox slot is in use', 1000)
  }, {
    clock: { ...virtual(), now: () => time },
    report: (err) => void reported.push(err),
  })])
  await made.g.apply([input('a'), ...compile(job())])
  let [call] = await calls(made.g)
  let waits: number[] = []
  let ask = () =>
    made.runner.due(call.entity.eid, {
      defer: (ms) => {
        waits.push(ms)
        time += ms
        return Promise.resolve()
      },
    })
  await ask()
  assertEquals((await made.g.read('.build&.failed&*')).length, 0)
  assertEquals(reported.length, 0)
  for (let i = 0; i < 30 && waits.length > i; i++) await ask()
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(
    String(comp(build, 'failed').reason),
    'Every sandbox slot is in use',
  )
  assertEquals((await calls(made.g)).length, 1)
  assertEquals(waits.reduce((a, b) => a + b) >= PATIENCE - 1000, true)
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

// The call the build waits on now: the one a revision or a cut-off re-ask took.
let latest = async (g: Graph): Promise<string> => {
  let [build] = await g.read('.build.builder=compile&*')
  return String(comp(build, 'build').call)
}
let calls = async (g: Graph) => await g.read(line`.call.to=${toolEid(SHELL)}&*`)
// A clock whose waits pass only when the test says so: `slept` resolves once a
// run is waiting on its process, and `pass` lets every wait go on.
let held = () => {
  let waits: (() => void)[] = []
  let asleep: () => void = () => {}
  let slept = new Promise<void>((resolve) => {
    asleep = () => resolve()
  })
  let clock: Clock = {
    now: () => 0,
    after: (_ms, callback) => {
      waits.push(callback)
      asleep()
      return () => {}
    },
  }
  return {
    clock,
    slept,
    pass: () => {
      for (let wait of waits.splice(0)) wait()
    },
  }
}

test('a run cut off after its process started asks again under the same key, and finds that process', async () => {
  let { g, runner, starts, failed } = await setUp({ output: answer, cuts: 1 })
  assertEquals((await calls(g)).length, 2)
  assertEquals((await g.read('.build&.failed&*')).length, 0)
  await runner.due(await latest(g))
  assertEquals(
    (await g.read('.built.current=true&*')).map((b) => comp(b, 'doc').body),
    ['var a'],
  )
  assertEquals(starts.filter((s) => s.cwd).length, 1)
  assertEquals(failed, [])
})

test('a newer revision stops the older process, and the older run ending cannot fail the newer call', async () => {
  let ran: Ran = { output: answer, running: true }
  let w = fake(ran)
  let wait = held()
  let reported: unknown[] = []
  let made = await shop({}, [], [
    shellTool(lent(w.ws), {
      clock: wait.clock,
      report: (err) => void reported.push(err),
    }),
  ])
  await made.g.apply([input('a'), ...compile(job())])
  let [older] = await calls(made.g)
  let first = made.runner.due(older.entity.eid)
  await wait.slept
  ran.running = false
  await made.g.apply([input('a', 'module Next exposing (..)')])
  await made.runner.due(await latest(made.g))
  // The setup is proc-1 and the older job proc-2. The newer job starts only
  // after the older one is stopped, so no other process is running then.
  assertEquals(w.kills, ['proc-2'])
  assertEquals(w.starts.filter((s) => s.cwd).at(-1)?.alive, 0)
  wait.pass()
  await first
  assertEquals((await made.g.read('.build&.failed&*')).length, 0)
  assertEquals(reported.length, 0)
  assertEquals(
    (await made.g.read('.built.current=true&*')).map((b) =>
      comp(b, 'doc').body
    ),
    ['var a'],
  )
})

test('a superseded call whose own defect throws still reports it once', async () => {
  let ran: Ran = { output: answer }
  let reported: unknown[] = []
  let made = await shop({}, [], [
    shellTool(lent(fake(ran).ws), {
      clock: virtual(),
      report: (err) => void reported.push(err),
    }),
  ])
  await made.g.apply([input('a'), ...compile(job())])
  let [older] = await calls(made.g)
  // A revision lands as the older call's setup starts, which overtakes the
  // call; then the workspace breaks under it.
  ran.during = async () => {
    await made.g.apply([input('a', 'module Next exposing (..)')])
    throw new Error('The workspace broke')
  }
  await made.runner.due(older.entity.eid)
  assertEquals(reported.map((err) => (err as Error).message), [
    'The workspace broke',
  ])
})

test('a newer revision stops an older job the workspace lost, and that reports nothing', async () => {
  let ran: Ran = { output: answer, running: true, killed: null }
  let w = fake(ran)
  let wait = held()
  let reported: unknown[] = []
  let made = await shop({}, [], [
    shellTool(lent(w.ws), {
      clock: wait.clock,
      report: (err) => void reported.push(err),
    }),
  ])
  await made.g.apply([input('a'), ...compile(job())])
  let [older] = await calls(made.g)
  let first = made.runner.due(older.entity.eid)
  await wait.slept
  ran.running = false
  await made.g.apply([input('a', 'module Next exposing (..)')])
  await made.runner.due(await latest(made.g))
  assertEquals(w.kills, ['proc-2'])
  wait.pass()
  await first
  assertEquals(reported.length, 0)
  assertEquals((await made.g.read('.build&.failed&*')).length, 0)
})

test('a call a newer revision has taken starts no process', async () => {
  let w = fake({ output: answer })
  let made = await shop({}, [], [shellTool(lent(w.ws), { clock: virtual() })])
  await made.g.apply([input('a'), ...compile(job())])
  let [older] = await calls(made.g)
  await made.g.apply([input('a', 'module Next exposing (..)')])
  await made.runner.due(older.entity.eid)
  assertEquals(w.starts.length, 0)
  await made.runner.due(await latest(made.g))
  assertEquals(w.starts.filter((s) => s.cwd).length, 1)
  assertEquals(
    (await made.g.read('.built.current=true&*')).map((b) =>
      comp(b, 'doc').body
    ),
    ['var a'],
  )
})

test('a revision that lands while a run is in its setup starts no job of its own', async () => {
  let ran: Ran = { output: answer }
  let w = fake(ran)
  let made = await shop({}, [], [shellTool(lent(w.ws), { clock: virtual() })])
  await made.g.apply([input('a'), ...compile(job())])
  let [first] = await calls(made.g)
  ran.during = () => made.g.apply([input('a', 'module Next exposing (..)')])
  await made.runner.due(first.entity.eid)
  assertEquals(w.starts.filter((s) => s.cwd).length, 0)
  await made.runner.due(await latest(made.g))
  assertEquals(w.starts.filter((s) => s.cwd).length, 1)
  assertEquals(
    (await made.g.read('.built.current=true&*')).map((b) =>
      comp(b, 'doc').body
    ),
    ['var a'],
  )
})

// A shop whose jobs keep running, with one older call and a way to land a newer
// revision and wait until its job runs. `reading` runs once, just before the
// tool next reads a build's calls.
let racing = async () => {
  let ran: Ran = { output: answer, running: true }
  let hooks: { reading?: () => unknown } = {}
  let w = fake(ran)
  let wait = held()
  // The newer run waits on its process first, so a second wait is the older's.
  let waits = 0
  let stuck = () => {}
  let waiting = new Promise<void>((resolve) => {
    stuck = resolve
  })
  let clock: Clock = {
    now: wait.clock.now,
    after: (ms, callback) => {
      if (++waits == 2) stuck()
      return wait.clock.after(ms, callback)
    },
  }
  let tool = shellTool(lent(w.ws), { clock })
  let made = await shop({}, [], [{
    ...tool,
    run: (call: Bundle, graph: Graph) =>
      tool.run!(call, {
        ...graph,
        read: (async (...args: Parameters<Graph['read']>) => {
          let reading = hooks.reading
          hooks.reading = undefined
          await reading?.()
          return await graph.read(...args)
        }) as Graph['read'],
      }),
  }])
  await made.g.apply([input('a'), ...compile(job())])
  let [older] = await calls(made.g)
  let revise = async () => {
    await made.g.apply([input('a', 'module Next exposing (..)')])
    void made.runner.due(await latest(made.g))
    await wait.slept
  }
  // Runs the older call until it ends, or until it waits on its own process.
  let overtaken = () =>
    Promise.race([made.runner.due(older.entity.eid), waiting])
  let key = async (eid: string) =>
    (comp((await made.g.get([eid]))[0]!, 'call').args as { key: string }).key
  // The attempts whose processes were stopped, by key.
  let stopped = () =>
    w.kills.map((id) => w.starts[Number(id.split('-')[1]) - 1].call)
  return {
    ...made,
    ran,
    hooks,
    older: older.entity.eid,
    revise,
    overtaken,
    key,
    stopped,
  }
}

test("an older run's sweep leaves alone a newer attempt that starts during it", async () => {
  let r = await racing()
  r.hooks.reading = r.revise
  await r.overtaken()
  assertEquals(r.stopped().includes(await r.key(await latest(r.g))), false)
  assertEquals(r.failed, [])
})

test('a run whose build moves on as its process starts stops that process', async () => {
  let r = await racing()
  r.ran.starting = r.revise
  await r.overtaken()
  assertEquals(r.stopped(), [await r.key(r.older)])
  assertEquals((await r.g.read('.build&.failed&*')).length, 0)
  assertEquals(r.failed, [])
})

test('a restart that cuts a job off before its process starts uses up none of its tries', async () => {
  let { g, runner, failed } = await setUp({
    output: answer,
    unstarted: ASKS + 1,
  })
  for (let n = 1; n <= ASKS; n++) await runner.due(await latest(g))
  assertEquals((await g.read('.build&.failed&*')).length, 0)
  await runner.due(await latest(g))
  assertEquals(
    (await g.read('.built.current=true&*')).map((b) => comp(b, 'doc').body),
    ['var a'],
  )
  assertEquals(failed, [])
})

test('a restart that cuts every start off fails its build after CUTS tries, not ASKS', async () => {
  let { g, runner } = await setUp({ output: answer, unstarted: Infinity })
  // setUp made the first cut; each of these asks again until the CUTSth fails.
  for (let n = 2; n < CUTS; n++) await runner.due(await latest(g))
  assertEquals((await g.read('.build&.failed&*')).length, 0)
  await runner.due(await latest(g))
  let [build] = await g.read('.build&.failed&*')
  assertStringIncludes(String(comp(build, 'failed').reason), `${CUTS} times`)
  assertEquals((await calls(g)).length, CUTS)
})

test('a run cut off on every try fails its build after ASKS tries, and says so', async () => {
  let { g, runner, failed } = await setUp({ output: answer, cuts: Infinity })
  for (let n = 1; n < ASKS; n++) await runner.due(await latest(g))
  let [build] = await g.read('.build&.failed&*')
  assertStringIncludes(String(comp(build, 'failed').reason), `${ASKS} times`)
  assertEquals((await calls(g)).length, ASKS)
  assertEquals(failed, [])
})

test('a command that could not run (exit 127) fails its build with its cause, and is reported once', async () => {
  let reported: unknown[] = []
  let w = fake({
    exit: 127,
    tail: ['bash: elm: command not found'],
    output: answer,
  })
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(
    String(comp(build, 'failed').reason),
    ['The command exited 127', 'bash: elm: command not found'].join(NL),
  )
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

test('a command a signal killed (exit 137, an out-of-memory kill) fails its build and is reported once', async () => {
  let reported: unknown[] = []
  let w = fake({ exit: 137, output: answer })
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(String(comp(build, 'failed').reason), 'The command exited 137')
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})

test('a nonzero exit of 1 fails its build and reports nothing', async () => {
  let reported: unknown[] = []
  let w = fake({ exit: 1, output: answer })
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(String(comp(build, 'failed').reason), 'The command exited 1')
  assertEquals(reported.length, 0)
  assertEquals(made.failed, [])
})

test('work cut off while it runs fails no build', async () => {
  let reported: unknown[] = []
  let made = await lending(() => {
    throw new Interrupted('The process restarted')
  }, { report: (err) => void reported.push(err) })
  assertEquals((await made.g.read('.build&.failed&*')).length, 0)
  assertEquals(reported.length, 0)
  assertEquals(made.failed, [])
})

test('a tail that cannot be read is reported, and the build still fails with its cause', async () => {
  let reported: unknown[] = []
  let w = fake({ exit: 2, tailFails: true, output: answer })
  let made = await lending(lent(w.ws), {
    report: (err) => void reported.push(err),
  })
  let [build] = await made.g.read('.build&.failed&*')
  assertEquals(String(comp(build, 'failed').reason), 'The command exited 2')
  assertEquals(reported.length, 1)
  assertEquals(made.failed, [])
})
