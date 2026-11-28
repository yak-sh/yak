// Runtime provider snapshots: one catalog and lookup for every tool door.
import type { NamedTool, Tool } from '@yaks/graph'
import { namedTool } from '@yaks/graph/call'
import { minted } from '@yaks/graph/identity'
import { toolEid, toolNameAt } from './result.ts'
import { answerSchema, inputSchemaOf } from './schema.ts'

/** One runtime source's complete catalog, with names unchanged. */
export type Provider = { name: string; tools: readonly Tool[] }

/** A discovery result carries schemas and its source, never executable code. */
export type Description =
  & Omit<NamedTool, 'run' | 'input' | 'inputSchema' | 'outputSchema'>
  & {
    provider: string
    inputSchema: ReturnType<typeof inputSchemaOf>
    outputSchema: NonNullable<Tool['outputSchema']>
  }

export type Registry = {
  list: () => NamedTool[]
  providers: () => { name: string; tools: NamedTool[] }[]
  get: (nameOrEid: string) => NamedTool | undefined
  describe: (nameOrEid: string) => Description | undefined
  search: (words: string) => Description[]
  /** Replace a complete provider snapshot, or remove it with null. A collision
   * leaves the previous catalog intact and sends no notification. */
  replace: (name: string, tools: readonly Tool[] | null) => void
  subscribe: (changed: () => void) => () => void
}

// The words a search is made of, a guessed tool name's too: `file_attach` is
// file and attach. Each is also found by its stem, so attach finds attachment
// and files finds file.
let termsOf = (words: string) =>
  words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
let stem = (term: string) => {
  let bare = term.replace(/(ments?|ings?|ed|es|s)$/, '')
  return bare.length >= 4 ? bare : term
}

/**
 * The tools that hold some of a search's words in what `text` says of them,
 * the most fitting first: the tool `text` opens with the search as written
 * (its name), then those holding it as written, then the rest by their words,
 * each counting more the fewer tools hold it, so one that says what a tool
 * does (attachment) outweighs one most of them say (operator). With `every`,
 * only tools holding each word are found.
 *
 * ```ts
 * let tools = [
 *   { name: 'attachment_read', description: 'Read a file the person sent.' },
 *   { name: 'operator_retry', description: 'Retry an Operator turn.' },
 *   { name: 'operator_remove', description: 'Remove an Operator.' },
 * ]
 * let said = (t: { name: string; description: string }) =>
 *   `${t.name} ${t.description}`
 * found('operator_attachment', tools, said).map((t) => t.name)[0]
 * // 'attachment_read'
 * found('file_attach', tools, said).map((t) => t.name) // ['attachment_read']
 * found('read operator', tools, said, true) // []
 * found('operator_remove', tools, said).map((t) => t.name)[0]
 * // 'operator_remove'
 * ```
 */
export let found = <T>(
  words: string,
  tools: readonly T[],
  text: (tool: T) => string,
  every = false,
): T[] => {
  let terms = [...new Set(termsOf(words))]
  let whole = words.trim().toLowerCase()
  let texts = tools.map((t) => text(t).toLowerCase())
  let held = terms.map((term) =>
    texts.map((t) => t.includes(term) || t.includes(stem(term)))
  )
  let weight = held.map((h) =>
    Math.log((tools.length + 1) / (h.filter(Boolean).length || 1))
  )
  return tools
    .map((tool, i) => ({
      tool,
      hits: held.filter((h) => h[i]).length,
      named: text(tool).toLowerCase().startsWith(whole + ' '),
      written: !!whole && texts[i].includes(whole),
      score: held.reduce((sum, h, w) => sum + (h[i] ? weight[w] : 0), 0),
    }))
    .filter(({ hits }) => hits && (!every || hits == terms.length))
    .sort((a, b) =>
      +b.named - +a.named || +b.written - +a.written || b.score - a.score
    )
    .map(({ tool }) => tool)
}

let snapshot = ({ name, tools }: Provider) => ({
  name,
  tools: tools.map(namedTool),
})

// A tool is found by its name or by its identity (`toolEid`). No name has the
// shape of an identity, so the two never collide; each identity is a hash,
// derived only as a lookup by identity first walks past its tool, since a
// process looks up a few of the hundreds it lists.
let indexed = (sources: ReturnType<typeof snapshot>[]) => {
  let names = new Map<string, { provider: string; tool: NamedTool }>()
  for (let source of sources) {
    for (let tool of source.tools) {
      let prior = names.get(tool.name)
      if (prior) {
        throw new Error(
          `tool ${tool.name} is supplied by both ${prior.provider} and ${source.name}`,
        )
      }
      if (minted(tool.name)) {
        throw new Error(
          `tool ${tool.name} from ${source.name} is named like an identity`,
        )
      }
      names.set(tool.name, { provider: source.name, tool })
    }
  }
  let unhashed = names.values()
  let identified = (eid: string): NamedTool | undefined => {
    let name = toolNameAt(eid)
    if (name !== undefined) return names.get(name)?.tool
    for (let next; !(next = unhashed.next()).done;) {
      let { tool } = next.value
      if (toolEid(tool.name) == eid) return tool
    }
  }
  return { names, identified }
}

/** Build a registry from runtime adapters. Replacement publishes one complete
 * snapshot; callers holding a tool keep that implementation for their call. */
export let registry = (providers: readonly Provider[] = []): Registry => {
  let sources = new Map<string, ReturnType<typeof snapshot>>()
  for (let source of providers) {
    if (sources.has(source.name)) {
      throw new Error(`provider ${source.name} is supplied twice`)
    }
    sources.set(source.name, snapshot(source))
  }
  let index = indexed([...sources.values()])
  let listeners = new Set<() => void>()
  let list = () => [...index.names.values()].map(({ tool }) => tool)
  let get = (id: string) =>
    index.names.get(id)?.tool ?? (minted(id) ? index.identified(id) : undefined)
  let describe = (id: string): Description | undefined => {
    let tool = get(id)
    if (!tool) return undefined
    let { run: _, inputSchema: _schema, ...rest } = tool
    return {
      ...rest,
      provider: index.names.get(tool.name)!.provider,
      inputSchema: inputSchemaOf(tool),
      outputSchema: tool.outputSchema ?? answerSchema,
    }
  }
  return {
    list,
    get,
    describe,
    providers: () =>
      [...sources.values()].map((s) => ({
        name: s.name,
        tools: [...s.tools],
      })),
    search: (words) =>
      found(
        words,
        list(),
        (t) =>
          `${t.name} ${t.title ?? ''} ${t.description} ${
            index.names.get(t.name)!.provider
          }`,
        true,
      ).map((t) => describe(t.name)!),
    replace: (name, tools) => {
      let next = new Map(sources)
      if (tools == null) next.delete(name)
      else next.set(name, snapshot({ name, tools }))
      let ready = indexed([...next.values()])
      sources = next
      index = ready
      for (let changed of listeners) changed()
    },
    subscribe: (changed) => {
      listeners.add(changed)
      return () => {
        listeners.delete(changed)
      }
    },
  }
}

/** Existing tool arrays are one local provider; a supplied registry is
 * shared, and either one supplied as a function is made when asked for. */
export let registryOf = (
  tools: Tool[] | Registry | (() => Tool[] | Registry),
): Registry =>
  typeof tools == 'function'
    ? registryOf(tools())
    : Array.isArray(tools)
    ? registry([{ name: 'local', tools }])
    : tools
