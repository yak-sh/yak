import type { Bundle, Comp, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { and, eq, fields, ge, limit, or, order, present } from '@yaks/query'
import {
  and as both,
  col,
  eq as same,
  type Expr,
  fn,
  ge as atLeast,
  gt,
  lit,
  notNull,
  select,
  sub,
  table,
  when,
} from '@yaks/sql/core'
import { SESSION } from './comp.ts'

let CONNECTED = 'connected_work'
let RUNNING = 5 * 60_000
let RECENT = 24 * 60 * 60_000
let MOST = 10

let time = (at: unknown) => typeof at == 'string' ? Date.parse(at) : NaN

/** A connector can observe its tool's standing, and the time it observed it. */
export let connectedStanding = (work: Comp, now: number): string => {
  let started = time(work.started)
  if (time(work.finished) >= started) return 'finished'
  return started + RUNNING > now ? 'running' : 'unknown'
}

/** The same tool standing in a graph read. A clock-relative read is dynamic. */
export let connectedWorkStatus = {
  tag: 'text' as const,
  values: ['running', 'finished', 'unknown'],
  expr: (owner: Expr): Expr => {
    let started = col('started', 'w')
    let finished = col('finished', 'w')
    let cutoff = fn(
      'strftime',
      lit('%Y-%m-%dT%H:%M:%fZ'),
      lit('now'),
      lit(`-${RUNNING / 1000} seconds`),
    )
    return sub(select({
      cols: [when([
        [both(notNull(finished), atLeast(finished, started)), lit('finished')],
        [gt(started, cutoff), lit('running')],
      ], lit('unknown'))],
      from: table(CONNECTED, 'w'),
      where: same(col('entity', 'w'), owner),
    }))
  },
}

let tool = (s: string) =>
  s == 'running'
    ? 'tool running'
    : s == 'finished'
    ? 'last tool finished'
    : 'tool outcome unknown'

let said = (v: unknown): string =>
  typeof v == 'string' ? v.replace(/\s+/g, ' ').trim() : ''

/** One bounded read for the connector observations in an operator's context. */
export let recentConnected = async (
  graph: Graph,
  who: string,
  now: number,
): Promise<string[]> => {
  if (!who || !graph.vocab.comp(CONNECTED)) return []
  let person = (await graph.address([who])).get(who) ?? who
  let cutoff = new Date(now - RECENT).toISOString()
  let rows = await graph.read(and(
    present(SESSION),
    eq(`${CONNECTED}.person`, person),
    or(ge(`${CONNECTED}.started`, cutoff), ge(`${CONNECTED}.finished`, cutoff)),
    order(`-${CONNECTED}.started`),
    limit(MOST),
    fields(
      'entity',
      `${CONNECTED}.agent`,
      `${CONNECTED}.app`,
      `${CONNECTED}.scope`,
      `${CONNECTED}.started`,
      `${CONNECTED}.finished`,
      'brief.text',
    ),
  ))
  let name = human(graph.vocab)
  let line = (row: Bundle) => {
    let work = row[CONNECTED] as Comp
    let status = connectedStanding(work, now)
    let at = status == 'finished' ? work.finished : work.started
    return '- ' + [
      name(row),
      said(work.agent),
      said(work.app),
      work.scope == 'connection' ? 'connection activity' : '',
      tool(status),
      said(at),
      said((row.brief as Comp | undefined)?.text),
    ].filter(Boolean).join(' — ')
  }
  return rows.length ? ['', '## Recent connected work', ...rows.map(line)] : []
}
