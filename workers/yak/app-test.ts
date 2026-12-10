// Bind app tests to the deploy compiler and one private branch of the app's
// store. The Dynamic Worker gets the branch's query and apply operations.
import { type Evaluate, HOSTED_LIMITS } from '@yaks/code-mode'
import { mint } from '@yaks/graph'
import {
  testPaths,
  testProgram,
  type TestResult,
} from '@yaks/platform/app-tests'
import { RAN } from '@yaks/platform/operator-timing'
import { CallError } from '@yaks/tools/errors'
import { appStore } from './directory.ts'
import { compileEntry } from './esbuild.ts'
import { r2RawObjects } from './lib/objects.ts'
import { branches, branchWords } from './preview.ts'
import { vouched } from './session.ts'
import { APP, inApp, runOf, SPACE } from './tool.ts'
import { refuse, str } from '@yaks/tools/arguments'
import type { Row } from './tool-words.ts'
import { anew, drafting, draftsOf, selecting } from './written.ts'
import { configured } from './deploy_worker.ts'
import { clock } from './timing.ts'

let bridgeFor = (
  store: ReturnType<typeof appStore>,
  headers: Record<string, string>,
  signal: AbortSignal,
): Parameters<Evaluate>[1] => ({
  read: () =>
    Promise.reject(
      refuse('arguments', 'app_test supplies store.query and store.apply'),
    ),
  call: async (set, name, json) => {
    signal.throwIfAborted()
    if (
      set != 'store' || !['query', 'apply'].includes(name) ||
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
    let path = name == 'query'
      ? '/query?' + new URLSearchParams({ q })
      : '/apply'
    return await store.consume(
      path,
      async (response) => {
        if (response.ok) {
          return {
            content: [],
            structuredContent: { result: await response.json() },
          }
        }
        let text = await response.text()
        return { content: [{ type: 'text', text }], isError: true }
      },
      init,
      headers,
    )
  },
})

// A suite compiled, or the refusal that is its failing test.
type Built = { module: { code: string } } | { error: unknown }

// A refusal of the app's own code, which fails its suite and lets the rest
// run, not one of the platform's or a limit, which ends the call.
let failing = (error: unknown) =>
  error instanceof CallError && error.code != 'limit'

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
    let evaluate = ctx.env.CODE_MODE
    if (!evaluate) {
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
    let signal = AbortSignal.timeout(HOSTED_LIMITS.wallMs)
    // The branch the tests write on and the suites they run need nothing of
    // each other, so the store makes the branch and takes the draft's words
    // while the compiler builds the suites, one after another as a deploy's
    // are, so the compiler's stage is time it alone spent.
    let fork = branches(ctx.env, space, app)
    let made = fork.make()
    let ready = c.time('branch', async () => {
      let store = appStore(ctx.env.STORE, space, { ...app, branch: await made })
      if (draft.of) {
        await branchWords(ctx.env, space, app, store, who, paths, read)
      }
      return store
    })
    ready.catch(() => {})
    let built = (async () => {
      let modules: Built[] = []
      for (let path of suite) {
        let module = await compileEntry(ctx, space, app, {
          paths,
          read,
          main: path,
          flags: config.compatibility_flags,
        }).then((module) => ({ module }), (error: unknown) => ({ error }))
        modules.push(module)
        if ('error' in module && !failing(module.error)) break
        if (signal.aborted) break
      }
      return modules
    })()
    let tests: TestResult[] = []
    try {
      let bridge = bridgeFor(await ready, vouched(who), signal)
      let modules = await built
      for (let [i, path] of suite.entries()) {
        ctx.doing?.(`running ${path}`)
        try {
          signal.throwIfAborted()
          let module = modules[i]
          if (!module) break
          if ('error' in module) throw module.error
          // The app's own test code running, as sandbox_shell's command is:
          // its time is the app's doing, so the call's budget leaves it out.
          let result = await c.sum(RAN)(() =>
            evaluate(
              {
                'script.js': testProgram(path, 'test.js'),
                'test.js': module.module.code,
              },
              bridge,
              signal,
              {
                bill: { space, person: ctx.person, call: mint() },
                isolated: true,
              },
            )
          )
          tests.push(...JSON.parse(result) as TestResult[])
        } catch (error) {
          if (signal.aborted) {
            throw refuse('limit', 'The app test run exceeded two minutes')
          }
          if (!failing(error)) throw error
          tests.push({ path, name: path, error: (error as Error).message })
        }
      }
    } finally {
      // A compile still running when a refusal leaves counts its seconds.
      await built
      let branch = await made.catch(() => undefined)
      if (branch != null) await fork.drop(branch)
    }
    let failed = tests.filter((test) => test.error).length
    return {
      text: [
        `${tests.length - failed} passed, ${failed} failed.`,
        ...tests.map(({ path, name, error }) =>
          error ? `Fail ${path} / ${name}\n${error}` : `Pass ${path} / ${name}`
        ),
      ].join('\n'),
      value: { tests, passed: tests.length - failed, failed },
      space,
    }
  },
}
