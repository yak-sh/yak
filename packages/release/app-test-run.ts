// An app's tests over the deploy compiler and one private branch of the app's
// store. The Dynamic Worker gets the branch's query and apply operations.
import type { Ran, Source } from './app-tests.ts'
import { mint } from '@yaks/graph'
import { HOSTED_LIMITS, type Result } from '@yaks/code-mode'
import type { Door } from '@yaks/durable-object/door'
import type { Directory } from '@yaks/directory/directory'
import { branchCosts } from '@yaks/store/door'
import {
  type Answered,
  ENTRY,
  failedSaid,
  landedSaid,
  type OnFail,
  passing,
  ranSaid,
  ratcheted,
  type Run,
  runSuite,
  slowerSaid,
} from './app-tests.ts'
import { caught } from '@yaks/workerd/defects'
import { CallError } from '@yaks/tools/errors'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Branches } from './written.ts'
import { refuse } from '@yaks/tools/arguments'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Clock, clock } from '@yaks/workerd/timing'
import type { Blobs } from '@yaks/blob'
import { commandsOf } from '@yaks/connector/app-commands'
import { type Host, mailFrom } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { declares, graphOver } from '@yaks/store/store-graph'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { read as parsed } from '@yaks/yaml'
import { commandRows, counting, trying } from './app-test-draft.ts'

/** What a host lends an app's tests, as the caller running them. */
export type Testing = {
  clock?: Clock
  readonly directory: Directory
  /** the deployment's addresses, which an app's worker and mailbox are at */
  host: Host
  /** an app's words composed with the platform's, as its store speaks them */
  vocabOf: (manifest: VocabDoc) => Vocab
  /** the bytes the live app's uploads name, which a run only reads */
  uploads: (space: Space, app: App) => Pick<Blobs, 'has' | 'get'>
  store: (space: Space, app: App & { branch?: number }) => Door
  /** the private branches of an app's store a run takes and drops */
  branches: (space: Space, app: App) => Branches
  /** set a branch's vocabulary from the files under test */
  branchWords: (
    space: Space,
    app: App,
    store: Door,
    who: Who,
    keys: string[],
    read: Source['read'],
  ) => Promise<void>
  compile: (
    space: Space,
    app: App,
    entry: Omit<Source, 'words'> & { main: string; flags?: string[] },
  ) => Promise<{ code: string }>
  /** run modules in an isolated Worker billed to the space, none on a host
   * that has none */
  evaluate?: (
    space: Space,
    modules: Record<string, string>,
    bridge: {
      call(set: string, name: string, args: string): Promise<Result>
      read(id: string): Promise<unknown>
    },
    signal: AbortSignal,
    /** the run each file's Worker is part of, and what it is in words */
    part: { run: string; label: string },
  ) => Promise<string>
  /** time the app's own code running, which the call's budget leaves out */
  ran: <T>(work: () => Promise<T>) => Promise<T>
  doing?: (step: string) => void
  /** report a failure as the app's own error */
  noted: (
    space: Space,
    app: App,
    failure: {
      request: string
      version: number
      message: string
      stack?: string
    },
  ) => Promise<unknown>
}

/** What a run alone needs of its host: no directory, nor a tracker, which
 * only a deploy's tests are recorded in. */
export type Trial = Omit<Testing, 'directory' | 'noted'>

// A test's call to the branch: a query or bundles, answered as the Worker
// reads a tool's answer, with the statements and rows the store counted.
let storeCall = (
  store: Door,
  headers: Record<string, string>,
  signal: AbortSignal,
) =>
async (name: string, json: string): Promise<Answered> => {
  signal.throwIfAborted()
  if (
    !['query', 'apply'].includes(name) ||
    json.length > HOSTED_LIMITS.scriptBytes
  ) {
    throw refuse(
      'arguments',
      'A test store call takes a query or bundles up to 64 KiB',
    )
  }
  let { q, entities } = JSON.parse(json)
  let init = name == 'apply'
    ? { method: 'POST', body: JSON.stringify(entities), signal }
    : { signal }
  if (name == 'query' && typeof q != 'string') {
    throw refuse('arguments', 'store.query takes a query string')
  }
  let path = name == 'query' ? '/query?' + new URLSearchParams({ q }) : '/apply'
  return await store.consume(
    path,
    async (
      response,
    ) => ({
      ...branchCosts(response),
      answer: response.ok
        ? {
          content: [],
          structuredContent: { result: await response.json() },
        }
        : {
          content: [{ type: 'text', text: await response.text() }],
          isError: true,
        },
    }),
    init,
    headers,
  )
}

