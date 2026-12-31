// Bug tools speak the same graph queries and mark patches as every other door.

import { type Bundle, type Graph, reduced } from '@yaks/graph'
import { argsOf, referenced, who } from '@yaks/graph/call'
import { minted } from '@yaks/graph/identity'
import type { Runs } from '@yaks/graph/tools'
import {
  after as past,
  and,
  count,
  eq,
  every,
  fields,
  limit,
  list,
  order,
  orderOf,
  parse,
  present,
  type Query,
  stringify,
  want,
} from '@yaks/query'
import { unreachable } from '@yaks/process/http'
import { refuse, rejected } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { said as saying } from '@yaks/tools'
import { valued } from '@yaks/tools/value'
import { comp, str } from './model.ts'
import { type Options, read } from './routes.ts'
import {
  drop,
  mark as upstream,
  type Reached,
  request,
  retry,
} from './remote.ts'
import { errors } from './errors.ts'
import { type Explanation, explanation, replacing } from './resolution.ts'
import { survivor } from './merge.ts'
import { occurring } from './reading.ts'
import { bugsIn, everywhere } from './everywhere.ts'
import { type Bundles, unbundledRow } from './bundled.ts'

/** The part of a store the bug tools read and mark: this graph, or the box
 * tracker's graph over its wire. */
type Store = Pick<Graph, 'vocab' | 'get' | 'read' | 'address'> & {
  /** how many entities a query selects, where the store is not a graph that
   * counts its own rows */
  count?: (q: Query) => Promise<number>
  rows?: Graph['rows']
  /** apply a mark's patch where the store keeps it, or hand it back for the
   * runner to apply here */
  mark?: (bundles: Partial<Bundle>[]) => Promise<void>
}

/** A page of Operator turn parts: one turn's in order, anything wider the
 * newest first. It asks for the time it sorts by, so a page past the cursor
 * starts at the cursor's time in the index: asked for no component, each page
 * read every entity the tracker holds (bug 7511b322). */
export let turnParts = (
  { turn, session, phase, cursor }: {
    turn?: string
    session?: string
    phase?: string
    cursor?: string
  },
  n: number,
): Query =>
  and(
    present('turn_part.at'),
    ...turn ? [eq('turn_part.turn', turn)] : [],
    ...session ? [eq('turn_part.session', session)] : [],
    ...phase ? [eq('turn_part.phase', phase)] : [],
    fields('turn_part'),
    order(turn ? 'turn_part.at' : '-turn_part.at'),
    ...cursor ? [past(cursor)] : [],
    limit(n),
  )

/** The box tracker's graph at `url`, read through its `/query` and marked
 * through its `/apply`, in this graph's vocabulary, as the run `via` names in
 * `x-via`, which that graph's door signs its marks with (@yaks/api `asking`).
 * A reference resolves the way that graph resolves one in a query. */
export let wire = (
  url: string,
  vocab: Graph['vocab'],
  go: typeof fetch = fetch,
  via?: string,
): Store => {
  let at = (path: string) => `${url.replace(/\/$/, '')}${path}`
  let send = async (path: string, body: unknown) => {
    let response = await go(at(path), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...via ? { 'x-via': via } : {},
      },
      body: JSON.stringify(body),
    }).catch((error) => {
      // The box tracker is down or restarting, which its own unit reports.
      if (!unreachable(error)) throw error
      throw new CallError('box', `${url} did not answer ${path}; try again`)
    })
    let said = await response.json().catch(() => null) as
      | { message?: string; error?: string; count?: number }
      | null
    // A refusal of what was asked is the box's own answer; any other failure
    // names where it failed.
    let why = said?.message ?? said?.error
    if (response.status == 400 && why) throw new CallError('bug', why)
    if (!response.ok) {
      throw new CallError('box', `${url} failed ${path} (${response.status})`)
    }
    return said
  }
  let read = async (q: string | Query): Promise<Bundle[]> => {
    let rows = await send('/query', stringify(q))
    if (!Array.isArray(rows)) {
      throw new CallError('box', `${url} answered no rows`)
    }
    return rows
  }
  return {
    vocab,
    read: read as Graph['read'],
    get: ((eids: string[], comps?: string[]) =>
      eids.length
        ? read(and(
          eq('entity.eid', list(...eids)),
          ...comps ? comps.map(want) : [every()],
        ))
        : []) as Graph['get'],
    address: async (ids: string[]) =>
      new Map(
        await Promise.all(ids.map(async (id) => {
          let rows = await read(and(eq('entity.eid', id), fields('entity.eid')))
          return [id, rows.length == 1 ? rows[0].entity.eid : id] as const
        })),
      ),
    count: async (q) => Number((await send('/query', stringify(q)))?.count),
    mark: async (bundles) => {
      await send('/apply', bundles)
    },
  }
}

