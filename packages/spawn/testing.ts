// Shared test fixtures (not part of the published package — see deno.json).
//
// The store is @yaks/ram: a Map holding the bundles, with the same `apply()`
// and the same query grammar as a database, so a test needs no file and no
// schema. The vocabulary is every component a managed session touches — the
// session's, the process's, the provider and model entities a request names,
// and the task and project whose persona a run is owed.

import { type Bundle, type Graph, graph, identityEid } from '@yaks/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { loadVocab, type Vocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import { accountEid, modelDoc } from '@yaks/model'
import { docDoc } from '@yaks/doc'
import { personaDoc } from '@yaks/persona'
import { projectDoc } from '@yaks/project'
import { kernelDoc } from '@yaks/kernel/vocab'
import { notifyDoc } from '@yaks/notify'
import { taskDoc } from '@yaks/task'
import { wakeDoc } from '@yaks/wake/vocab'
import { sessionDoc, sessions } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { fileDoc } from '@yaks/file/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { type launch, processDoc, processes } from '@yaks/process'
import { claude } from './adapters.ts'
import { played } from './standin.ts'
import { spawnDoc } from './vocab.ts'
import { lent, machineOf, register } from './machines.ts'
import type { Adapter } from './adapters.ts'

/** Every component a managed session uses, and what this package declares. */
export let host: Vocab = loadVocab(
  [
    kernelDoc,
    sessionDoc,
    toolsDoc,
    modelDoc,
    fileDoc,
    machineDoc,
    processDoc,
    edgeDoc,
    docDoc,
    notifyDoc,
    personaDoc,
    projectDoc,
    taskDoc,
    wakeDoc,
    spawnDoc,
  ],
  [edgeKeywords],
)

/** The provider and the model a request names. */
export let FAKE = {
  provider: identityEid('provider', ['fake']),
  model: identityEid('model', ['fake-1']),
}

/** The Claude account offered to the runs of a {@link tracked} graph: a run
 * signs in with an offered account or starts nothing. */
export let OFFERED: Bundle = {
  entity: { eid: accountEid('/srv/.claude-spawn') },
  account: {
    home: '/srv/.claude-spawn',
    provider: identityEid('provider', ['claude']),
    offered: true,
  },
}

/** A graph over a store holding one offered Claude account ({@link OFFERED}),
 * or none, with the session and process plugins loaded. `fx` is the effects
 * registry, for a test that needs to add handlers. */
export let tracked = (
  offered = true,
): { g: Graph; fx: ReturnType<typeof effects> } => {
  let fx = effects(host, { write: (b) => g.apply(b, { trusted: true }) })
  let storage = ram(host, { number: true })
  if (offered) storage.tx((tx) => tx.patch([OFFERED]))
  let g = graph({
    storage,
    vocab: host,
    plugins: [sessions(), processes(), fx],
  })
  return { g, fx }
}

/** A graph with the session plugin alone, over a store holding `rows` as the
 * writes that answered them left it: a write is numbered into its transcript
 * and kept, and no effect follows it. */
export let bare = (rows: Bundle[] = []): Graph => {
  let storage = ram(host, { number: true })
  if (rows.length) storage.tx((tx) => tx.patch(rows))
  return graph({ storage, vocab: host, plugins: [sessions()] })
}

/** Adapter data for a launch boundary supplied by the test. */
export let fake: Adapter = {
  ...claude,
  argv: (j) => [
    'fake',
    j.session,
    j.model ?? '',
    JSON.stringify(j.instruction).slice(1, -1),
  ],
}

/** The stand-in provider (./standin.ts): a row that speaks claude's CLI and
 * names its own command. */
export let STANDIN = {
  provider: identityEid('provider', ['standin']),
  command: '/srv/repo/packages/spawn/standin.ts',
}

/** The rows of a request for the stand-in to end as `ending` names: the
 * provider, the model that is that recording, and the session that asks.
 * The row stands in for claude unless it is marked `recorded`, as the live
 * row is. */
export let standing = (
  session: string,
  entry: string,
  ending: string,
  recorded = false,
) => {
  let model = identityEid('model', [ending])
  return [
    {
      entity: { eid: STANDIN.provider },
      provider: {
        name: 'standin',
        transport: 'process',
        api: 'claude',
        command: STANDIN.command,
        ...recorded ? { recorded } : {},
      },
    },
    { entity: { eid: model }, model: { name: ending } },
    { ...link(STANDIN.provider, 'serves', model), serves: { name: ending } },
    { entity: { eid: session }, session: {} },
    {
      entity: { eid: entry },
      entry: { session },
      content: { body: 'go' },
      using: { provider: STANDIN.provider, model },
    },
  ]
}

