// Retained names return under a free name when their old name was reused:
// a key entity holding one (`key{of, value}` with `alias: {}`), and a name kept
// on the entity it names (`alias{name}`, ./named.ts), which returns as a key
// under the free name and leaves the entity's eid as it was.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Restored } from '@yaks/graph/plugin'
import { substitute } from '@yaks/graph/identity'
import { keyed, ofOf, valueOf } from '@yaks/key'
import { ALIAS, aliasEid, nameOf } from './comp.ts'

type Saved = { bundle: Bundle; name: string; of: string; id: string }

export let restored = async (
  graph: Graph,
  bundles: Bundle[],
): Promise<Restored> => {
  let saved: Saved[] = bundles.flatMap((b): Saved[] => {
    let direct = nameOf(b)
    if (direct) {
      return [{ bundle: b, name: direct, of: b.entity.eid, id: b.entity.eid }]
    }
    return b[ALIAS] != null && ofOf(b) && valueOf(b)
      ? [{ bundle: b, name: valueOf(b)!, of: ofOf(b)!, id: b.entity.eid }]
      : []
  })
  let reserved = new Map(saved.map((s) => [s.name, s.id]))
  let moved = new Map<string, string>()
  let names = new Map<string, string>()
  let renamed = new Map<Bundle, string>()
  let notices: string[] = []
  for (let s of saved) {
    let was = s.name, name = was
    for (let n = 2;; n++) {
      let owner = (await graph.address([name])).get(name)
      let planned = reserved.get(name)
      if ((!owner || owner == s.of) && (!planned || planned == s.id)) break
      name = `${was}-${n}`
    }
    reserved.set(name, s.id)
    if (name == was) continue
    if (nameOf(s.bundle)) renamed.set(s.bundle, name)
    else {
      let eid = aliasEid(name)
      moved.set(s.id, eid)
      names.set(eid, name)
    }
    notices.push(
      `Alias ${JSON.stringify(was)} was taken; restored as ${
        JSON.stringify(name)
      }.`,
    )
  }
  return {
    bundles: substitute(bundles, graph.vocab, moved).flatMap(
      (b, i): Bundle[] => {
        let fresh = renamed.get(bundles[i])
        if (fresh) {
          let { [ALIAS]: _, ...rest } = b
          return [rest as Bundle, keyed(ALIAS, b.entity.eid, fresh)]
        }
        let name = names.get(b.entity.eid)
        return name
          ? [{
            ...b,
            entity: { eid: b.entity.eid },
            key: { ...(b.key as Comp), value: name },
          }]
          : [b]
      },
    ),
    notices,
  }
}
