// Bind app tests to the deploy compiler and one private branch of the app's
// store. The Dynamic Worker gets the branch's query and apply operations.
import { type Evaluate, HOSTED_LIMITS } from '@yaks/code-mode'
import { mint } from '@yaks/graph'
import { eq, stringify } from '@yaks/query'
import {
  type Answered,
  ENTRY,
  failedSaid,
  gateSaid,
  landedSaid,
  type OnFail,
  passing,
  ranSaid,
  ratcheted,
  type Run,
  runSuite,
  slowerSaid,
  testPaths,
} from '@yaks/platform/app-tests'
import { caught } from '@yaks/workerd/defects'
import { noted } from './unseen.ts'
import { RAN } from '@yaks/platform/operator-timing'
import { CallError } from '@yaks/tools/errors'
import { appStore } from './directory.ts'
import { compileEntry } from './esbuild.ts'
import { r2RawObjects } from './lib/objects.ts'
import { branches, branchWords } from './preview.ts'
import { vouched, type Who } from './session.ts'
import { APP, type Ctx, inApp, runOf, SPACE } from './tool.ts'
import { refuse, str } from '@yaks/tools/arguments'
import type { Row } from './tool-words.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { anew, drafting, draftsOf, selecting } from './written.ts'
import { configured } from './deploy_worker.ts'
import { clock } from './timing.ts'

// The read that warms a branch before its tests: one entity sought by an eid
// no row holds, which reads the store's words and schema and no row. Any
// entity (`.entity .limit=1`) is a scan where its reader may see none:
// PrintBound's test branch screened 113,403 rows to answer nothing (bug
// 1320bf32).
let warm = () => stringify(eq('entity.eid', mint()))

// A count the store's answer carries in a header (graph.ts `countedAnswer`).
let counted = (response: Response, name: string) =>
  Number(response.headers.get(name)) || 0

