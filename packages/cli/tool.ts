// What a tool an MCP server lists looks like to this client: the two fields
// `tools/list` always carries, the input schema it publishes, and nothing
// about what the tool does. A `Listed` is not yet something to run —
// platform.ts is what turns one into a @yaks/graph `Tool` whose `run` makes
// the call — but the argument parser (args.ts), the help pages (show.ts) and
// the cache (store.ts) read both shapes through the types here, so a field the
// server adds costs nothing to carry and a field it drops is a type error in
// one place.

/** One property of an input schema, as much of it as this client reads:
 * enough to decide how the argument on the command line becomes a value. */
export type Prop = {
  file?: boolean
  /** true = a key or password: read from a hidden prompt or stdin, never
   * typed on the command line */
  secret?: boolean
  type?: string | string[]
  short?: string
  description?: string
  enum?: unknown[]
  items?: Prop
  default?: unknown
  /** standard JSON Schema, and what tab completion offers when nothing else
   * narrows the argument (@yaks/vocab: a text property's examples are unioned
   * with its own stored values) */
  examples?: unknown[]
  /** the component whose entities this argument names — where tab completion
   * reads ids from */
  ref?: string
  /** true = this text is full-text indexed, so tab completion asks the
   * index */
  search?: boolean
  /** true = still taken from a caller that sends it, and offered nowhere */
  deprecated?: boolean
}

/** A tool's input schema — an object schema, or nothing when it takes no
 * arguments. */
export type Schema = {
  type?: string
  properties?: Record<string, Prop>
  required?: string[]
}

/** How a tool's arguments are written on a command line: which bare words
 * fill which properties, and which single letters it accepts. */
export type Spelling = {
  positional?: readonly string[]
  forward?: string
  example?: string
  input?: Record<string, { short?: string }>
  /** a lone entity it answers is drawn whole (@yaks/vocab `page`) */
  page?: boolean
}

/** A tool as an MCP server lists it. */
export type Listed = {
  name: string
  title?: string
  description?: string
  inputSchema?: Schema
  outputSchema?: Schema
  annotations?: { title?: string; readOnlyHint?: boolean }
  /** what MCP carries beside the schemas — where a tool's two words and its
   * command-line argument layout are sent (see {@link spelling}) */
  _meta?: Record<string, unknown>
}

/** The `_meta` key the command-line grammar is sent under (@yaks/mcp
 * `COMMAND`). Written out here rather than imported: a client reading a
 * listing should not have to depend on the server that wrote it. */
export let COMMAND = 'yak.sh/command'

// What a listing said about a tool's command line, in this vocabulary format
// or the previous one.
type Said = Spelling & {
  noun?: string
  verb?: string
  options?: {
    positional?: readonly string[]
    rest?: string
    forward?: string
    example?: string
    short?: Record<string, string>
  }
}

let saidBy = (t: Listed): Said | undefined =>
  t._meta?.[COMMAND] as Said | undefined

/** The pairs a listing's tools declared, each in both orders, since a pair is
 * typed in either: what a flat name's split must not collide with
 * ({@link spelling}). */
export let declaredPairs = (tools: readonly Listed[]): Set<string> =>
  new Set(tools.flatMap((t) => {
    let { noun, verb } = saidBy(t) ?? {}
    return noun && verb ? [`${noun} ${verb}`, `${verb} ${noun}`] : []
  }))

/**
 * The two words a tool is typed as, and how its arguments are written: what
 * the tool declared, carried through `tools/list` in `_meta`. A listing
 * without it is a tool with one flat name, which is what every other MCP
 * server sends, and that name is read at its first underscore
 * ({@link pairOf}): `app_list` is typed `app list`, and still answers to
 * `app_list`. A flat name stays one word where it has no underscore, or where
 * its two words are a pair in `taken`, which another tool declared.
 *
 * ```ts
 * spelling({ name: 'gallery_code_review' }).verb // 'code_review'
 * ```
 */
