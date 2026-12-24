/** How a tool is named, independently of any transport, what a tool reads off
 * the call it is handed, plus the id resolution every tool that takes an id
 * needs. */
import type { Actor, Bundle, Comp, Eid } from './bundle.ts'
import type { Tool } from './plugin.ts'
import { type NamedTool, toolName } from './tool_meta.ts'
export { type NamedTool, offered, type ToolId, toolName } from './tool_meta.ts'
import { BARE, human, parse, prefixOf, SHORT, unnamed } from '@yaks/id'
import { alive } from './bundle.ts'
import { minted } from './mint.ts'
import { Refused } from './errors.ts'
import type { ReadTx } from './storage.ts'
import type { ToolArgs, Vocab } from '@yaks/vocab'
import { after, each, same } from '@yaks/fp'
import { merged } from './gather.ts'
import { and, eq, limit, or, order, present, text, want } from '@yaks/query'

/** The eid of words for the caller alone: a runner hands a bundle under it
 * back with the answer and never writes it (@yaks/tools `told`). */
export let TOLD = '$told'

let part = (call: Bundle, comp: string): Comp | undefined =>
  call[comp] as Comp | undefined

/** A call's arguments: `call.args`, the object the tool's schema describes,
 * already checked by the runner that handed the call over — or none at all.
 * Give a declaration as `argsOf<typeof commands.find>(call)` to read its
 * argument types. Dynamic tools keep a record of unknown values.
 *
 * ```ts
 * import { argsOf } from '@yaks/graph'
 *
 * argsOf({ entity: { eid: 'c' }, call: { args: { id: 'T-1' } } }).id // 'T-1'
 * ```
 */
export let argsOf = <T = unknown>(call: Bundle): ToolArgs<T> =>
  (part(call, 'call')?.args ?? {}) as ToolArgs<T>

/** Who decided the request: `call.actor` after an executable edit, otherwise
 * `created{by, via}` — the identity it acts for and the run it came through —
 * or `null` for nobody. A tool writes in
 * that name, never the runner's; one that needs the session behind a call
 * reads `via`. A call not yet stamped says it on `$actor`, as the batch that
 * writes it does. */
export let who = (call: Bundle): Actor | null => {
  let actor = part(call, 'call')?.actor as Actor | undefined
  let said = (prop: 'by' | 'via') =>
    actor != null
      ? actor[prop]
      : part(call, 'created')?.[prop] ?? call.$actor?.[prop]
  let by = said('by')
  let via = said('via')
  return by || via
    ? {
      ...(by ? { by: String(by) } : {}),
      ...(via ? { via: String(via) } : {}),
    }
    : null
}

/** The person a call acts for: `call.person` when an agent makes it on their
 * behalf, otherwise its actor (`who`). An agent stays the author of what it
 * writes; this is the person whose standing the call relies on.
 *
 * ```ts
 * import { personOf } from '@yaks/graph/call'
 *
 * personOf({ entity: { eid: 'c' }, call: { actor: { by: 'a' }, person: 'p' } }) // 'p'
 * personOf({ entity: { eid: 'c' }, call: { actor: { by: 'p' } } }) // 'p'
 * ```
 */
export let personOf = (call: Bundle): string | undefined => {
  let person = part(call, 'call')?.person
  return typeof person == 'string' && person ? person : who(call)?.by
}

// A semantic edit transfers the whole identity pair. Keeping a missing `via`
// from the original author would let the editor borrow that author's session.
// Comparing the patched request keeps no-op edits and bookkeeping neutral.
// Adding a call to an existing entity is also a new decision: its creation
// stamp may belong to somebody else. A replica copies accepted authority.
export let authoredCall = (
  b: Bundle,
  previous: Bundle | undefined,
  actor: Actor,
  vocab: Vocab,
): Bundle => {
  if (!b.call || !vocab.prop('call', 'actor')?.stamped) return b
  if (!previous?.call && !previous?.created) return b
  let before = part(previous!, 'call')
  let next = part(merged(previous ?? null, b), 'call')!
  if (
    before &&
    ['to', 'args', 'source', 'target'].every((prop) =>
      same(
        before[prop] ?? (prop == 'args' ? {} : null),
        next[prop] ?? (prop == 'args' ? {} : null),
      )
    )
  ) return b
  return { ...b, call: { ...b.call as Comp, actor: { ...actor } } }
}

/** Resolve registered addresses for callers that supply their own fallback. */
export let addressed = async (
  graph: {
    address: (
      ids: string[],
      kind?: string,
    ) => Map<string, Eid> | Promise<Map<string, Eid>>
  },
  ids: string[],
  kind?: string,
): Promise<Eid[]> => {
  let at = await graph.address(ids, kind)
  return ids.map((id) => at.get(id) ?? id)
}

/**
 * A reference's refusal, naming the field that held it and what it takes.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(
 *   takes('resolved.fix', 'entity', 'a sentence names nothing'),
 *   "resolved.fix takes an entity's id or name: a sentence names nothing",
 * )
 * ```
 */
export let takes = (field: string, kind: string, refusal: string): string =>
  `${field} takes ${one(kind)}'s id or name: ${refusal}`

