import type { Request, Usage } from './mod.ts'

/** Ordered block: section, digest of content (without the mark), mark digest. */
export type PrefixBlock = [string, string, string?]
export type Prefix = {
  boundary: 'serialized' | 'claude-client' | 'claude-input'
  shape: 'messages' | 'responses' | 'chat'
  model?: string
  account?: string
  blocks: PrefixBlock[]
  count: number
  automatic?: string
  settings?: string
  anchored?: boolean
  billingBlock?: string
  bytes: number
  ms: number
}
export type PrefixAttempt = {
  prefix?: Prefix
  message?: string
  usage?: Usage
  inferred?: boolean
  spoolBytes?: number
}

let utf8 = new TextEncoder()
let digest = async (value: unknown): Promise<string> => {
  let bytes = utf8.encode(JSON.stringify(value))
  let hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 16)
  return btoa(String.fromCharCode(...hash)).slice(0, 22)
}
let list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value]
let obj = (value: unknown): Record<string, unknown> =>
  value && typeof value == 'object' ? value as Record<string, unknown> : {}

/** The order used by Messages (tools, system, messages); responses and chat
 * have no explicit lookback marks here. Message role and grouping are data.
 * JSON property order is preserved. Limits bound processing and storage;
 * a capped projection cannot certify equality past its last captured block. */
export let fingerprint = async (
  serialized: string,
  boundary: Prefix['boundary'],
  shape: Prefix['shape'],
  account?: string,
): Promise<Prefix | undefined> => {
  if (serialized.length > 8 * 1024 * 1024) return
  let at = performance.now()
  let body = obj(JSON.parse(serialized))
  let blocks: [string, unknown, unknown?][] = []
  let push = (
    section: string,
    value: unknown,
    role?: unknown,
    first?: boolean,
  ) => {
    let { cache_control: mark, ...rest } = obj(value)
    blocks.push([section, [role, first, mark == null ? value : rest], mark])
  }
  for (let tool of list(body.tools)) push('tool', tool)
  let billing: unknown
  for (let system of list(body.system ?? body.instructions)) {
    if (
      boundary == 'claude-client' && billing == null &&
      typeof obj(system).text == 'string' &&
      String(obj(system).text).startsWith('x-anthropic-billing-header: ')
    ) {
      billing = system
    } else push('system', system)
  }
  for (let message of list(body.messages ?? body.input)) {
    let { content, role, ...rest } = obj(message)
    if (!Array.isArray(content) || Object.keys(rest).length) {
      push('message', message)
    } else {
      content.forEach((block, pos) => push('message', block, role, pos == 0))
    }
  }
  let count = blocks.length
  return {
    boundary,
    shape,
    account,
    model: typeof body.model == 'string' ? body.model : undefined,
    count,
    blocks: await Promise.all(
      blocks.slice(0, 768).map(async (
        [section, block, mark],
      ): Promise<PrefixBlock> => {
        let hash = await digest(block)
        return mark == null
          ? [section, hash]
          : [section, hash, await digest(mark)]
      }),
    ),
    automatic: body.cache_control == null
      ? undefined
      : await digest(body.cache_control),
    settings: await digest([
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
    ]),
    anchored: body.previous_response_id != null || undefined,
    billingBlock: billing == null ? undefined : await digest(billing),
    bytes: utf8.encode(serialized).length,
    ms: Math.round((performance.now() - at) * 1000) / 1000,
  }
}

/** A comparison describes the observed body, not a provider's internal key.
 * A moving rolling mark can coexist with identical overlapping content. */
export type PrefixComparison = {
  relation:
    | 'unknown'
    | 'namespace'
    | 'changed'
    | 'appended'
    | 'shortened'
    | 'identical'
  first?: number
  section?: string
  mark?: number
  marksChanged?: boolean
  billingChanged?: boolean
  settingsChanged?: boolean
  afterBreakpoint?: boolean
}
export let comparePrefix = (
  before?: Prefix,
  after?: Prefix,
): PrefixComparison => {
  if (
    !before || !after || before.shape != after.shape ||
    before.boundary != after.boundary
  ) return { relation: 'unknown' }
  let common = Math.min(before.blocks.length, after.blocks.length)
  let changed = -1, mark = -1
  for (let i = 0; i < common; i++) {
    let a = before.blocks[i], b = after.blocks[i]
    if (changed < 0 && (a[0] != b[0] || a[1] != b[1])) changed = i
    if (mark < 0 && a[2] != b[2]) mark = i
  }
  let complete = before.count == before.blocks.length &&
    after.count == after.blocks.length
  let namespace = before.model != after.model || before.account != after.account
  return {
    relation: namespace
      ? 'namespace'
      : changed >= 0
      ? 'changed'
      : !complete || before.anchored || after.anchored
      ? 'unknown'
      : before.count < after.count
      ? 'appended'
      : before.count > after.count
      ? 'shortened'
      : 'identical',
    ...changed >= 0
      ? {
        first: changed,
        section: after.blocks[changed][0],
        ...before.shape == 'messages' && !before.automatic &&
            !after.automatic && complete &&
            [before, after].every((p) => {
              let last = p.blocks.findLastIndex((b) => b[2] != null)
              return last >= 0 && last < changed
            })
          ? { afterBreakpoint: true }
          : {},
      }
      : {},
    ...mark >= 0 ? { mark } : {},
    marksChanged: mark >= 0 || before.automatic != after.automatic ||
      (complete &&
        [...before.blocks.slice(common), ...after.blocks.slice(common)].some((
          b,
        ) => b[2] != null)),
    ...before.settings != after.settings ? { settingsChanged: true } : {},
    ...before.billingBlock != after.billingBlock
      ? { billingChanged: true }
      : {},
  }
}

/** Capture one controlled serialization. A diagnostic must never stop a send. */
export let observePrefix = async (
  req: Request,
  body: string,
  shape: Prefix['shape'],
): Promise<PrefixAttempt | undefined> => {
  if (!req.onPrefix) return
  let attempt: PrefixAttempt = {}
  try {
    attempt.prefix = await fingerprint(body, 'serialized', shape)
    req.onPrefix(attempt)
  } catch { /* evidence unavailable */ }
  return attempt
}
