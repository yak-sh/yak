import { type Clause, parse } from '@yaks/query/core'
import type { PropSchema, VocabDoc } from '@yaks/vocab'

type Definitions = Record<string, PropSchema>

export type Words = {
  docs: VocabDoc[]
  definitions: Definitions
  mixed: boolean
}

/** The component words the page received, including extensions. */
export let wordsOf = (docs: VocabDoc[]): Words => {
  let defs: Definitions = Object.create(null)
  for (let doc of docs) {
    for (let [name, def] of Object.entries(doc.$defs ?? {})) {
      defs[name] = {
        ...defs[name],
        ...def,
        properties: { ...defs[name]?.properties, ...def.properties },
      }
    }
  }
  let mixed = Object.values(defs).some((def) =>
    def.sync === 'none' || def.sync === 'peers'
  )
  return { docs, definitions: defs, mixed }
}

type Definition = (name: string) => PropSchema | undefined

let stored = (def: PropSchema | undefined): def is PropSchema =>
  def?.component === true && !def.computed &&
  (def.sync == null || def.sync == 'server') &&
  (def.durable == null || def.durable == 'forever')

/** Prove a direct query can be answered from stored rows, even when the
 * vocabulary also declares local and relayed rows. A member must hold a
 * stored component, and each clause must read a stored field. */
export let storedQuery = (line: string, definition: Definition): boolean => {
  let field = ([name, prop, ...rest]: string[]): boolean => {
    if (rest.length) return false
    if (name == 'entity') return true
    let def = definition(name)
    if (!stored(def) || def.status) return false
    if (prop) return !!def.properties?.[prop] && !def.properties[prop].computed
    return !Object.values(def.properties ?? {}).some((p) => p.computed)
  }
  let reads = (clause: Clause): boolean => {
    switch (clause.kind) {
      case 'and':
      case 'or':
        return clause.clauses.every(reads)
      case 'pred':
        return !clause.where && field(clause.path)
      case 'fields':
        return clause.fields.every(({ path }) => field(path))
      case 'order':
        return field(clause.value.replace(/^-/, '').split('.'))
      case 'after':
      case 'limit':
      case 'count':
        return true
      default:
        return false
    }
  }
  try {
    let { clauses } = parse(line)
    let requires = (c: Clause): boolean =>
      c.kind == 'pred' && c.op == '!' && c.path.length == 1 &&
      c.path[0] != 'entity' && stored(definition(c.path[0]))
    return clauses.some(requires) && clauses.every(reads)
  } catch {
    return false
  }
}