/** A `launch` that plays the stand-in where a machine would run it: what the
 * program prints for the command line it was given is added to the files a
 * wrapper keeps, as the wrapper adds to a parked run's, and the row says it
 * exited with its code. Another command is refused, as a machine without it
 * would. */
export let playing: typeof launch = async (store, spec, o = {}) => {
  if (spec.command != STANDIN.command) throw new Error(`no ${spec.command}`)
  let eid = String(o.eid)
  let run = played(spec.args ?? [])
  let append = { append: true }
  await Deno.writeTextFile(`${o.dir}/${eid}.out`, run.out, append)
  await Deno.writeTextFile(`${o.dir}/${eid}.err`, run.err, append)
  await store.apply([{
    entity: { eid },
    process: { pid: 1, command: spec.command },
    exit: { code: run.code, ...run.oom ? { oom: run.oom } : {} },
  }])
  return { eid, pid: 1, done: Promise.resolve(run.code), elapsed: () => 0 }
}

/** The rows that make up a request: a session, and the entry that asks. */
export let asking = (
  session: string,
  entry: string,
  instruction: string,
  using: Record<string, unknown> = {},
) => [
  { entity: { eid: FAKE.provider }, provider: { name: 'fake' } },
  { entity: { eid: FAKE.model }, model: { name: 'fake-1' } },
  { ...link(FAKE.provider, 'serves', FAKE.model), serves: { name: 'fake-1' } },
  { entity: { eid: session }, session: {} },
  {
    entity: { eid: entry },
    entry: { session },
    content: { body: instruction },
    using: { ...FAKE, ...using },
  },
]

/** Wait for something to become true by polling, never by sleeping a guessed
 * duration. The timeout is only there to fail instead of hang. */
export let until = async <T>(
  fact: () => T | Promise<T>,
  label = 'it',
  timeout = 20_000,
): Promise<T> => {
  let deadline = Date.now() + timeout
  while (true) {
    let v = await fact()
    if (v) return v
    if (Date.now() >= deadline) throw new Error(`until: timed out on ${label}`)
    await new Promise((go) => setTimeout(go, 10))
  }
}

/** A `launch` (@yaks/spawn `Opts`) that starts nothing: the session's row says
 * it runs, as a started process leaves it. The commands it was given are kept
 * in `started`, and `first` settles with the first of them, for a test whose
 * run is started by a handler nobody awaits. */
export let launching = (): {
  launch: typeof launch
  started: string[][]
  /** the environment each was started in, in the same order */
  envs: Record<string, string>[]
  first: Promise<string[]>
} => {
  let started: string[][] = []
  let envs: Record<string, string>[] = []
  let { promise: first, resolve } = Promise.withResolvers<string[]>()
  return {
    started,
    envs,
    first,
    launch: async (store, spec, o = {}) => {
      envs.push({ ...spec.env })
      let eid = String(o.eid)
      let argv = [spec.command, ...spec.args ?? []]
      await store.apply([{
        entity: { eid },
        process: { pid: 1, command: spec.command },
        exit: null,
      }])
      started.push(argv)
      resolve(argv)
      return { eid, pid: 1, done: new Promise(() => {}), elapsed: () => 0 }
    },
  }
}

/** The person whose machine a {@link space} registers. */
export let ME = { by: 'person-me' }
/** The task a {@link space}'s session holds. */
export let TASK = 'task-1'

/** A space holding a task, and a session (`S1`) asked of `cli` on `name`, a
 * machine `person` registered, as `session_spawn` writes it. */
export let space = async (
  o: { cli?: string; person?: string; name?: string; model?: string } = {},
) => {
  let { cli = 'claude', person = ME.by, name = 'mbp' } = o
  let g = bare([
    { entity: { eid: ME.by }, doc: { title: 'Me' } },
    { entity: { eid: 'person-else' }, doc: { title: 'Else' } },
  ])
  await g.apply(register(person, name, [cli]), { trusted: true })
  let provider = identityEid('provider', [lent(cli, name)])
  await g.apply([
    { entity: { eid: TASK }, task: {}, doc: { title: 'Fix the parser' } },
    { entity: { eid: 'S1' }, session: { operator: false } },
    {
      entity: { eid: 'E1' },
      entry: { session: 'S1' },
      content: { body: 'Work T-1' },
      using: { provider },
    },
    { entity: { eid: TASK }, claim: { session: 'S1' } },
  ], { trusted: true })
  return { g, machine: machineOf(person, name) }
}

/** The line a claude run opens with, naming its thread. */
export let INIT = JSON.stringify({
  type: 'system',
  subtype: 'init',
  session_id: 'thread-1',
})
/** A line of claude saying `text`. */
export let say = (text: string) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text }] },
  })
