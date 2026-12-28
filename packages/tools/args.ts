// A call's arguments, from what was stored to what the tool is handed: an
// object, checked against the tool's schema, and every argument the schema
// declares a reference (`ref`) resolved to the eid it names. The last step is
// here, once, rather than in each tool: an argument is what a person types (a
// name, `T-7`, a transcript's own id), and a tool that writes must never be
// handed one that names nothing, or it mints an entity under it.

import type { Graph, NamedTool } from '@yaks/graph'
import { namedBy, referenced, takes } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { and, eq, fields, list, present } from '@yaks/query'
import { validateToolInput } from '@yaks/vocab/tools'
import { CallError } from './errors.ts'
export { CallError } from './errors.ts'

type Args = Record<string, unknown>

/** A call's arguments as stored: an object, or none at all, which asks with
 * none. */
export let parsed = (args: unknown): Args => {
  if (args == null) return {}
  if (typeof args != 'object' || Array.isArray(args)) {
    throw new CallError('arguments', 'Tool arguments must be an object')
  }
  return args as Args
}

/** A tool's arguments, validated against the JSON Schema on its declaration;
 * a tool that declares none takes them as they came. */
export let validated = (tool: NamedTool, args: Args): Args =>
  tool.inputSchema
    ? validateToolInput(
      tool,
      args,
      (message) => new CallError('arguments', message),
    )
    : { ...args }

type Prop = { ref?: unknown; items?: Prop; properties?: Record<string, Prop> }

/**
 * The arguments a schema declares references, each with the kind it names:
 * `ref` on the property, or on an array's items.
 *
 * ```ts
 * import { refs } from './args.ts'
 *
 * refs({ properties: { task: { type: 'string', ref: 'task' } } })
 * // [['task', 'task']]
 * ```
 */
export let refs = (schema?: Record<string, unknown>): [string, string][] =>
  Object.entries((schema?.properties ?? {}) as Record<string, Prop>)
    .flatMap(([key, p]) => {
      let ref = p?.ref ?? p?.items?.ref
      return typeof ref == 'string' ? [[key, ref] as [string, string]] : []
    })

/**
 * `schema` with no argument marked a reference: what a runner is handed for a
 * tool whose own run resolves them where it reads (@yaks/tools `invoke`), so
 * an id is never resolved first against a store the tool does not read.
 *
 * ```ts
 * import { unreferenced } from './args.ts'
 *
 * unreferenced({
 *   type: 'object',
 *   properties: {
 *     id: { type: 'string', ref: 'entity' },
 *     ids: { type: 'array', items: { type: 'string', ref: 'task' } },
 *   },
 * })
 * // { type: 'object', properties: { id: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } } } }
 * ```
 */
export let unreferenced = <S extends Args>(schema: S): S => {
  let { ref: _, items, properties, ...rest } = schema as Args & Prop
  return {
    ...rest,
    ...items ? { items: unreferenced(items as Args) } : {},
    ...properties
      ? {
        properties: Object.fromEntries(
          Object.entries(properties).map(([k, p]) => [
            k,
            p && typeof p == 'object' ? unreferenced(p as Args) : p,
          ]),
        ),
      }
      : {},
  } as unknown as S
}

// What an argument said, as the ids in it.
let ids = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).filter((x): x is string =>
    typeof x == 'string' && x != ''
  )

// A reference that names nothing, refused naming the argument that held it.
let missing = (key: string, kind: string, refusal: string): CallError =>
  new CallError('arguments', takes(key, kind, refusal))

// A component someone wrote: not the id every row has, nor one the store
// stamps (created).
let written = (vocab: Graph['vocab'], comp: string) => {
  let props = comp != 'entity' && vocab.comp(comp) ? vocab.props(comp) : null
  return !!props &&
    (!props.length || props.some((p) => !vocab.prop(comp, p)?.stamped))
}