let counted = async (g: Store, q: Query): Promise<number> =>
  g.count
    ? g.count(q)
    : (reduced('count', await g.rows!(q)) as { count: number }).count

// A bug, named by its eid or by one of its occurrences' (as a support
// thread or a report names the occurrence it filed).
let one = async (g: Store, eid: string): Promise<Bundle> => {
  let row = await survivor(g, eid)
  let of = !row?.bug && str(comp(row, 'error').bug)
  if (of) row = await survivor(g, of)
  if (!row?.bug) throw new CallError('bug', `not a bug: ${eid}`)
  return row
}

/** Bug reads preserve caller ordering, defaulting to worst first. */
export let bugs = (
  g: Pick<Store, 'read'>,
  query: Query,
  count = 50,
): Bundle[] | Promise<Bundle[]> =>
  g.read(and(
    present('bug'),
    ...query.clauses,
    every(),
    ...orderOf(query) ? [] : [order('-bug.hits')],
    limit(count),
  ))

/** A bug read: the bug, a page of its retained occurrences, newest first,
 * and the requests they ran during; how many occurrences it retains; and,
 * where older ones remain, the last one read, which `after` reads past. */
export type Shown = {
  rows: Bundle[]
  occurrences: number
  next?: string
  attempts?: Bundle[]
}

// Who wrote each part of a row's values, which says nothing of the failure. A
// bug seen on many days keeps enough of it to push its occurrences' stacks out
// of the answer a model is sent whole.
let evidence = ({ authorship: _, ...row }: Bundle): Bundle => row as Bundle

/** A bug and its `size` newest retained occurrences past the one `cursor`
 * names, at most 100, with no copies written locally. */
export let bug = async (
  g: Store,
  input: string,
  size = 5,
  cursor?: string,
): Promise<Shown> => {
  let [eid] = await referenced(g, [input], 'bug')
  let row = await one(g, eid)
  let n = Math.min(Math.max(size, 1), 100)
  let read = await g.read(and(
    ...occurring(row.entity.eid).clauses,
    ...cursor ? [past(cursor)] : [],
    limit(n + 1),
  ))
  let page = read.slice(0, n)
  let requests = [
    ...new Set(
      page.map((e) => str(comp(e, 'during').request)).filter(Boolean),
    ),
  ]
  let companions = requests.length ? await g.get(requests, ['request']) : []
  let attempts = !cursor && g.vocab.comp('fix_attempt')
    ? await g.read(
      and(
        eq('fix_attempt.bug', row.entity.eid),
        fields('fix_attempt'),
        limit(100),
      ),
    )
    : []
  return {
    rows: [row, ...page, ...companions].map(evidence),
    ...attempts.length ? { attempts } : {},
    occurrences: await counted(
      g,
      and(eq('error.bug', row.entity.eid), count()),
    ),
    ...read.length > n ? { next: page[n - 1].entity.eid } : {},
  }
}
// What a mark writes on its bug: a resolution with its explanation, an
// archival with its reason, or a reopening, which takes the resolution back.
let written = (
  name: 'resolved' | 'archived' | 'reopened',
  said: Record<string, string | boolean>,
): Partial<Bundle> =>
  name == 'reopened'
    ? { resolved: null }
    : { [name]: name == 'resolved' ? replacing(said) : said }
let answer = (
  call: Bundle,
  data: Record<string, unknown>,
  source = 'box',
): Bundle[] => [valued(call, { source, ...data })]

/** The tools' options: the tracker the host lends, which is then the only one
 * read; else the tracker's remote, the store a call naming no
 * source reads and marks (`box` unless said), the box tracker's graph where
 * this one holds no bugs, and the checkout whose commits a resolution names,
 * where a short sha is resolved through the host's `commits` function. */
