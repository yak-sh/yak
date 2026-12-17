// The persona an agent file was written from. A file is named for its persona
// (./files.ts), and a session started with it says that name, so the name
// leads back to the persona. Pure graph reads: a browser or Worker may import
// it.

import { and, eq, type Input, list, present } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { PERSONA } from './comp.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] as Comp | undefined) ?? {}
let str = (v: unknown): string => v == null ? '' : String(v)
let eidOf = (b: Bundle): Eid => b.entity.eid
let value = (eids: Eid[]): Input => eids.length == 1 ? eids[0] : list(...eids)

/** A persona's name as its agent file is named.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { slug } from './agent.ts'
 * equal(slug('Head of Security'), 'head-of-security')
 * ```
 */
export let slug = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')

/** The persona an agent file named `agent` was written from (Claude Code's
 * `--agent`, which a hook says as `agent_type`): the one whose file name is
 * its name, any name it was ever keyed by, or its human id, so a session
 * started before a rename still finds its persona. */
export let agentPersona = async (
  g: Graph,
  agent: string,
): Promise<Eid | undefined> => {
  if (!agent || !g.vocab.comp(PERSONA)) return
  let want = slug(agent)
  let personas = await g.storage.read(and(present(PERSONA)))
  let eids = personas.map(eidOf)
  let id = human(g.vocab)
  if (!eids.length) return
  let names = g.vocab.comp('alias') ? await g.get(eids, ['alias']) : []
  let alias = new Map(names.map((b) => [eidOf(b), str(comp(b, 'alias').name)]))
  let own = personas.find((p) => slug(alias.get(eidOf(p)) || id(p)) == want)
  if (own) return eidOf(own)
  if (!g.vocab.comp('key')) return
  let keyed = (await g.storage.read(
    and(eq('key.of', value(eids)), present('alias')),
  ))
    .map((b) => comp(b, 'key'))
    .find((k) => slug(str(k.value)) == want)
  return keyed ? str(keyed.of) as Eid : undefined
}
