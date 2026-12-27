// What a request sent for the prompt cache to find, as hashes: enough to name
// the first block that differed from the request before it, and no text.
import { sha256 } from '@yaks/graph/sha256'
import type { Request, Usage } from './mod.ts'

/** One request body, read block by block in the order the cache reads it:
 * tools, system, messages. */
export type Prefix = {
  /** whose record of the body this is: the bytes an adapter sent, the Claude
   * CLI's own copy of its request, or only what the CLI was handed */
  boundary: 'serialized' | 'claude-client' | 'claude-input'
  shape: 'messages' | 'responses' | 'chat'
  model?: string
  account?: string
  /** a hash per block of it and every block before it, so two requests whose
   * hashes agree at a block agree on everything up to it */
  chain: string[]
  /** how many blocks lead up to the transcript's cache mark, that one
   * included; where the request marks none, those before its turn context */
  end: number
  /** how many blocks are tools, and how many are tools or system */
  tools: number
  system: number
  /** each cache mark's block and lifetime */
  marks: [number, string][]
  /** a hash of the settings that can part one cache from another */
  settings: string
  /** the body holds only what follows a message the provider keeps */
  continued?: true
  bytes: number
  ms: number
}

/** A prefix as an ask keeps it: the blocks it shares with the request before
 * it by their number and last hash, then a hash for each block after them. */
export type KeptPrefix = Omit<Prefix, 'chain' | 'end'> & {
  blocks: number
  kept: number
  base?: string
  tail: string[]
}

/** One request a step made: what it sent, and the reply it is paired with. */
export type PrefixAttempt = {
  prefix?: Prefix
  message?: string
  usage?: Usage
  /** paired by being the only request and reply left, not by the CLI's index */
  inferred?: boolean
  spoolBytes?: number
}

/** How a request compares with the one before it. `same` says every block up
 * to the earlier request's cache mark was sent again unchanged; `changed`
 * names the first that was not. */
export type PrefixComparison = {
  relation: 'unknown' | 'continued' | 'namespace' | 'changed' | 'same'
  /** the first differing block, counted from 0, and where it sits */
  first?: number
  section?: 'tool' | 'system' | 'message'
  /** where the walk back ended early: the difference is before this block */
  under?: number
  /** how many blocks the earlier request left for the cache */
  of?: number
  /** how many blocks the transcript's cache mark moved; a provider looks back
   * only so far from a mark (20 blocks on Claude) */
  moved?: number
  marksChanged?: true
  settingsChanged?: true
}

let utf8 = new TextEncoder()
let digest = async (value: unknown): Promise<string> => {
  let bytes = utf8.encode(JSON.stringify(value))
  return btoa(String.fromCharCode(
    ...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  ))
}
let list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value]
let obj = (value: unknown): Record<string, unknown> =>
  value && typeof value == 'object' ? value as Record<string, unknown> : {}
let lifetime = (mark: unknown) => String(obj(mark).ttl ?? '5m')

// The CLI's billing line differs in every process, and a request that differs
// in it alone still reads the cache.
let billing = (block: unknown) =>
  String(obj(block).text ?? '').startsWith('x-anthropic-billing-header: ')

/** A body past this many characters is not read. */
const LIMIT = 8 * 1024 * 1024

/** The {@link Prefix} of a serialized request body, or nothing for one too
 * large to read. `turn` is the text sent for this request alone, after the
 * transcript: no later request begins with it. */
export let fingerprint = async (
  serialized: string,
  boundary: Prefix['boundary'],
  shape: Prefix['shape'],
  account?: string,
  turn: string[] = [],
): Promise<Prefix | undefined> => {
  if (serialized.length > LIMIT) return
  let at = performance.now()
  let body = obj(JSON.parse(serialized))
  let blocks: unknown[] = []
  let marks: [number, string][] = []
  // The transcript's own mark: one after it, on the CLI's closing system
  // message, names a prefix no later request begins with.
  let end = 0
  let push = (value: unknown, role?: unknown, opens?: boolean) => {
    let { cache_control: mark, ...rest } = obj(value)
    blocks.push([role, opens, mark == null ? value : rest])
    if (mark == null) return
    marks.push([blocks.length - 1, lifetime(mark)])
    if (role != 'system') end = blocks.length
  }
  for (let tool of list(body.tools)) push(tool)
  let tools = blocks.length
  for (let block of list(body.system ?? body.instructions)) {
    if (boundary != 'claude-client' || !billing(block)) push(block)
  }
  let system = blocks.length
  for (let message of list(body.messages ?? body.input)) {
    let { content, role, ...rest } = obj(message)
    if (!Array.isArray(content) || Object.keys(rest).length) push(message)
    else content.forEach((block, i) => push(block, role, i == 0))
  }
  if (body.cache_control != null) {
    marks.push([blocks.length - 1, lifetime(body.cache_control)])
    end = blocks.length
  }
  if (!end) {
    let own = turn.filter(Boolean).map((t) => JSON.stringify(t).slice(1, -1))
    end = blocks.findLastIndex((block) => {
      let said = JSON.stringify(block)
      return !own.some((text) => said.includes(text))
    }) + 1
  }
  let last = ''
  let chain = (await Promise.all(blocks.map(digest)))
    .map((hash) => last = sha256(last + hash).slice(0, 16))
  return {
    boundary,
    shape,
    ...typeof body.model == 'string' ? { model: body.model } : {},
    ...account ? { account } : {},
    chain,
    end: end || blocks.length,
    tools,
    system,
    marks,
    settings: (await digest([
      body.betas,
      body.thinking,
      body.output_config,
      body.context_management,
      body.reasoning,
      body.tool_choice,
      body.prompt_cache_key,
      body.prompt_cache_retention,
      body.session_id,
      body.response_format,
      body.text,
      body.service_tier,
      body.parallel_tool_calls,
    ])).slice(0, 16),
    ...body.previous_response_id != null || obj(body.thread).type == 'continue'
      ? { continued: true }
      : {},
    bytes: utf8.encode(serialized).length,
    ms: Math.round((performance.now() - at) * 1000) / 1000,
  }
}

