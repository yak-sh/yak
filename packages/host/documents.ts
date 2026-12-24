// The plugins' declarations, plus the components a tool call is recorded in
// where no plugin declared them. Declaring one component twice is an error
// (@yaks/vocab), and rightly — two definitions of one component is not
// something to guess about — so what is added here is only the difference,
// never a second copy.
import { description as toolsAbout, toolsDoc } from '@yaks/tools/vocab'
import { docs as machineDocs } from '@yaks/machine/vocab'
import { docs as fileDocs } from '@yaks/file/vocab'
import { gitDoc } from '@yaks/git/vocab'
import { idOf } from '@yaks/vocab'
import { narrow, type VocabDoc } from '@yaks/vocab/runtime'

/** Select definitions without changing their schemas or document metadata.
 * Every name must exist: a misspelled selection must not silently lose words.
 * A kind a document declares of another document's component is kept with it
 * (@yaks/vocab `narrow`), since no pick of this plugin's words names it. */
export let selected = (
  docs: VocabDoc[],
  names: string[] | undefined,
  plugin: string,
): VocabDoc[] => {
  if (!names) return docs
  let known = new Set(docs.flatMap((d) => Object.keys(d.$defs ?? {})))
  for (let name of names) {
    if (!known.has(name)) {
      throw new Error(`${plugin} declares no word '${name}'`)
    }
  }
  let wanted = new Set(names)
  return docs.map((d) => narrow(d, (name) => wanted.has(name)))
    .filter((d) => Object.keys(d.$defs!).length || d.kinds)
}

/** What a config's entry takes of a vocabulary facet: the words it names, from
 * every document, or each of `docs` where it names none. */
export let entered = (
  facet: { docs?: VocabDoc[]; named?: VocabDoc[] } | null | undefined,
  names: string[] | undefined,
  plugin: string,
): VocabDoc[] =>
  names
    ? selected([...facet?.docs ?? [], ...facet?.named ?? []], names, plugin)
    : facet?.docs ?? []

/** A graph's own component declarations replace the plugins' declarations
 * and extensions of those components. Its extensions still add to plugins. */
export let beneath = (docs: VocabDoc[], own: VocabDoc[]): VocabDoc[] => {
  let mine = new Map(
    own.flatMap((d) =>
      Object.entries(d.$defs ?? {}).filter(([, s]) =>
        s.component === true && s.extends !== true
      ).map(([name, schema]) => [name, { doc: d, schema }] as const)
    ),
  )
  let replaced = new Set<string>()
  return docs.map((d) =>
    narrow(d, (name) => {
      let s = d.$defs![name]
      let local = mine.get(name)
      if (!local || s.component !== true) return true
      let here = idOf(s.$id), there = idOf(local.schema.$id)
      if (
        here && there && here !== there && d.label && local.doc.label &&
        d.label !== local.doc.label
      ) return true
      // A shadow cannot conceal two plugins declaring the same component.
      // The vocabulary loader checks every declaration we retain.
      if (s.extends !== true) {
        if (replaced.has(name)) {
          throw new Error(`component '${name}' is declared twice`)
        }
        replaced.add(name)
      }
      return false
    })
  ).filter((d) => Object.keys(d.$defs!).length)
}

export let docsOf = (docs: VocabDoc[]): VocabDoc[] => {
  let supplied = new Set(docs.flatMap((d) => Object.keys(d.$defs ?? {})))
  // Hosts lend machines and the files on them; their durable records and commit
  // references are host words, even when no plugin separately contributes
  // these vocabulary facets.
  let effects = new Set(
    docs.flatMap((doc) =>
      Object.keys(doc.$defs ?? {}).filter((name) =>
        doc.$defs![name].effect === true
      )
    ),
  )
  let intrinsic = [...machineDocs, ...fileDocs, gitDoc].map((doc) =>
    narrow(
      doc,
      (name) =>
        doc.$defs![name].effect === true
          ? !effects.has(name)
          : !supplied.has(name),
    )
  )
  docs = [
    ...intrinsic.filter((doc) => Object.keys(doc.$defs!).length),
    ...docs,
  ]
  let taken = new Set(docs.flatMap((d) => Object.keys(d.$defs ?? {})))
  let $defs = Object.fromEntries(
    Object.entries(toolsDoc.$defs ?? {}).filter(([name]) => !taken.has(name)),
  )
  return Object.keys($defs).length
    ? [{
      title: 'invocation',
      label: '@yaks/tools',
      description: toolsAbout,
      $defs,
    }, ...docs]
    : docs
}
