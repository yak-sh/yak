/** @jsxImportSource react */
import { adopt, parse } from '@yaks/query'
import { vocab } from '../../types.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Change, type Ent, statusOf } from '../../types.ts'
import {
  acceptedOnly,
  boardTally,
  byPriority,
  byWarmth,
  clientSubscription,
  ent,
  foldFor,
  mutate,
  myClient,
  statuses,
  subWindow,
  useHold,
  uuid,
} from '../../live.ts'
import { spec, taskChanges } from '../../client.ts'
import { fieldsOf, orderOf, parseQuery, windowOf } from '../../query.ts'
import { drafts, useDraft } from '@yaks/draft/input'
import { bundlesOf } from '../../wire.ts'
import { editKeys } from '@yaks/ux/edit-keys'
import { useBoardTally } from '../subscriptions.ts'
import { answeredOf, retryOf } from '../answered.ts'
import { block, Field, Notice } from '@yaks/ui'
import { Answer } from '@yaks/ux'
import { Dot } from '../Dot.tsx'
import { Prio } from '../Prio.tsx'
import { useFilteredQuery } from '../Filter.tsx'
import { dragData } from '../drag.ts'
import { Entity } from '../Entity.tsx'
import { useCut, usePage } from '../useQuery.ts'

let Frame = block('div', 'Board', {
  Col: 'div',
  ColName: 'div',
  Count: 'span',
  Scroll: 'div',
  Item: 'div',
  Add: 'div',
  More: 'button',
  Chips: 'div',
  Chip: 'span',
})
let { Col, ColName, Count, Scroll, Item, Add, More, Chips, Chip } = Frame

// A column asks for a screenful, not a 400-row page sorted after delivery.
// Priority ordering belongs before the server window; explicit saved bounds
// are ceilings, so scrolling never widens a deliberately limited board.
export let columnLine = (q: string, status: string, limit: number): string => {
  if (!q.trim()) return ''
  let preds = parseQuery(q)
  let bound = windowOf(preds).limit
  let fields = fieldsOf(preds) ? '' : '&.fields=' + [
    'doc.title',
    'task.status',
    'filed.priority',
    'filed.project',
    'filed.domain',
    'filed.assignee',
    'claim.session',
    'completed.at',
    'cancelled.at',
    'blocked.on',
    'snoozed.until',
    'resurfaced.at',
    'created.at',
    'created.by',
    'updated.at',
    'updated.by',
    'proposed.at',
    'decided.verdict',
  ].join(',')
  return acceptedOnly(q) + '&.task&.task.status=' + status +
    (orderOf(preds) ? '' : '&.order=filed.priority') +
    '&.limit=' + Math.min(bound ?? Infinity, limit) + fields
}

