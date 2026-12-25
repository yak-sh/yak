// What an OpenAI organization spent, read with an admin key: each day's cost
// by project and line item (`/organization/costs`), the usage behind it by API
// key and model (`/organization/usage/*`), and the names of the projects and
// keys. `orgRead` is the one call at the provider's boundary, a read of one
// page; `orgSpend` pages and sums through any `Read`, so the admin key and a
// test's fixture serve it alike.

import {
  asking,
  type Heard,
  reached,
  READ,
  refusedBy,
} from '@yaks/model/asking'

/** The organization reads `orgRead` makes: costs, the usage of what we call,
 * and the projects and their keys, which name them. */
let PATHS =
  /^(costs|usage\/(completions|images|embeddings|audio_speeches|audio_transcriptions)|projects|projects\/proj_[A-Za-z0-9_-]{1,120}\/api_keys)$/

export let orgPath = (path: unknown): path is string =>
  typeof path == 'string' && PATHS.test(path)

/** One page of the organization read at `path`, with `query` as OpenAI takes
 * it (`group_by` repeated). The admin key goes nowhere else. */
export let orgRead = async (
  admin: string,
  path: string,
  query: [string, string][],
  send: typeof fetch = fetch,
  heard?: Heard,
): Promise<unknown> => {
  if (!orgPath(path)) throw new Error(`No OpenAI organization read ${path}`)
  let url = new URL(`https://api.openai.com/v1/organization/${path}`)
  for (let [k, v] of query) url.searchParams.append(k, v)
  return await asking({
    service: 'openai',
    name: 'organization',
    ...READ,
    attemptTimeout: 20_000,
  }, async (signal) => {
    let response = await reached(send, url, {
      headers: { authorization: `Bearer ${admin}` },
      redirect: 'manual',
      signal,
    }, `OpenAI ${path}`)
    let body = await response.json().catch(() => null) as
      | { error?: { message?: unknown } }
      | null
    if (!response.ok) {
      let said = body?.error?.message
      throw refusedBy(
        response.status,
        `OpenAI ${path} returned ${response.status}${
          typeof said == 'string' ? `: ${said.slice(0, 300)}` : ''
        }`,
      )
    }
    return body
  }, heard)
}

/** A page reader: `orgRead` with its key, or a fixture. */
export type Read = (path: string, query: [string, string][]) => Promise<unknown>

type Page = {
  data?: Record<string, unknown>[]
  has_more?: boolean
  next_page?: string | null
  last_id?: string | null
}

/** Every bucket or row of a read, page by page: buckets follow
 * `next_page`, lists follow `last_id`. */
let all = async (read: Read, path: string, query: [string, string][]) => {
  let rows: Record<string, unknown>[] = []
  let more: [string, string][] = []
  for (;;) {
    let page = await read(path, [...query, ...more]) as Page
    rows.push(...page.data ?? [])
    if (!page.has_more) return rows
    let next = page.next_page ?? page.last_id
    if (!next) return rows
    more = [[page.next_page ? 'page' : 'after', next]]
  }
}

type Result = Record<string, unknown>
type Bucket = { start_time: number; results?: Result[] }

/** Every result of a bucketed read, each with its UTC day. */
let results = async (
  read: Read,
  path: string,
  query: [string, string][],
) =>
  (await all(read, path, query) as Bucket[]).flatMap((b) =>
    (b.results ?? []).map((r): Result => ({
      ...r,
      day: new Date(b.start_time * 1000).toISOString().slice(0, 10),
    }))
  )

/** One line of a breakdown: what it is, what it cost, and for a key, the
 * project it belongs to and its calls. */
export type Row = {
  name: string
  id?: string
  project?: string
  dollars: number
  requests?: number
  images?: number
}

export type Spend = {
  from: string
  until: string
  dollars: number
  days: Row[]
  models: Row[]
  projects: Row[]
  /** Each key's cost, estimated: each of its project's line items shared
   * among the keys that called that model by their requests. */
  keys: Row[]
}

/** The model a line item is of: `gpt-image-1, output` is gpt-image-1. */
export let itemModel = (item: string): string => item.split(',')[0].trim()

let sum = <T>(rows: T[], key: (r: T) => string, value: (r: T) => number) => {
  let m = new Map<string, number>()
  for (let r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + value(r))
  return m
}

let ranked = (rows: Row[]) =>
  rows.filter((r) => r.dollars > 0.005 || r.requests)
    .sort((a, b) => b.dollars - a.dollars)

let USAGE = ['completions', 'images', 'embeddings', 'audio_speeches']