export let spelling = (
  t: Listed,
  taken?: ReadonlySet<string>,
): {
  noun?: string
  verb?: string
  positional?: readonly string[]
  forward?: string
  example?: string
  inputSchema?: Schema
  page: boolean
} => {
  let said = saidBy(t)
  let positional = said?.positional
  if (!positional && said?.options) {
    let { positional: names = [], rest } = said.options
    positional = [
      ...names.filter((n) => n != rest),
      ...rest ? [rest + '...'] : [],
    ]
  }
  let inputSchema = t.inputSchema
  let hints = said?.input ?? Object.fromEntries(
    Object.entries(said?.options?.short ?? {}).map((
      [short, name],
    ) => [name, { short }]),
  )
  if (inputSchema?.properties && Object.keys(hints).length) {
    inputSchema = {
      ...inputSchema,
      properties: Object.fromEntries(
        Object.entries(inputSchema.properties).map((
          [name, p],
        ) => [name, { ...p, ...hints[name] }]),
      ),
    }
  }
  let split = pairOf({ name: t.name, noun: said?.noun, verb: said?.verb })
  let pair = split && !said?.noun && taken?.has(`${split.noun} ${split.verb}`)
    ? undefined
    : split
  return {
    noun: pair?.noun ?? said?.noun,
    verb: pair?.verb ?? said?.verb,
    positional,
    forward: said?.forward ?? said?.options?.forward,
    ...said?.example ? { example: said.example } : {},
    inputSchema,
    page: said?.page === true,
  }
}

/** The short label a listing shows beside a tool's name: its title, or the
 * first sentence of its description. */
export let titleOf = (
  t: { title?: string; description?: string; annotations?: { title?: string } },
): string => {
  let said = t.title ?? t.annotations?.title
  if (said) return said
  let first = (t.description ?? '').split(/(?<=\.)\s/)[0]
  return first.trim()
}

/** The type a value should be converted to, as one word. A schema naming
 * several (`['string', 'null']`) is read as the first that is not `null`. */
export let typeOf = (p: Prop | undefined): string => {
  let said = p?.type
  if (Array.isArray(said)) return said.find((t) => t != 'null') ?? 'string'
  return said ?? 'string'
}

/** What a person types to name a tool: its two words where it has them, the
 * one word where it declared a noun or a verb alone, its name otherwise.
 * `toolName` (@yaks/graph) answers the same question for MCP, which writes a
 * pair as `noun_verb`; a command line can afford a space, and a single word is
 * the same word in both places. */
export let commandOf = (
  t: { name?: string; noun?: string; verb?: string },
): string =>
  t.noun && t.verb ? `${t.noun} ${t.verb}` : t.noun ?? t.verb ?? t.name ?? ''

/**
 * The two words a tool is listed under: the noun and verb it declared, or a
 * flat name read at its first underscore, so `app_list` is `app` and `list`.
 * Nothing for a single word.
 *
 * ```ts
 * pairOf({ name: 'app_secret_set' }) // { noun: 'app', verb: 'secret_set' }
 * ```
 */
export let pairOf = (
  t: { name?: string; noun?: string; verb?: string },
): { noun: string; verb: string } | undefined => {
  if (t.noun && t.verb) return { noun: t.noun, verb: t.verb }
  if (t.noun || t.verb) return undefined
  let at = t.name?.indexOf('_') ?? -1
  return at > 0 && at < t.name!.length - 1
    ? { noun: t.name!.slice(0, at), verb: t.name!.slice(at + 1) }
    : undefined
}

/** The arguments a tool offers, by name: every one it takes but those it only
 * still takes (`deprecated`), which help, completion and corrections leave out.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(offers({ text: {}, say: { deprecated: true } }), ['text'])
 * ```
 */
export let offers = (props: Record<string, Prop>): string[] =>
  Object.keys(props).filter((n) => !props[n]?.deprecated)