// A board as kanban over its saved QUERY (board.query, query.ts grammar):
// membership is never stored, a task is here because it matches. Columns
// derived from task status, ordered by priority. Every task row is
// draggable — dropped on another column (or another spot in its own) it
// patches status + priority (midpoint of its new neighbours), plus
// whatever scalar equalities the query demands, so a foreign task JOINS
// the board it lands on; dragged out to the canvas it spawns a Task card
// (the standard drag payload — Canvas owns that drop).
// The quick-add box, under the header above the rows: ONE growing row —
// Shift+Enter starts the body and the box follows (CSS field-sizing) —
// with the parse shown live as chips while you type, so 'P1 .domain=Eng
// Ship it' announces what Enter will file. Enter files and clears for
// the next title (filing a list is one uninterrupted keyboard); Escape
// closes. Uncontrolled on purpose: the DOM owns the text, and the draft
// supplies it for the chips. The line is the person's draft per (board,
// column) (../drafts.ts): Board keeps a column with one open, here and in
// every interface that draws the board, so a half-typed task is never lost
// or hidden. Blur keeps it; filing spends it, in the same change as the task
// it became, and Escape discards it. Opened by a press, the box takes the
// keyboard; opened by its draft, it waits for one.
export let QuickAdd = (
  { dkey, file, close, focus = true }: {
    dkey: string
    file: (text: string) => Change[] | undefined
    close: () => void
    focus?: boolean
  },
) => {
  let box = useRef<HTMLTextAreaElement>(null)
  let { text, sync, spend } = useDraft(dkey, box)
  useEffect(() => void (focus && box.current?.focus()), [])
  let { body, grouped } = spec(text)
  let p = grouped.filed?.priority
  let chips = Object.entries(grouped).flatMap(([comp, props]) =>
    props == null
      ? [`${comp}=false`]
      : Object.keys(props).length == 0
      ? [`${comp}=true`]
      : Object.entries(props)
        .filter(([prop]) => comp != 'filed' || prop != 'priority')
        .map(([prop, v]) => `${prop}=${v}`)
  )
  return (
    <>
      {(p != null || chips.length > 0 || !!body) && (
        <Chips>
          {p != null && <Prio p={Number(p)} />}
          {chips.map((x) => <Chip key={x}>{x}</Chip>)}
          {!!body && <Chip mod='body'>+ body</Chip>}
        </Chips>
      )}
      <Field
        className='Board_New'
        lines
        elRef={box}
        placeholder='P1 .filed.domain=Eng title…'
        onInput={(ev: InputEvent) =>
          sync(ev.currentTarget as HTMLTextAreaElement)}
        onKeyDown={editKeys({
          keep: (t) => {
            let line = t as HTMLTextAreaElement
            let filed = file(line.value)
            if (!filed) return
            spend(bundlesOf(filed))
            line.value = ''
          },
          cancel: () => {
            spend()
            close()
          },
        })}
        onBlur={close}
      />
    </>
  )
}

// The quick-add draft key for one column: the same in every interface, so
// each reopens the exact box that was being typed in.
let addKey = (eid: string, status: string) => `new:${eid}:${status}`