/** What the organization spent from `from` through `until`, UTC days. */
export let orgSpend = async (
  read: Read,
  from: string,
  until: string,
): Promise<Spend> => {
  let start = Date.parse(`${from}T00:00:00Z`) / 1000
  let end = Date.parse(`${until}T00:00:00Z`) / 1000 + 86_400
  let window: [string, string][] = [
    ['start_time', String(start)],
    ['end_time', String(end)],
    ['bucket_width', '1d'],
  ]
  let [costs, projects, ...used] = await Promise.all([
    results(read, 'costs', [
      ...window,
      ['group_by', 'project_id'],
      ['group_by', 'line_item'],
      ['limit', '180'],
    ]),
    all(read, 'projects', [['limit', '100'], ['include_archived', 'true']]),
    ...USAGE.map((kind) =>
      results(read, `usage/${kind}`, [
        ...window,
        ['group_by', 'project_id'],
        ['group_by', 'api_key_id'],
        ['group_by', 'model'],
        ['limit', '31'],
      ])
    ),
  ])
  // OpenAI lists the keys of active projects only.
  let keyed = (await Promise.all(
    projects.filter((p) => p.status != 'archived').map((p) =>
      all(read, `projects/${p.id}/api_keys`, [['limit', '100']])
    ),
  )).flat()
  let projectName = new Map(projects.map((p) => [p.id, String(p.name)]))
  let keyName = new Map(keyed.map((k) => [k.id, String(k.name ?? k.id)]))
  let cost = costs.map((c) => ({
    day: String(c.day),
    project: String(c.project_id ?? ''),
    item: String(c.line_item ?? ''),
    dollars: Number((c.amount as { value?: unknown })?.value ?? 0),
  }))
  let calls = used.flat().map((u) => ({
    project: String(u.project_id ?? ''),
    key: String(u.api_key_id ?? ''),
    model: String(u.model ?? ''),
    requests: Number(u.num_model_requests ?? 0),
    images: Number(u.images ?? 0),
  }))
  // A project's line item of model M is shared among its keys by their
  // requests of M; one whose model no usage names, by all their requests.
  let share = (project: string, model: string) => {
    let of = calls.filter((c) => c.project == project)
    let same = of.filter((c) =>
      c.model && (model.startsWith(c.model) || c.model.startsWith(model))
    )
    let by = sum(same.length ? same : of, (c) => c.key, (c) => c.requests)
    let total = [...by.values()].reduce((a, b) => a + b, 0)
    return [...by].map(([key, n]) => [key, total ? n / total : 0] as const)
  }
  let keyDollars = new Map<string, number>()
  for (let c of cost) {
    for (let [key, part] of share(c.project, itemModel(c.item))) {
      keyDollars.set(key, (keyDollars.get(key) ?? 0) + c.dollars * part)
    }
  }
  let keyCalls = new Map<string, typeof calls[number]>()
  for (let c of calls) {
    let was = keyCalls.get(c.key)
    keyCalls.set(c.key, {
      ...c,
      requests: (was?.requests ?? 0) + c.requests,
      images: (was?.images ?? 0) + c.images,
    })
  }
  let rows = (m: Map<string, number>, name = (k: string) => k): Row[] =>
    ranked([...m].map(([k, dollars]) => ({ name: name(k), id: k, dollars })))
  return {
    from,
    until,
    dollars: cost.reduce((a, c) => a + c.dollars, 0),
    days: [...sum(cost, (c) => c.day, (c) => c.dollars)].sort()
      .map(([name, dollars]) => ({ name, dollars })),
    models: rows(sum(cost, (c) => itemModel(c.item), (c) => c.dollars)),
    projects: rows(
      sum(cost, (c) => c.project, (c) => c.dollars),
      (id) => projectName.get(id) ?? (id || '(none)'),
    ),
    keys: ranked([...keyCalls].map(([id, c]) => ({
      name: keyName.get(id) ?? (id || '(no key)'),
      id,
      project: projectName.get(c.project) ?? c.project,
      dollars: keyDollars.get(id) ?? 0,
      requests: c.requests,
      images: c.images,
    }))),
  }
}

let money = (n: number) => `$${n.toFixed(2)}`

/** The breakdown as text: the total, then a table each, every table but the
 * days cut to its `top` rows and a line for the rest. */
export let spendLines = (s: Spend, top = 12): string => {
  let line = (r: Row, extra?: (r: Row) => string) =>
    `  ${money(r.dollars).padStart(9)}  ${r.name}${
      r.id && r.id != r.name ? ` (${r.id})` : ''
    }${extra ? extra(r) : ''}`
  let table = (
    title: string,
    rows: Row[],
    extra?: (r: Row) => string,
    most = top,
  ) => {
    let rest = rows.slice(most)
    return [
      `${title}:`,
      ...rows.slice(0, most).map((r) => line(r, extra)),
      ...rest.length
        ? [line({
          name: `${rest.length} more`,
          dollars: rest.reduce((a, r) => a + r.dollars, 0),
        })]
        : [],
    ].join('\n')
  }
  return [
    `${money(s.dollars)} from ${s.from} through ${s.until}`,
    table('By day', s.days, undefined, Infinity),
    table('By model', s.models),
    table('By project', s.projects),
    table(
      'By API key (estimated)',
      s.keys,
      (r) =>
        ` · ${r.project} · ${r.requests} requests${
          r.images ? `, ${r.images} images` : ''
        }`,
    ),
  ].join('\n\n')
}
