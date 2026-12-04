/** @jsxImportSource react */
import { awake, type Ent } from '../../types.ts'
import { ent, sessionDetail } from '../../live.ts'
import { block } from '@yaks/ui'
import { Entity } from '../Entity.tsx'
import { useQueryResult } from '../useQuery.ts'
import { applicable } from '../registry.ts'
import { tabOffers } from '../offers.ts'
import { Waiting } from '../inspect.tsx'
import { Answer } from '@yaks/ux'
import { answeredOf, retryOf } from '../answered.ts'
import type { QueryResult } from '../useQuery.ts'

// The Project Cockpit (D-14587): a project's facets in a fixed grid —
// Boards, a cell for each tab a package offers on it, then Sessions · Lately —
// the same vocabulary in the same order on every project, so the eye
// learns one layout. Every cell is a LIVE QUERY rendered through the shared
// rows at summary density (--density, styles.css): membership is never
// stored, exactly as a board's isn't, and each row keeps List.Tile's click
// and menu contract — the cockpit arranges renderers, it adds none. An
// offered tab's cell draws the project in that view with `limit` in its
// context, under the tab's name and what waits there.

let Frame = block('div', 'Dash', {
  Cell: 'section',
  Name: 'h2',
  Badge: 'span',
  Rows: 'div',
  More: 'div',
})
let { Cell, Name, Badge, Rows, More } = Frame

// Enough to glance; the facet's own view holds the rest.
let CAP = 8
// The claims whose sessions the sessions facet may draw.
let CLAIMS = 32

// The first of a cell's reads the server refused.
let refusedRead = (reads: QueryResult[]) =>
  reads.find((r) => r.subscription?.state.status == 'failed')?.subscription

let Facet = (
  { name, ids, badge, reads = [] }: {
    name: string
    ids: string[]
    badge?: number
    reads?: QueryResult[]
  },
) => (
  <Cell>
    <Name>
      {name}
      {(badge ?? 0) > 0 && <Badge>{badge}</Badge>}
    </Name>
    <Answer
      answered={answeredOf(ids, {
        ready: reads.every((r) => r.ready),
        subscription: refusedRead(reads),
      })}
      empty={`No ${name.toLowerCase()}`}
      failed={`${name} could not load.`}
      retry={retryOf(refusedRead(reads))}
    >
      {(shown) => (
        <Rows>
          {shown.slice(0, CAP).map((id) => (
            <Entity key={id} eid={id} view='List.Tile' />
          ))}
          {shown.length > CAP && <More>+{shown.length - CAP} more</More>}
        </Rows>
      )}
    </Answer>
  </Cell>
)

// The sessions serving this project: each through the task it claimed last,
// filed here. Awake first.
export let sessionsOf = (
  e: Ent,
  sessions: Ent[],
  claims: Ent[],
) => {
  let jobs = new Map<string, Ent>()
  for (let task of claims) {
    if (!task.task || !task.claim) continue
    let prior = jobs.get(task.claim.session)
    if (
      !prior || String(task.claim.at ?? '') >
        String(prior.claim?.at ?? '')
    ) jobs.set(task.claim.session, task)
  }
  return sessions
    .filter((s) => {
      let job = jobs.get(s.eid)
      return job?.filed?.project == e.eid
    })
    .sort((a, b) => Number(awake(b)) - Number(awake(a)) || b.num - a.num)
}

export let Dashboard = ({ e }: { e: Ent }) => {
  // The sessions facet asks only for what it draws: the newest claims on
  // this project's tasks, then the sessions holding them, projected to the
  // row columns and none of the history behind them (live.ts sessionDetail).
  let boards = useQueryResult(`.board.query~=${e.eid}`)
  let claims = useQueryResult(
    `.claim&.filed.project=${e.eid}&.order=-claim.at&.limit=${CLAIMS}` +
      '&.fields=task.status,claim.session,claim.at,filed.project',
  )
  let holders = [
    ...new Set(claims.eids.map((eid) => ent(eid).claim?.session)),
  ].filter((s): s is string => !!s)
  let sessions = useQueryResult(
    holders.length ? `${sessionDetail}&.entity.eid=${holders.join(',')}` : '',
    holders.length > 0,
  )
  // This facet paints eight rows, so stream only its eight warmest. Fetching
  // every task in every project card made the root canvas discard megabytes.
  // Its sub-projects' tasks are its own.
  let tasks = useQueryResult(
    `.task&.filed.project->${e.eid}&.order=hot&.limit=${CAP}`,
  )
  let views = applicable(e)
  let offered = tabOffers().filter((t) => views.includes(t.view))
  return (
    <Frame>
      <Facet name='boards' ids={boards.eids} reads={[boards]} />
      {offered.map((t) => (
        <Cell key={t.view}>
          <Name>
            {t.view.toLowerCase()}
            <Waiting offer={t} eid={e.eid}>{(n) => <Badge>{n}</Badge>}</Waiting>
          </Name>
          <Entity eid={e.eid} view={t.view} limit={CAP} />
        </Cell>
      ))}
      <Facet
        name='sessions'
        reads={[sessions, claims]}
        ids={sessionsOf(
          e,
          sessions.eids.map(ent),
          claims.eids.map(ent),
        ).map((s) => s.eid)}
      />
      <Facet name='lately' reads={[tasks]} ids={tasks.eids} />
    </Frame>
  )
}
