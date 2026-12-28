import type { Env } from './env.ts'
import { platform as inMemory } from './testing.ts'
import { SECRET } from '../../packages/identity/testing.ts'
export { seeded, visit } from './serving-data-probe.ts'

/** The platform in memory, with `vars` beside its own. */
export let platform = (vars: Partial<Env> = {}) => inMemory(SECRET, vars)