/** `prefix` as it is kept, its first `kept` blocks being the ones the request
 * before it sent too. A continued one keeps no hashes: nothing is compared
 * with it. */
export let keptPrefix = (
  { chain, end, ...prefix }: Prefix,
  kept = 0,
): KeptPrefix => {
  kept = prefix.continued ? 0 : Math.min(kept, end)
  return {
    ...prefix,
    blocks: chain.length,
    kept,
    ...kept ? { base: chain[kept - 1] } : {},
    tail: prefix.continued ? [] : chain.slice(kept, end),
  }
}

/** How many leading blocks of `kept` the request `after` sent again, or
 * nothing where they part before the blocks `kept` holds hashes for, which
 * the request before it holds. */
export let sharedBlocks = (
  after: Prefix,
  kept: KeptPrefix,
): number | undefined => {
  if (kept.kept && after.chain[kept.kept - 1] != kept.base) return
  let i = kept.tail.findIndex((hash, i) => after.chain[kept.kept + i] != hash)
  return kept.kept + (i < 0 ? kept.tail.length : i)
}

/** Whether two requests can be compared: whole ones, recorded alike. */
export let comparable = (before: KeptPrefix, after: Prefix): boolean =>
  !before.continued && !after.continued &&
  before.boundary == after.boundary && before.shape == after.shape

/** Compare a request with the one before it, given how many blocks they share
 * ({@link sharedBlocks}); where that is unknown, the difference is `under` the
 * blocks the earlier one kept. */
export let comparePrefix = (
  before: KeptPrefix | undefined,
  after: Prefix | undefined,
  shared?: number,
  under?: number,
): PrefixComparison => {
  if (after?.continued) return { relation: 'continued' }
  if (!before || !after || !comparable(before, after)) {
    return { relation: 'unknown' }
  }
  let of = before.kept + before.tail.length
  let changed = shared == null || shared < of
  // The transcript's mark moves with it, so its place is `moved`'s to say.
  let marks = ({ marks }: { marks: Prefix['marks'] }, end: number) =>
    JSON.stringify([
      marks.filter(([i]) => i < end - 1),
      marks.find(([i]) => i == end - 1)?.[1],
    ])
  let section = (i: number) =>
    i < after.tools ? 'tool' : i < after.system ? 'system' : 'message'
  return {
    relation: before.model != after.model || before.account != after.account
      ? 'namespace'
      : changed
      ? 'changed'
      : 'same',
    ...!changed
      ? {}
      : shared == null
      ? { under }
      : { first: shared, section: section(shared) },
    of,
    moved: after.end - of,
    ...marks(before, of) != marks(after, after.end)
      ? { marksChanged: true }
      : {},
    ...before.settings != after.settings ? { settingsChanged: true } : {},
  }
}

/** Tell `req.onPrefix` what one serialized body sent. A diagnostic must never
 * stop a send, so one that fails is absent. */
export let observePrefix = async (
  req: Request,
  body: string,
  shape: Prefix['shape'],
): Promise<PrefixAttempt | undefined> => {
  if (!req.onPrefix) return
  let attempt: PrefixAttempt = {}
  try {
    attempt.prefix = await fingerprint(
      body,
      'serialized',
      shape,
      undefined,
      req.turnContext?.flatMap((i) => 'text' in i ? [String(i.text)] : []),
    )
    req.onPrefix(attempt)
  } catch { /* evidence unavailable */ }
  return attempt
}