// A test's call to the branch: a query or bundles, answered as the Worker
// reads a tool's answer, with the statements and rows the store counted.
let callOn = (
  store: ReturnType<typeof appStore>,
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
    ) => (console.log(
      'CALL',
      name,
      q,
      response.headers.get('x-yak-stmts'),
      response.headers.get('x-yak-rows'),
      response.headers.get('x-yak-hops'),
    ),
      {
        statements: counted(response, 'x-yak-stmts'),
        rows: counted(response, 'x-yak-rows'),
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

// A refusal of the app's own code, which fails its suite and lets the rest
// run, not one of the platform's or a limit, which ends the call.
let failing = (error: unknown) =>
  error instanceof CallError && error.code != 'limit'

/** An app's files as a run reads them: their paths, a reader, and whether
 * their words are a draft's rather than the serving release's, which the
 * branch then takes. */
export type Source = {
  paths: string[]
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>
  words: boolean
}

/** A suite of `app`'s tests run over `source`: compiled once, each file in
 * its own isolated Worker, all at once, on one branch of its store. `ms` is
 * the run's wall time as the kernel saw it, outside every Worker. */
export let suiteRan = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  source: Source,
  suite: string[],
  flags?: string[],
): Promise<Run & { ms: number }> => {
  let evaluate = ctx.env.CODE_MODE
  if (!evaluate) {
    throw refuse('unavailable', 'The app test runner is unavailable')
  }
  let c = ctx.clock ?? clock()
  let signal = AbortSignal.timeout(HOSTED_LIMITS.wallMs)
  let began = Date.now()
  let { paths, read } = source
  let fork = branches(ctx.env, space, app)
  try {
    let run = await runSuite(suite, {
      compile: async (entry) =>
        (await c.time('compile', () =>
          compileEntry(ctx, space, app, {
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
            let store = appStore(ctx.env.STORE, space, { ...app, branch })
            if (source.words) {
              await branchWords(ctx.env, space, app, store, who, paths, read)
            }
            let call = callOn(store, vouched(who), signal)
            // What a branch's first read costs (its schema read, the
            // isolate's first look at its words) varies with what the
            // isolate already did, so it is spent here, counted for nobody.
            await call('query', JSON.stringify({ q: warm() }))
            return { call, drop }
          } catch (error) {
            await drop()
            throw error
          }
        }),
      // The app's own test code running, as sandbox_shell's command is: its
      // time is the app's doing, so the call's budget leaves it out.
      run: (modules, bridge) =>
        c.sum(RAN)(() =>
          evaluate(modules, bridge as Parameters<Evaluate>[1], signal, {
            bill: { space, person: ctx.person, call: mint() },
            isolated: true,
          })
        ),
      fatal: (error) => signal.aborted || !failing(error),
      doing: (path) => ctx.doing?.(`running ${path}`),
    })
    return { ...run, ms: Date.now() - began }
  } catch (error) {
    if (signal.aborted) {
      throw refuse('limit', 'The app test run exceeded two minutes')
    }
    throw error
  }
}

/** A release's tests as its deploy runs them: `skip` releases without
 * waiting on a gate or a rollback (app_deploy `skip_gate`). */
export type Tests = { skip: boolean }

type Ran = Run & { ms: number }

/** A gate: the release goes on only once its tests have passed. */
export let gated = async (testing: Promise<Ran>, version: number) => {
  let run: Ran
  try {
    run = await testing
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    throw refuse(
      error.code,
      `v${version} was not released: its tests could not run (` +
        `${error.message}), and this app's tests gate its deploys. ` +
        'app_deploy skip_gate: true releases it without them, for a hotfix.',
    )
  }
  if (run.failed) throw refuse('conflict', gateSaid(version, run))
}

/** What a deploy does once its release is live and its tests have run:
 * keeps what they found on its deploy row and each test's best on the app,
 * puts the version before back where the app asks a failure to, and
 * reports a failure, or a test past its best, as the app's own error, which
 * starts its space's Operator (unseen.ts `noted`). Answers the lines the
 * deploy says. */
export let testsLanded = async (
  ctx: Ctx,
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
    noted(
      { request: 'app_deploy tests', version, message, stack, mirror: false },
      { env: ctx.env, space, app, entrypoint: 'tests' },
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
  let deploy = await ctx.dir.deployAt(app, version)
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
  if (entities.length) await ctx.dir.apply({ entities }, vouched(who))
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

export let appTest: Row = {
  name: 'app_test',
  destructive: false,
  role: 'editor',
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      draft: str('An open draft id. Omit to use app_files draft selection.'),
      paths: {
        type: 'array',
        items: { type: 'string' },
        description:
          'App-relative test file paths. Omit to run all test files.',
      },
    },
    required: ['app'],
  },
  outlasts: (args, ctx) => ({
    key: runOf(args, ctx),
    progress: 'The app tests are still running.',
  }),
  run: async (ctx, args) => {
    if (!ctx.env.CODE_MODE) {
      throw refuse('unavailable', 'The app test runner is unavailable')
    }
    let c = ctx.clock ?? clock()
    let { space, app, who } = await c.time(
      'inApp',
      () => inApp(ctx, args, true),
    )
    let target = typeof args.draft == 'string' ? anew(args.draft) : undefined
    // The serving build is read while the directory picks the draft
    // (written.ts `drafting`), as app_files reads it.
    let draft = await c.time('draft', () =>
      drafting(
        r2RawObjects(ctx.env.BLOBS),
        ctx.dir,
        app,
        draftsOf(ctx.dir, app).then((drafts) =>
          selecting(ctx.dir, app, drafts, who, target)
        ),
      ))
    let paths = Object.keys(draft.files)
    let asked = args.paths as string[] | undefined
    let suite = testPaths(paths, asked)
    let missing = asked?.filter((path) => !suite.includes(path))
    if (missing?.length) {
      throw refuse('missing', `No test file at ${missing.join(', ')}`)
    }
    if (!suite.length) throw refuse('missing', 'The app has no test files')
    let read = (path: string) => draft.view.read(`${draft.root}/${path}`)
    let { config, refused } = await configured(read)
    if (refused.length) throw refuse('arguments', refused.join('\n'))
    let run = await suiteRan(
      ctx,
      space,
      app,
      who,
      { paths, read, words: !!draft.of },
      suite,
      config.compatibility_flags,
    )
    let { tests, passed, failed } = run
    return { text: ranSaid(run), value: { tests, passed, failed }, space }
  },
}