export type ToolOptions = Options & {
  /** the tracker a host lends one caller's view, such as the platform admin's
   * turn over a space's Operator store */
  tracker?: () => Reached
  source?: 'box' | 'yaks.app'
  /** the base URL of the box tracker's graph, such as
   * `http://127.0.0.1:5175`; without it the box is this graph */
  box?: string
  commits?: (sha: string) => Promise<string[]>
  /** the maps each yaks.app Worker version shipped with, which bug_show
   * reads its occurrences' frames through */
  bundles?: Bundles
}

export let runs = (
  host: { fetch?: typeof fetch } = {},
  options: ToolOptions = {},
  go: typeof fetch = host.fetch ?? fetch,
): Runs => {
  let source = (call: Bundle) =>
    options.tracker
      ? 'yaks.app'
      : str(argsOf(call).source) || options.source || 'box'
  // The yaks.app tracker: the one lent, else the remote the config names.
  let reached = (): Reached =>
    options.tracker?.() ?? { remote: options.remote ?? {}, fetch: go }
  // Where the box source reads and marks: the box tracker's graph when one is
  // named, as the run that called, else this graph, whose runner applies the
  // marks a tool answers.
  let box = (g: Graph, call?: Bundle): Store =>
    options.box ? wire(options.box, g.vocab, go, call && who(call)?.via) : g
  // A resolution's commits by their full shas, a short one read as Git reads
  // it: 7 or more characters that start one commit in the checkout. One that
  // starts none or several is refused, saying which; a full sha is taken as
  // said. Without a resolver the commits stay as said, for the graph to read.
  let full = async (said: Partial<Explanation>) => {
    for (let k of ['since', 'fix'] as const) {
      let sha = said[k]
      if (
        !sha || !options.commits || /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)
      ) continue
      if (!/^[0-9a-f]{7,63}$/.test(sha)) {
        throw new CallError(
          k,
          `${k} ${sha} is not 7 or more hex characters of a sha`,
        )
      }
      let named = await options.commits(sha)
      if (named.length > 1) {
        throw new CallError(
          k,
          `${k} ${sha} starts ${named.length} commits (${
            named.join(', ')
          }); give more of its sha`,
        )
      }
      if (!named.length) throw new CallError(k, `${k} ${sha} names no commit`)
      said[k] = named[0]
    }
    if (said.since && said.since == said.fix) {
      throw new CallError(
        'since',
        `since and fix are both ${said.fix}: since is the commit that ` +
          'introduced the bug, so leave it out when that is unknown',
      )
    }
    return said
  }
  let mark =
    (name: 'resolved' | 'archived' | 'reopened') =>
    async (call: Bundle, here: Graph): Promise<Bundle[]> => {
      let args = argsOf(call)
      let remote = source(call) == 'yaks.app'
      let g = box(here, call)
      let [address] = remote
        ? [str(args.bug)]
        : await referenced(g, [str(args.bug)], 'bug')
      let eid = remote
        ? address
        : (await survivor(g, address))?.entity.eid ?? address
      let [bug] = remote ? [] : await g.read(and(
        eq('entity.eid', eid),
        present('bug'),
        fields('entity.eid'),
      ))
      if (!remote && !bug) throw new CallError('bug', `not a bug: ${eid}`)
      // A resolution carries its explanation to each store it marks, and an
      // archival its reason.
      let said: Record<string, string | boolean> = name == 'resolved'
        ? {
          ...await full(explanation(args)),
          ...typeof args.settle == 'boolean' ? { settle: args.settle } : {},
        }
        : name == 'archived' && args.reason != null
        ? { reason: String(args.reason) }
        : {}
      if (remote || options.remote) {
        try {
          let at = reached()
          let held = await upstream(
            at.remote,
            eid,
            name,
            at.fetch,
            said,
            remote && args.scope ? str(args.scope) : undefined,
          )
          if (!held && remote) throw Error('Remote tracker bug not found')
        } catch (error) {
          throw new CallError('remote', (error as Error).message)
        }
      }
      let patch = { entity: bug?.entity, ...written(name, said) } as Bundle
      if (bug && !g.mark) return [patch]
      if (bug) await g.mark!([patch])
      return answer(call, { bug: eid, mark: name }, source(call))
    }
  let remote = async (params: URLSearchParams) => {
    let at = reached()
    let result = await read(at, 'bugs', params, undefined, at.fetch)
    if (!result.ok) throw rejected(result.status, result.error)
    return result.value
  }
  return {
    admin_errors: async (call) => {
      if (!options.tracker && !options.remote) {
        throw refuse('access', 'only the platform’s admin reads its trackers')
      }
      let args = argsOf(call), at = reached()
      return [saying(
        call,
        await errors(str(args.since).trim() || undefined, at, {
          fetch: at.fetch,
          resolved: args.resolved === true,
        }),
      )]
    },
    bug_list: async (call, g) => {
      let args = argsOf(call)
      if (source(call) == 'yaks.app') {
        let query = str(args.query) || '.bug.status=open'
        let limit = Number(args.limit ?? 50)
        let at = reached()
        let { rows, unread } = await everywhere(
          at,
          (scope) => bugsIn(at, scope, query, limit, at.fetch),
          at.fetch,
        )
        return answer(
          call,
          { rows, ...unread.length ? { unread } : {} },
          'yaks.app',
        )
      }
      let rows = await bugs(
        box(g),
        parse(str(args.query) || '.bug.status=open'),
        Number(args.limit ?? 50),
      )
      return answer(call, { rows })
    },
    bug_show: async (call, g) => {
      let args = argsOf(call)
      let size = Number(args.limit ?? 5), cursor = str(args.after) || undefined
      if (source(call) == 'yaks.app') {
        let shown = await remote(
          new URLSearchParams({
            bug: str(args.bug),
            limit: String(size),
            ...cursor ? { after: cursor } : {},
            ...args.scope ? { scope: str(args.scope) } : {},
          }),
        ) as Shown
        let { bundles } = options
        if (bundles) {
          shown.rows = await Promise.all(
            shown.rows.map((row) => unbundledRow(row, bundles)),
          )
        }
        return answer(call, shown, 'yaks.app')
      }
      return answer(call, await bug(box(g), str(args.bug), size, cursor))
    },
    bug_resolve: mark('resolved'),
    bug_archive: mark('archived'),
    bug_reopen: mark('reopened'),
    tracker_turn: async (call) => {
      let args = argsOf(call)
      let turn = str(args.turn), session = str(args.session)
      let phase = str(args.phase), cursor = str(args.after)
      let n = Number(args.limit ?? 50)
      if (turn && !minted(turn)) {
        throw new CallError('turn', 'Name an Operator turn eid')
      }
      if (session && !minted(session)) {
        throw new CallError('session', 'Name an Operator session eid')
      }
      if (cursor && !minted(cursor)) {
        throw new CallError('after', 'Use the previous page’s next eid')
      }
      if (!Number.isSafeInteger(n) || n < 1 || n > 100) {
        throw new CallError('limit', 'limit must be 1..100')
      }
      let q = stringify(turnParts({ turn, session, phase, cursor }, n + 1))
      let found: Bundle[]
      try {
        let at = reached()
        let res = await request(
          at.remote,
          'query',
          new URLSearchParams({ q }),
          {},
          at.fetch,
        )
        if (!res.ok) {
          await res.body?.cancel()
          throw Error(`Remote tracker refused the turn read (${res.status})`)
        }
        found = await res.json()
        if (!Array.isArray(found)) {
          throw Error('Remote tracker answered no rows')
        }
      } catch (error) {
        throw new CallError('remote', (error as Error).message)
      }
      return answer(call, {
        rows: found.slice(0, n),
        ...found.length > n ? { next: found[n - 1].entity.eid } : {},
      }, 'yaks.app')
    },
    tracker_retry: async (call) => {
      let of = str(argsOf(call).of)
      let retried
      try {
        let at = reached()
        retried = await retry(at.remote, of, at.fetch)
      } catch (error) {
        throw new CallError('remote', (error as Error).message)
      }
      if (!retried) {
        throw new CallError(
          'refused',
          `${of} names no failed effect run in the platform tracker`,
        )
      }
      return answer(call, { of, retried }, 'yaks.app')
    },
    tracker_drop: async (call) => {
      let of = str(argsOf(call).of)
      let dropped
      try {
        let at = reached()
        dropped = await drop(at.remote, of, at.fetch)
      } catch (error) {
        throw new CallError('remote', (error as Error).message)
      }
      if (!dropped) {
        throw new CallError(
          'refused',
          `${of} names no effect run to drop in the platform tracker`,
        )
      }
      return answer(call, { of, dropped }, 'yaks.app')
    },
  }
}