let vocabFile = (paths: string[]) =>
  paths.includes('vocab.yml') ? 'vocab.yml' : 'vocab.json'

// Every call a test file may make: its store's, as the caller running the
// tests, and its app's, as the people it makes up (./app-test-draft.ts). The
// commands its files declare get their rows first, as a release writes them.
let callOn = async (
  host: Trial,
  space: Space,
  app: App,
  store: Door,
  who: Who,
  { paths, read }: Source,
  signal: AbortSignal,
) => {
  let file = vocabFile(paths)
  let manifest = JSON.parse(await declares(store, '/vocab')) as VocabDoc
  let vocab = host.vocabOf(manifest)
  let source = await read(file)
  let tools = commandsOf(
    source ? parsed(new TextDecoder().decode(source), file) : {},
    manifest,
    `${space.slug}/${app.slug}`,
    vocab.all,
    file,
  )
  let door = counting(store)
  let graph = graphOver(metaOf(store, KERNEL))
  let rows = commandRows(tools)
  let held = new Set(
    (await graph.get(rows.map((b) => b.entity.eid)))
      .flatMap((b) => b.tool ? [b.entity.eid] : []),
  )
  let missing = rows.filter((b) => !held.has(b.entity.eid))
  if (missing.length) await graph.apply(missing)
  let acts = trying({
    space,
    app,
    store: door,
    host: host.host,
    manifest,
    vocab,
    tools,
    read,
    live: host.uploads(space, app),
    address: mailFrom(space.slug, app.home ? null : app.slug, host.host),
  })
  let query = storeCall(store, vouched(who), signal)
  return async (name: string, json: string): Promise<Answered> => {
    if (!Object.hasOwn(acts, name)) return await query(name, json)
    signal.throwIfAborted()
    if (json.length > HOSTED_LIMITS.systemBytes) {
      throw refuse('arguments', 'A test sends at most 32 MiB in one call')
    }
    let before = door.spent()
    let result = await acts[name](JSON.parse(json))
    let after = door.spent()
    return {
      statements: after.statements - before.statements,
      rows: after.rows - before.rows,
      answer: { content: [], structuredContent: { result } },
    }
  }
}

// A refusal of the app's own code, which fails its suite and lets the rest
// run, not one of the platform's or a limit, which ends the call.
let failing = (error: unknown) =>
  error instanceof CallError && error.code != 'limit'

/** A suite of `app`'s tests run over `source`: compiled once, each file in
 * its own isolated Worker, a few at a time, on a branch of its store. `ms` is
 * the run's wall time as the kernel saw it, outside every Worker. */