// What an entity named in place of a `kind` is: its title and the components
// written to it, and the `kind` it refers to where it holds one (a task's filed.project), which
// is most often the one the caller meant.
let otherwise = async (
  graph: Graph,
  eid: string,
  kind: string,
  tool: Parameters<typeof resolved>[0],
) => {
  let [row] = await graph.get([eid])
  // A plugin that knows more of it, such as where it went, says so instead.
  let told = row && graph.plugins.flatMap((p) => p.remark?.(row, tool) ?? [])
  if (told?.length) return told.join('; ')
  let comps = Object.keys(row ?? {}).filter((c) => written(graph.vocab, c))
  let title = (row?.doc as { title?: unknown } | undefined)?.title
  let pointed = comps.flatMap((c) =>
    graph.vocab.props(c).flatMap((p) => {
      let to = (row[c] as Record<string, unknown>)[p]
      return graph.vocab.prop(c, p)?.ref == kind && typeof to == 'string'
        ? [`its ${c}.${p} is ${to}, the ${kind} to pass`]
        : []
    })
  )
  return [
    `it names ${
      typeof title == 'string' && title ? `“${title}”, ` : ''
    }an entity of ${comps.join(', ') || 'no components'}, not a ${kind}`,
    ...pointed,
  ].join('; ')
}

// Which of `eids` are live entities of `kind`. Only that is asked: a whole
// component computes its derived properties too, and a session's status is read
// from its transcript, most of a second on the longest.
let holding = async (
  graph: Graph,
  eids: string[],
  kind: string,
): Promise<Set<string>> => {
  let rows = kind != 'entity' && graph.vocab.comp(kind)
    ? await graph.read(
      and(eq('entity.eid', list(...eids)), present(kind), fields('entity')),
    )
    : (await graph.get(eids, [kind])).filter((b) =>
      b[TOMBSTONE] == null && b[kind] != null
    )
  return new Set(rows.map((b) => b.entity.eid))
}

/**
 * Tool references are resolved here once: ids and registered aliases first,
 * then an exact document title of the declared kind. A name must identify one
 * entity; a read may still ask about a missing or deleted durable eid.
 */
export let resolved = async (
  tool:
    & Pick<NamedTool, 'scope' | 'inputSchema' | 'readOnly'>
    & Partial<Pick<NamedTool, 'noun' | 'verb'>>,
  args: Args,
  graph: Graph,
): Promise<Args> => {
  if (tool.scope?.some((key) => args[key] != null && args[key] !== '')) {
    return args
  }
  let resolve = async (
    schema: Prop | undefined,
    value: unknown,
    key = '',
  ): Promise<unknown> => {
    let kind = schema?.ref ?? schema?.items?.ref
    if (typeof kind != 'string') {
      if (Array.isArray(value) && schema?.items) {
        return await Promise.all(
          value.map((item) => resolve(schema.items, item, key)),
        )
      }
      if (
        value && typeof value == 'object' && !Array.isArray(value) &&
        schema?.properties
      ) {
        let out = { ...value }
        for (let [name, child] of Object.entries(schema.properties)) {
          if (Object.hasOwn(value, name)) {
            let at = key ? `${key}.${name}` : name
            Reflect.set(
              out,
              name,
              await resolve(child, Reflect.get(value, name), at),
            )
          }
        }
        return out
      }
      return value
    }
    let said = ids(value)
    if (!said.length) return value
    let eids: string[]
    try {
      eids = await referenced(graph, said, kind)
    } catch (error) {
      if (error instanceof Refused) throw missing(key, kind, error.message)
      throw error
    }
    if (!tool.readOnly) {
      let held = await holding(graph, eids, kind)
      for (let i = 0; i < said.length; i++) {
        if (held.has(eids[i])) continue
        if (kind == 'entity') {
          throw missing(key, kind, `${said[i]} names nothing`)
        }
        let [row] = await graph.get([eids[i]], ['entity'])
        throw missing(
          key,
          kind,
          `${said[i]} names no ${kind}: ${
            row && row[TOMBSTONE] == null
              ? await otherwise(graph, eids[i], kind, tool)
              : `nothing here has that id`
          }; ${namedBy(graph.vocab, kind)}`,
        )
      }
    }
    let index = 0
    return Array.isArray(value)
      ? value.map((item) =>
        typeof item == 'string' && item != '' ? eids[index++] : item
      )
      : eids[0]
  }
  return await resolve(tool.inputSchema, args) as Args
}
