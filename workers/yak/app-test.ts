// Bind app tests to the deploy compiler and one private branch of the app's
// store. The Dynamic Worker gets the branch's query and apply operations.
import type { Ran, Source } from '@yaks/release/app-tests'
import { type Evaluate, HOSTED_LIMITS } from '@yaks/code-mode'
import { mint } from '@yaks/graph'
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
} from '@yaks/release/app-tests'
import { caught } from '@yaks/workerd/defects'
import { noted } from './unseen.ts'
import { RAN } from '@yaks/operator/operator-timing'
import { CallError } from '@yaks/tools/errors'
import { appStore } from './directory.ts'
import { compileEntry } from './esbuild.ts'
import { branches, branchWords } from './preview.ts'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { type Ctx } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { App, Space } from '@yaks/platform/directory-types'
import { clock } from '@yaks/workerd/timing'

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

// A refusal of the app's own code, which fails its suite and lets the rest
// run, not one of the platform's or a limit, which ends the call.
let failing = (error: unknown) =>
  error instanceof CallError && error.code != 'limit'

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
          evaluate(
            modules,
            {
              ...bridge as Omit<Parameters<Evaluate>[1], 'prepare'>,
              prepare: (work) => work(),
            },
            signal,
            {
              bill: { space, person: ctx.person, call: mint() },
              isolated: true,
            },
          )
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
      {
        env: ctx.env,
        space,
        app,
        request: ctx.memberRequest,
        entrypoint: 'tests',
      },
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