export let Board = ({ e }: { e: Ent }) => {
  let root = useRef<HTMLDivElement>(null)
  let [pageSize, setPageSize] = useState(0)
  let [limits, setLimits] = useState<Record<string, number>>({})
  let saved = String(e.board?.query ?? '')
  let query = useFilteredQuery(e.eid, saved)
  let cut = useCut(query)
  useLayoutEffect(() => {
    let node = root.current
    let measure = () =>
      setPageSize(Math.max(4, Math.ceil((node?.clientHeight || 480) / 64) + 2))
    measure()
    if (!node || !globalThis.ResizeObserver) return
    let observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setLimits({}), [e.eid, query])
  let invalid = ''
  try {
    parseQuery(query)
  } catch (err) {
    invalid = String(err)
  }
  // Statuses is a fixed vocabulary: one held page per column. No member
  // outside those pages is needed to paint or count the board.
  let pages = statuses.map((s) =>
    usePage(
      `${s}:${query}`,
      invalid ? '' : columnLine(query, s, Math.max(pageSize, limits[s] ?? 0)),
      pageSize > 0 && !!query.trim() && !invalid,
    )
  )
  let boardRead = pages.find((p) => p.subscription?.state.status == 'failed')
    ?.subscription
  // The member sub is a WINDOW now (live.ts boardLine), so the rows a column
  // holds are a page of it — while the COUNT a column names is the whole
  // truth, and it comes from the same aggregate the tile reads (T-22509): one
  // indexed group-by instead of a membership stream nobody paints. A column
  // reading its own length would report the page as the set.
  // The tally answers the SAVED query, so it stops being this board's truth the
  // moment the titlebar's ephemeral filter narrows what's on screen — then the
  // held rows are the only set anyone is claiming.
  useBoardTally(e)
  let counts = query != saved ? undefined : boardTally(e)
  // Which column's quick-create box was opened by a press ('' = none): one
  // at a time, since the box is a keyboard and there's one keyboard. A
  // column whose draft holds a half-typed task stays open too, wherever it
  // was typed (a reload, another tab, the terminal), until it is filed or
  // discarded.
  let [adding, setAdding] = useState('')
  let drafted = (s: string) => !!drafts.text(addKey(e.eid, s))
  // A board that says .order=hot ranks its columns by warmth, not
  // priority — the Front page: attention IS the ordering. Drag-drop
  // still writes priorities (adopt semantics unchanged); the ranking is
  // read-time only, like everything hot().
  let order = byPriority
  try {
    if (orderOf(parseQuery(String(e.board?.query ?? ''))) == 'hot') {
      order = byWarmth(Date.now())
    }
  } catch { /* boardTasks below surfaces the bad query */ }
  // Double-click a column name to fold the column to a vertical header.
  // Folds are graph state like camera — a `fold` entity per (client,
  // board), so they persist, sync across this client's tabs, and agents
  // can see them. The TUI has no client identity; it just never folds.
  let me = myClient()
  useHold(me && { client: me })
  // The ephemeral filter (typed in the titlebar) ANDs into the saved
  // query at read time only — drops and quick-adds still adopt from
  // board.query alone, so a glance never leaks into what a filed task
  // carries.
  let screen = me ? clientSubscription(me) : undefined
  let row = me ? foldFor(me, e.eid) : null
  let tasks: Ent[] = []
  let broken = invalid
  if (!broken) {
    try {
      tasks = [...new Set(pages.flatMap((p) => p.eids))].map(ent)
    } catch (err) {
      broken = String(err instanceof Error ? err.message : err)
    }
  }
  // The board answers its columns once this client's folds have arrived, or
  // is refused: a bad query, a column's refusal, or the folds'.
  let refusal = boardRead ?? screen
  let folds = screen?.state.status != 'loading'
  let columns = broken
    ? { rows: [], ready: false, refused: broken }
    : answeredOf(folds ? [...statuses] : [], {
      ready: folds,
      subscription: refusal,
    })
  let folded = new Set(
    String(row?.statuses ?? '').split(',').filter(Boolean),
  )
  let fold = (s: string) => {
    if (!me) return
    folded.has(s) ? folded.delete(s) : folded.add(s)
    mutate({
      eid: row?.eid ?? uuid(),
      name: 'fold',
      comp: {
        client: me,
        board: e.eid,
        statuses: [...folded].join(','),
      },
    })
  }
  let drop = (
    ev: DragEvent & { currentTarget: HTMLElement },
    status: string,
  ) => {
    let data = ev.dataTransfer?.getData('application/x-tasks-card')
    if (!data) return
    let { target } = JSON.parse(data)
    if (!ent(target).task) return // not a task: let the canvas spawn it
    ev.preventDefault()
    ev.stopPropagation()
    // The new neighbours: this column's tasks (minus the dragged one), in
    // render order; the drop's insertion index comes from the row midpoints.
    let list = tasks
      .filter((k) => k.task && statusOf(k) == status && k.eid != target)
      .sort(byPriority)
    let rows = [...ev.currentTarget.querySelectorAll('.Board_Item')]
      .filter((r) => (r as HTMLElement).dataset.eid != target)
    let i = rows.findIndex((r) => {
      let box = r.getBoundingClientRect()
      return ev.clientY < box.top + box.height / 2
    })
    if (i < 0) i = list.length
    let prev = list[i - 1]?.filed?.priority
    let next = list[i]?.filed?.priority
    let priority = prev == null && next == null
      ? 0
      : prev == null
      ? next! - 1
      : next == null
      ? prev + 1
      : (prev + next) / 2
    let grouped = adopt(parse(String(e.board?.query ?? '')), vocab)
    mutate(
      ...Object.entries(grouped).filter(([name]) =>
        name != 'task' && name != 'filed'
      )
        .map(([name, comp]) => ({ eid: target, name, comp })),
      { eid: target, name: 'task', comp: { ...grouped.task, status } },
      {
        eid: target,
        name: 'filed',
        comp: {
          ...grouped.filed,
          priority,
        },
      },
    )
  }

  // Quick-create: a task born INTO the column it was typed in. The line
  // is PARSED, not just taken (client.ts spec): 'P1 .filed.domain=Eng Ship it'
  // sets priority and domain, Shift+Enter lines become the body. The
  // column's status and the query's scalar equalities (adopt(), the
  // drop's own path) ride along, but what you TYPED wins over the auto
  // top-landing priority. Lands at the top where the typist is looking.
  let create = (status: string, list: Ent[], text: string) => {
    let { title, body, grouped } = spec(text)
    if (!title) return
    for (
      let [comp, values] of Object.entries(
        adopt(parse(String(e.board?.query ?? '')), vocab),
      )
    ) {
      grouped[comp] = { ...values, ...grouped[comp] }
    }
    return taskChanges(uuid(), {
      ...grouped,
      doc: { title, body, ...grouped.doc },
      task: { ...grouped.task, status },
      filed: {
        priority: (list[0]?.filed?.priority ?? 1) - 1,
        ...grouped.filed,
      },
    }, true)
  }

  return (
    <>
      {cut && <Notice role='status'>{cut}</Notice>}
      <Frame elRef={root}>
        <Answer
          answered={columns}
          empty='No columns'
          loading='Loading board preferences…'
          failed='The board could not load.'
          retry={retryOf(refusal)}
        >
          {(cols) =>
            cols.map((s, i) => {
              // Nothing snoozed is no column.
              if (s == 'snoozed' && !counts?.[s] && !pages[i].eids.length) {
                return null
              }
              let list = tasks.filter((k) => k.task && statusOf(k) == s).sort(
                order,
              )
              let read = pages[i]
              let win = read.subscription
                ? subWindow(read.subscription.sub)
                : undefined
              let total = counts?.[s] ?? win?.total ?? list.length
              let bound = windowOf(parseQuery(query)).limit
              let more = Math.max(
                0,
                Math.min(total, bound ?? Infinity) - list.length,
              )
              let grow = () => {
                if (!read.ready || !more) return
                setLimits((ls) => ({
                  ...ls,
                  [s]: Math.max(pageSize, ls[s] ?? 0) + pageSize,
                }))
              }
              return (
                <Col
                  key={s}
                  mod={folded.has(s) && 'folded'}
                  // the drop target cancels dragover ITSELF — leaning on an
                  // ancestor's cancel is how fullscreen boards lost their drops
                  onDragOver={(ev: DragEvent) => ev.preventDefault()}
                  onDrop={(ev: DragEvent & { currentTarget: HTMLElement }) =>
                    drop(ev, s)}
                >
                  <ColName onDoubleClick={() => fold(s)}>
                    <Dot status={s} />
                    {s}
                    <Count>
                      {counts?.[s] ?? win?.total ??
                        (read.ready ? list.length : '…')}
                    </Count>
                    {!folded.has(s) && adding != s && !drafted(s) && (
                      <Add onClick={() => setAdding(s)} title={`new ${s} task`}>
                        +
                      </Add>
                    )}
                  </ColName>
                  {!folded.has(s) && (adding == s || drafted(s)) && (
                    <QuickAdd
                      dkey={addKey(e.eid, s)}
                      file={(text) => create(s, list, text)}
                      close={() => setAdding('')}
                      focus={adding == s}
                    />
                  )}
                  {!folded.has(s) && (
                    <Scroll
                      onScroll={(ev: Event) => {
                        let node = ev.currentTarget as HTMLElement
                        if (
                          node.scrollHeight - node.scrollTop -
                              node.clientHeight <
                            160
                        ) grow()
                      }}
                    >
                      <Answer
                        answered={answeredOf(list, read)}
                        empty={`No ${s} tasks`}
                        updating='Loading more…'
                      >
                        {(rows) => (
                          <>
                            {rows.map((k) => (
                              <Item
                                key={k.eid}
                                draggable
                                data-eid={k.eid}
                                onDragStart={(ev: DragEvent) =>
                                  dragData(ev, k.eid, 'Full')}
                              >
                                <Entity eid={k.eid} view='Board.List.Tile' />
                              </Item>
                            ))}
                            {read.ready && more > 0 && (
                              <More type='button' onClick={grow}>
                                +{more} more
                              </More>
                            )}
                          </>
                        )}
                      </Answer>
                    </Scroll>
                  )}
                </Col>
              )
            })}
        </Answer>
      </Frame>
    </>
  )
}
