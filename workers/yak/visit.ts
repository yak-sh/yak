// Lend visits and attribution the Worker directory, with the kernel’s write authority.
import { type Line } from '@yaks/query'
import type { Ledger } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'

/** The directory as @yaks/visits/visits reads and writes it: every write
 * the kernel's own. */
export let ledgerOf = (env: Pick<Env, 'STORE'>): Ledger => ({
  query: (line, opts) => meta(env).query(line as Line, opts),
  apply: (bundles) => meta(env).apply(bundles, KERNEL),
})