// A kind with its article: `a task`, `an agent_step`.
let one = (kind: string) => `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`

/**
 * Resolve a reference through registered addresses, then an exact title of
 * the requested kind. Only a live word eid takes precedence over a name;
 * minted ids retain identity even when absent or deleted.
 */
export let referenced = (
  graph: Pick<ReadTx, 'get' | 'read'> & {
    vocab: Vocab
    /** holds only part of a server's rows (`GraphOpts.partial`) */
    partial?: boolean
    address: (
      ids: string[],
      kind?: string,
    ) => Map<string, Eid> | Promise<Map<string, Eid>>
  },
  ids: string[],
  kind = 'entity',
): Eid[] | Promise<Eid[]> =>
  after(graph.address(ids, kind), (at) => {
    let eids = ids.map((id) => at.get(id) ?? id)
    if (eids.some((id) => !id)) {
      throw new Refused(
        'an empty reference names nothing; use null to clear it',
      )
    }
    let words = eids.filter((id) => !!id && !id.startsWith('$') && !minted(id))
    if (!words.length) return eids
    return after(graph.get(words), (rows) => {
      let held = new Map(rows.map((b) => [b.entity.eid, b]))
      return each(
        ids.map((said, i) => ({ said, i })),
        eids,
        (out, { said, i }) => {
          if (!words.includes(eids[i]) || alive(held.get(eids[i]))) return out
          // A store that keeps no such kind has none for a name to name.
          if (kind != 'entity' && !graph.vocab.comp(kind)) {
            if (graph.partial) return out
            throw new Refused(
              `${said} names no ${kind}: this store keeps no ${kind}, so ` +
                'leave it out',
            )
          }
          let matches = graph.vocab.prop('doc', 'title')
            ? graph.read(and(
              eq('doc.title', said),
              ...kind == 'entity' ? [] : [present(kind)],
              want('entity'),
            ))
            : []
          return after(matches, (found) => {
            if (found.length > 1) {
              throw new Refused(
                `${said} names several ${kind} candidates: ` +
                  found.map((b) => b.entity.eid).join(', ') + '; use an id',
              )
            }
            if (!found.length) {
              // Only the whole graph can tell that a name names nothing: a
              // partial one leaves the word for its server to place.
              if (graph.partial) return out
              if (kind == 'entity') {
                throw new Refused(unnamed(said, graph.vocab))
              }
              return after(nameless(graph, said, kind), (why) => {
                throw new Refused(why)
              })
            }
            out[i] = found[0].entity.eid
            return out
          })
        },
      )
    })
  })

/**
 * The forms a reference to `kind` takes, with its id written as an example.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * let v = loadVocab({
 *   $defs: { task: { component: true, kind: true, prefix: 'T' } },
 * })
 * equal(
 *   namedBy(v, 'task'),
 *   'a task is named by its id (T-12), a #… handle, its eid or its exact title',
 * )
 * ```
 */
export let namedBy = (vocab: Vocab, kind: string): string => {
  let letter = prefixOf(vocab)(kind)
  return `${one(kind)} is named by ${
    letter ? `its id (${letter}-12), ` : ''
  }a #… handle, its eid or its exact title`
}

// What a name no entity of `kind` holds is refused with: an id is explained
// by @yaks/id; a name, by the forms a reference takes, one written for this
// kind, and the titles of that kind its words find, where the store keeps a
// search index.
let nameless = (
  graph: Pick<ReadTx, 'read'> & { vocab: Vocab },
  said: string,
  kind: string,
): string | Promise<string> => {
  if (SHORT.test(said) || BARE.test(said)) return unnamed(said, graph.vocab)
  // A human id is explained by the store's letters only when this kind is
  // numbered here: a store that reads another's rows (the box tracker) may
  // number none of them, while the id is good where they live.
  let parsed = parse(said)
  if (parsed) {
    let letter = prefixOf(graph.vocab)(kind)
    return letter && parsed.prefix == letter
      ? unnamed(said, graph.vocab)
      : `${said} names no ${kind}${
        letter ? `: ${namedBy(graph.vocab, kind)}` : ''
      }`
  }
  let forms = `${said} names no ${kind}: ${namedBy(graph.vocab, kind)}`
  let words = said.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (!words.length) return forms
  let id = human(graph.vocab)
  let near = (found: Bundle[]) => {
    let named = found.flatMap((b) => {
      let title = (b.doc as Comp | undefined)?.title
      return typeof title == 'string'
        ? [`${JSON.stringify(title)} (${id(b)})`]
        : []
    })
    return named.length ? `${forms}; nearest: ${named.join(', ')}` : forms
  }
  // A store with no search index refuses words, and finds nothing by them.
  try {
    let found = graph.read(and(
      or(...words.map(text)),
      present(kind),
      want('doc'),
      order('search'),
      limit(3),
    ))
    return found instanceof Promise
      ? found.then(near, () => forms)
      : near(found as Bundle[])
  } catch {
    return forms
  }
}

export const namedTool = <R>(tool: Tool<R>): NamedTool<R> => ({
  ...tool,
  name: toolName(tool),
})