export let suiteRan = async (
  host: Trial,
  space: Space,
  app: App,
  who: Who,
  source: Source,
  suite: string[],
  flags?: string[],
): Promise<Run & { ms: number }> => {
  let { evaluate } = host
  if (!evaluate) {
    throw refuse('unavailable', 'The app test runner is unavailable')
  }
  let c = host.clock ?? clock()
  let signal = AbortSignal.timeout(HOSTED_LIMITS.wallMs)
  let began = Date.now()
  let { paths, read } = source
  let fork = host.branches(space, app)
  let part = { run: mint(), label: `tests of ${app.slug}` }
  try {
    let run = await runSuite(suite, {
      compile: async (entry) =>
        (await c.time('compile', () =>
          host.compile(space, app, {
            paths: [...paths, ENTRY],
            read: (path) =>
              path == ENTRY
                ? Promise.resolve(new TextEncoder().encode(entry))
                : read(path),
            main: ENTRY,
            flags,
          }))).code,
      branch: () =>
        c.time('branch', async () => {
          let branch = await fork.make()
          let drop = () => fork.drop(branch)
          try {
            let store = host.store(space, { ...app, branch })
            if (source.words) {
              await host.branchWords(space, app, store, who, paths, read)
            }
            let call = await callOn(
              host,
              space,
              { ...app, branch },
              store,
              who,
              source,
              signal,
            )
            return { call, drop }
          } catch (error) {
            await drop()
            throw error
          }
        }),
      // The app's own test code running, as sandbox_shell's command is: its
      // time is the app's doing, so the call's budget leaves it out.
      run: (modules, bridge) =>
        host.ran(() =>
          evaluate(
            space,
            modules,
            bridge as Parameters<typeof evaluate>[2],
            signal,
            part,
          )
        ),
      fatal: (error) => signal.aborted || !failing(error),
      doing: (path) => host.doing?.(`running ${path}`),
    }, source.worker)
    return { ...run, ms: Date.now() - began }
  } catch (error) {
    if (signal.aborted) {
      throw refuse('limit', 'The app test run exceeded two minutes')
    }
    throw error
  }
}

/** What a deploy does once its release is live and its tests have run:
 * keeps what they found on its deploy row and each test's best on the app,
 * puts the version before back where the app asks a failure to, and
 * reports a failure, or a test past its best, as the app's own error, which
 * starts its space's Operator (@yaks/tracker/app-breaks). Answers the lines the
 * deploy says. */
export let testsLanded = async (
  host: Testing,
  space: Space,
  app: App,
  who: Who,
  version: number,
  testing: Promise<Ran>,
  { fail, skip, back }: {
    fail: OnFail
    skip: boolean
    /** puts the version before back (app_rollback) */
    back: () => Promise<{ text: string }>
  },
): Promise<string> => {
  let report = (message: string, stack?: string) =>
    host.noted(
      space,
      app,
      { request: 'app_deploy tests', version, message, stack },
    ).catch((e) => caught(e, { request: 'app tests report', app: app.slug }))
  let run: Ran
  try {
    run = await testing
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    await report(`v${version}'s tests could not run: ${error.message}`)
    return `
tests could not run: ${error.message}`
  }
  let skipped = skip && fail != 'report'
  let rolled = fail == 'rollback' && !skipped && run.failed > 0
  let said = landedSaid(run, skipped)
  if (rolled) {
    said += await back().then(
      ({ text }) => `
rolled back, as this app asks of a failure: ${text}`,
      (e) => `
the rollback this app asks of a failure did not go through: ${
        (e as Error).message
      }`,
    )
  }
  // A release still live holds its tests to their bests, and moves them.
  let ratchet = rolled ? null : ratcheted(app.testing?.best ?? {}, passing(run))
  let deploy = await host.directory.deployAt(app, version)
  let entities = [
    ...deploy
      ? [{
        entity: { eid: deploy.eid },
        tested: {
          passed: run.passed,
          failed: run.failed,
          ms: run.ms,
          statements: run.statements,
          rows: run.rows,
          ...skipped ? { skipped: true } : {},
        },
      }]
      : [],
    ...ratchet &&
        JSON.stringify(ratchet.best) != JSON.stringify(app.testing?.best ?? {})
      ? [{ entity: { eid: app.eid }, testing: { best: ratchet.best } }]
      : [],
  ]
  if (entities.length) await host.directory.apply({ entities }, vouched(who))
  if (run.failed) {
    await report(
      failedSaid(run) + (rolled ? `; v${version} was rolled back` : ''),
      ranSaid(run),
    )
  }
  for (let slow of ratchet?.slower ?? []) {
    let message = slowerSaid(version, slow)
    await report(message)
    said += `
${message}`
  }
  return said
}
