// A persona a package ships as files, read into the rows a store keeps: the
// other way round from ./files.ts, which writes a graph's personas out into a
// checkout. The files own what they say. A store is given each row they say
// something new in, and a document the persona no longer contains leaves it,
// so a change to the files reaches the store the next time they are kept.
//
// Each file is a content file (@yaks/yaml `front`): its frontmatter is the
// bundle, and the document under it is the `doc` body. One of them carries
// `persona`, and lists under `contains` the names of the documents it says in
// full, in the order it says them, and under `reads` those it only names, for
// an agent to open when its work needs one; each other file is one of those
// documents. A document that is a topic (`topic`) is a line of the persona's
// glossary. It may list under `requires` the topics drawn under it, and under
// `contains` the documents and topics it opens into, none of which the persona
// need list itself. A name is a file's name without `.md`, and the caller derives each row's eid from it,
// so the files name no entity. Reading takes texts, not a directory: a host
// without a filesystem (a Worker) is handed them at build time.

import { and, eq, present } from '@yaks/query'
import { type Bundle, type Comp, type Eid, unheld } from '@yaks/graph'
import { EDGE, link } from '@yaks/edge'
import { DOC } from '@yaks/doc'
import { front } from '@yaks/yaml'
import { PERSONA } from './comp.ts'
import { CONTAINS, READS, type Reads, REQUIRES } from './worn.ts'

/**
 * The rows a persona's files say, by file name: the persona, each document it
 * contains or reads, and the `contains` or `reads` edge to each in its order.
 * `eid` gives the row a name stands for. A set with no persona, or two, a
 * document the persona neither contains nor reads, or a name it lists that no
 * file holds is refused. A topic's file may list under `requires` the topics
 * drawn under it in the glossary, and under `contains` the documents and topics
 * it opens into; those need no listing by the persona.
 *
 * ```ts
 * import { derivedEid } from '@yaks/graph/identity'
 * import { shipped } from '@yaks/persona/shipped'
 *
 * let rows = shipped({
 *   'base.md': '---\npersona: {}\ndoc:\n  title: Helper\ncontains: [tone]\nreads: [calls]\n---\n\nHelp.\n',
 *   'tone.md': '---\ndoc:\n  title: Tone\n---\n\nBe brief.\n',
 *   'calls.md': '---\ndoc:\n  title: Calls\n---\n\nSpeak slowly.\n',
 * }, (name) => derivedEid('helper|' + name))
 * // the persona, `tone` and the edge containing it, `calls` and the edge
 * // that reads it
 * ```
 */
export let shipped = (
  files: Record<string, string>,
  eid: (name: string) => Eid,
): Bundle[] => {
  let read = Object.entries(files).map(([file, text]) => {
    let { meta, body } = front(text, file)
    if (meta.entity) throw new Error(`${file} names an entity: its name does`)
    let { contains, reads, requires, ...row } = meta as Bundle & {
      contains?: unknown
      reads?: unknown
      requires?: unknown
    }
    return {
      name: file.replace(/\.md$/, ''),
      contains,
      reads,
      requires,
      row: {
        ...row,
        entity: { eid: eid(file.replace(/\.md$/, '')) },
        [DOC]: {
          ...row[DOC] as Comp,
          body: body.replace(/^\n+/, '').replace(/\n+$/, ''),
        },
      } as Bundle,
    }
  })
  let personas = read.filter((f) => f.row[PERSONA])
  if (personas.length != 1) {
    throw new Error(
      `a persona's files hold one persona, not ${personas.length}`,
    )
  }
  let [persona] = personas
  let listed = (names: unknown) => Array.isArray(names) ? names.map(String) : []
  let lists: [string, string[]][] = [
    [CONTAINS, listed(persona.contains)],
    [READS, listed(persona.reads)],
  ]
  let docs = read.filter((f) => f != persona)
  let under = docs.filter((f) => f.row.topic).flatMap((f) =>
    ([[CONTAINS, f.contains], [REQUIRES, f.requires]] as const).flatMap((
      [tag, names],
    ) => listed(names).map((n, i) => [f.name, tag, n, i + 1] as const))
  )
  let names = [...lists.flatMap(([, n]) => n), ...under.map(([, , n]) => n)]
  let by = new Map(docs.map((f) => [f.name, f.row]))
  let missing = names.filter((n) => !by.has(n))
  if (missing.length) {
    throw new Error(`${persona.name} lists ${missing.join(', ')}: no file`)
  }
  let loose = docs.filter((f) => !names.includes(f.name)).map((f) => f.name)
  if (loose.length) {
    throw new Error(
      `${persona.name} neither contains nor reads ${loose.join(', ')}`,
    )
  }
  let from = persona.row.entity.eid
  return [
    persona.row,
    ...docs.map((f) => f.row),
    ...lists.flatMap(([tag, list]) =>
      list.map((n, i) => link(from, tag, by.get(n)!.entity.eid, i + 1))
    ),
    ...under.map(([f, tag, n, ord]) =>
      link(by.get(f)!.entity.eid, tag, by.get(n)!.entity.eid, ord)
    ),
  ]
}

/**
 * What a store whose entities `storage` reads still needs written to keep a
 * persona as `rows` ({@link shipped}) say: each row it does not already hold
 * as they say it, and the removal of each `contains` or `reads` edge the
 * persona has there, and each `contains` or `requires` edge its topics have,
 * that `rows` does not. Nothing, where the store already keeps it.
 */
export let kept = async (storage: Reads, rows: Bundle[]): Promise<Bundle[]> => {
  let persona = rows.find((b) => b[PERSONA])
  if (!persona) return []
  let edges = (tag: string, from = persona.entity.eid) =>
    storage.read(and(eq(`${EDGE}.from`, from), present(tag)))
  let topics = rows.filter((b) => b.topic).map((b) => b.entity.eid)
  let [held, contained, read, ...needed] = await Promise.all([
    storage.get(rows.map((b) => b.entity.eid)),
    edges(CONTAINS),
    edges(READS),
    ...topics.flatMap((t) => [edges(CONTAINS, t), edges(REQUIRES, t)]),
  ])
  let links = [...contained, ...read, ...needed.flat()]
  let said = new Set(rows.map((b) => b.entity.eid))
  return [
    ...links.filter((b) => !said.has(b.entity.eid))
      .map((b) => ({ entity: b.entity, $delete: true })),
    ...unheld(held, rows),
  ]
}
