/**
 * Who is acting and with what instructions. A `person` is a human being the
 * graph knows by name; a `persona` is a set of instructions an agent runs
 * with, held in the `doc` body on the same entity; and a `skill` is a set of
 * instructions an agent loads on demand.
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
  bodyIn,
  changed,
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
  holdings,
  listed,
  offer,
  QUERY,
  READS,
  type Reads,
  REQUIRES,
  served,
  TOOL,
  TOPIC,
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
