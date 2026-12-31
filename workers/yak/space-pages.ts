// What a space's Settings, Domains and Trash pages draw and write
// (@yaks/directory/space-page-rows), over this Worker's domains, tools, stores
// and sign-in.
import * as pages from '@yaks/directory/space-page-rows'
import { domainsAt } from './domains.ts'
import type { Env } from './env.ts'
import { untrash } from './erase.ts'
import { logoed } from './logo.ts'
import { restoredNumber } from './number-trash.ts'
import { personRows } from './side.ts'
import { call } from './tools.ts'

// It inherits its settings, as `domainsAt` does and for the same reason.
let pagesAt = (env: Env): pages.SpacePagesHost =>
  Object.assign(
    Object.create(domainsAt(env)),
    {
      personRows: (dir, person, line) => personRows(dir, person, line, env),
      tool: (dir, person, name, args) => call({ env, dir, person }, name, args),
      untrash: (...asked) => untrash(env, ...asked),
      restoredNumber: (...asked) => restoredNumber(env, ...asked),
      unlogoed: (dir, space, headers) => logoed(env, dir, space, null, headers),
      choose: async (...asked) =>
        (await import('./identity.ts')).choose(env, ...asked),
    } satisfies Partial<pages.SpacePagesHost>,
  )

let at = <A extends unknown[], R>(
  run: (host: pages.SpacePagesHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R => run(pagesAt(env), ...args)

export let spaceRows = at(pages.spaceRows)
export let spaceHeld = at(pages.spaceHeld)
export let suggestedRows = at(pages.suggestedRows)
export let accountDomainRows = at(pages.accountDomainRows)
export let offersFor = at(pages.offersFor)
export let pageTool = at(pages.pageTool)
export let spaceApply = (
  bundles: Parameters<typeof pages.spaceApply>[0],
  env: Env,
  ...rest: Parameters<typeof pages.spaceApply> extends
    [unknown, unknown, ...infer R] ? R : never
) => pages.spaceApply(bundles, pagesAt(env), ...rest)
