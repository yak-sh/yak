/**
 * Who is acting, what they are responsible for, and the instructions they run
 * with. A `person` is a human being the graph knows by name; a `persona` is a
 * set of instructions an agent runs with, held in the `doc` body on the same
 * entity; and a `role` is what an agent running one is responsible for, and
 * whether it runs in this process or another. When a role next runs is a
 * `@yaks/wake` wake pointing at it, where it works is a `@yaks/git` worktree,
 * and what it last decided is `@yaks/kernel`'s `decided` — the role keeps no
 * second copy of any of them.
 *
 * Besides those components, this package renders one document. A persona has
 * edges to the documents it includes in full (`contains`) and the documents it
 * only mentions by id (`reads`); {@link wear} reads them out of a storage and
 * {@link voice} renders the set as markdown — the text an agent is given at
 * the top of its context.
 *
 * ```ts ignore
 * import { voice, wear } from '@yaks/persona'
 *
 * let worn = await wear(storage, vocab)('N-1')
 * if (worn) console.log(voice(vocab)(worn))
 * ```
 *
 * It returns text. Where that text goes — a file, a repo, the system prompt
 * of a spawned agent — is the caller's decision. {@link owed} is what a
 * harness asks before it starts an agent: the persona the agent's checkout
 * carries, or the one {@link common} to the work it is on, unless an
 * instruction file its provider reads there already says it. One caller ships beside it
 * and stays out of this entry point, because it writes files: each project's
 * personas in its checkout, `persona_sync` in `./tools` and kept current by
 * `./effects`.
 *
 * @module
 */

export { PERSON, PERSONA, personaDoc, SKILL } from './comp.ts'
export {
  NAMED,
  PART,
  type Printed,
  printed,
  type Said,
  voice,
  type Worn,
} from './voice.ts'
export {
  beside,
  CONTAINS,
  fold,
  offer,
  QUERY,
  READS,
  type Reads,
  served,
  TOOL,
  wear,
  wearLayers,
} from './worn.ts'
export { christened, given, LONGEST, named, NAMES, pick } from './name.ts'
export { agentPersona } from './agent.ts'
export {
  type As,
  carried,
  common,
  type Owed,
  owed,
  unsaid,
  wearing,
} from './owed.ts'
export { kept, shipped } from './shipped.ts'
