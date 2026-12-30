// app_test: run an app's own tests over a draft or its live files. The host
// lends the runner, which gives them a private branch of the app's store.
import type { Comp } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { clock } from '@yaks/workerd/timing'
import { type Ran, ranSaid, testPaths } from './app-tests.ts'
import type { Answer, AppWork } from './app-tools.ts'
import { configured, sourceOf } from '@yaks/store/app-worker-config'
import type { Reach } from '@yaks/platform/tool-reach'
import {
  anew,
  type Draft,
  drafting,
  draftsOf,
  NEW,
  selecting,
} from './written.ts'
import type { Releasing } from './app-release.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'

/** Run `suite` over the files `draft` holds: a draft's, or the live ones. */
export let ranOver = async (
  tests: NonNullable<Releasing['tests']>,
  space: Space,
  app: App,
  who: Who,
  draft: Pick<Draft, 'of' | 'root' | 'files' | 'view'>,
  suite: string[],
): Promise<Ran> => {
  let paths = Object.keys(draft.files)
  let read = (path: string) => draft.view.read(`${draft.root}/${path}`)
  let { config, refused } = await configured(read)
  if (refused.length) throw refuse('arguments', refused.join('\n'))
  let main = sourceOf(config, (path) => paths.includes(path))
  return await tests.run(
    space,
    app,
    who,
    {
      paths,
      read,
      words: !!draft.of,
      ...paths.includes(main) ? { worker: { main, vars: config.vars } } : {},
    },
    suite,
    config.compatibility_flags,
  )
}

/** Run the tests of an app's draft, or of its live files. */
export let tested = async (
  reach: Pick<Reach, 'app'>,
  { making }: Pick<AppWork, 'making'>,
  args: Comp,
): Promise<Answer> => {
  let lent = await making.release()
  if (!lent.tests) {
    throw refuse('unavailable', 'The app test runner is unavailable')
  }
  let c = lent.clock ?? clock()
  let { space, app, who } = await c.time(
    'inApp',
    () => reach.app(args, true),
  )
  let target = typeof args.draft == 'string' ? anew(args.draft) : undefined
  // The serving build is read while the directory picks the draft
  // (written.ts `drafting`), as app_files reads it.
  let draft = await c.time('draft', () =>
    drafting(
      lent.raw,
      lent.directory,
      app,
      draftsOf(lent.directory, app).then((drafts) =>
        selecting(lent.directory, app, drafts, who, target)
      ),
    ))
  let paths = Object.keys(draft.files)
  let asked = args.paths as string[] | undefined
  let suite = testPaths(paths, asked)
  let missing = asked?.filter((path) => !suite.includes(path))
  let list = () =>
    commandRef('app_files', {
      space: space.slug,
      app: app.slug,
      op: 'list',
      draft: draft.of?.eid ?? NEW,
    })
  let empty = () =>
    refusalWords(
      'The selected files contain no app tests. List the app files with ',
      list(),
      '. Tests kept only in a source repository run there, not here.',
    )
  if (missing?.length) {
    let available = testPaths(paths)
    let [shown, more] = [available.slice(0, 12), available.length - 12]
    throw new CallError(
      'missing',
      `No test file at ${missing.join(', ')}`,
      available.length
        ? refusalWords(
          `Available test paths: ${shown.join(', ')}`,
          ...(more > 0 ? [` (and ${more} more; list with `, list(), ')'] : []),
          '. Omit paths to run them all, or pass only the files you want.',
        )
        : empty(),
    )
  }
  if (!suite.length) {
    return {
      text: `No tests ran. ${empty().text}`,
      value: { tests: [], passed: 0, failed: 0 },
      space,
    }
  }
  let run = await ranOver(lent.tests, space, app, who, draft, suite)
  let { tests, passed, failed } = run
  return { text: ranSaid(run), value: { tests, passed, failed }, space }
}
