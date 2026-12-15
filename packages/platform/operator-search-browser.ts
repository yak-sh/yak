/** Find messages on the page, including the reply being written, and ask
 * the person's Operator store for matches outside the loaded history. */
import { createElement as h, Fragment } from 'react'
import { type Clock, system } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { render } from '@yaks/react/draw'
import { type Built, joined, line } from '@yaks/query'
import { Rows, Time } from '@yaks/ui/parts'
import { matches, searchFor } from '@yaks/ux/search'
import { spoken } from './operator-draw.ts'
import { CONVERSATION_RESULTS } from './talk-views.ts'

let TAKE = 40

// Only messages in this conversation, newest first, including archived ones.
let messages = (task: string, q: string): Built =>
  joined([
    line`.entry.session=${task}&!prompt&!ask&!system&!call&!result&!reasoning&!tool_progress&(!notice|.output|.operator_call)`,
    ...q.trim().split(/\s+/).map((word) => line`.content.body~=${word}`),
    line`.order=-entry.seq&.limit=${
      TAKE + 1
    }&.fields=entry.seq,content.body,created.at,intake.source,channel.framing,operator_channel.framing`,
  ], '&')

type Hit = { id: string; text: string; at?: string; seq?: number }

// A line's own words, as its menu copies them. These include messages that
// have not reached the store yet.
let present = (box: HTMLElement): Hit[] =>
  [...box.querySelectorAll<HTMLElement>('.Transcript_Meta [data-copy]')]
    .reverse()
    .flatMap((copy) => {
      let row = copy.closest<HTMLElement>('.Transcript_Row[id]')
      return row
        ? [{
          id: row.id.slice('row-'.length),
          text: copy.dataset.copy!,
          at: row.dataset.lineAt,
        }]
        : []
    })

let saved = (row: Bundle): Hit => ({
  id: row.entity.eid,
  text: spoken(row, (row.content as { body: string }).body),
  at: (row.created as { at: string } | undefined)?.at,
  seq: (row.entry as { seq: number }).seq,
})

let excerpt = (text: string, q: string) => {
  let start = Math.max(
    0,
    text.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]) - 50,
  )
  return (start ? '…' : '') + text.slice(start, start + 180) +
    (text.length > start + 180 ? '…' : '')
}

// A mounted message is reachable in place. For one outside this window,
// the same conversation opens at its sequence with the app still beside it.
let result = ({ id, text, at, seq }: Hit, q: string, search: string) => {
  let where = new URLSearchParams(search)
  if (seq) where.set('from', String(seq - 1))
  return h(
    Rows.Item,
    { key: id },
    h(
      Rows.Main,
      {},
      h(
        Rows.Open,
        { href: `${seq ? '?' + where : ''}#row-${id}` },
        excerpt(text, q),
      ),
      at ? h(Rows.Meta, {}, h(Time, { at })) : null,
    ),
  )
}

export let searchConversation = (
  box: HTMLElement,
  query: (q: Built, signal: AbortSignal) => Promise<Bundle[]>,
  signal: AbortSignal,
  report: (error: Error) => void,
  reveal: (id: string, opened: () => void) => void,
  clock: Clock = system,
) => {
  let results = box.parentElement?.querySelector<HTMLElement>(
    '#' + CONVERSATION_RESULTS,
  )
  if (!results) return
  let form = searchFor(results)
  if (!form) return
  let field = form.querySelector<HTMLInputElement>('[name=q]')!
  let doc = box.ownerDocument
  let pane = box.closest<HTMLElement>('#content')
  let cancel: (() => void) | undefined
  let top = 0
  let search = () => {
    cancel?.()
    let q = field.value.trim()
    if (!box.hidden) top = pane?.scrollTop ?? 0
    box.hidden = !!q
    results.hidden = !q
    if (pane) pane.scrollTop = q ? 0 : top
    if (!q) return render(null, results)
    let task = box.querySelector<HTMLElement>('[data-more], [data-earlier]')
      ?.dataset.task
    let status = task ? 'Searching earlier messages…' : ''
    let older: Hit[] = []
    let draw = () => {
      let found = new Map<string, Hit>()
      for (let hit of [...present(box), ...older]) {
        if (!found.has(hit.id) && matches(q, hit.text)) found.set(hit.id, hit)
      }
      let note = status ||
        (found.size > TAKE
          ? `Newest ${TAKE} matches.`
          : !found.size
          ? 'No matching messages.'
          : '')
      let search = doc.defaultView?.location?.search ?? ''
      render(
        h(
          Fragment,
          {},
          h(
            Rows,
            {},
            [...found.values()].slice(0, TAKE).map((hit) =>
              result(hit, q, search)
            ),
          ),
          note ? h(Rows.Note, { role: 'status' }, note) : null,
        ),
        results,
      )
    }
    draw()
    let watch = new doc.defaultView!.MutationObserver(draw)
    watch.observe(box, {
      subtree: true,
      childList: true,
      attributeFilter: ['data-copy'],
    })
    let reading = new AbortController()
    let stop = task && clock.after(180, async () => {
      try {
        let rows = await query(messages(task, q), reading.signal)
        if (reading.signal.aborted) return
        older = rows.map(saved)
        status = ''
      } catch (error) {
        if (reading.signal.aborted) return
        report(error as Error)
        status = 'Earlier messages could not be searched. Try again.'
      }
      draw()
    })
    cancel = () => {
      if (stop) stop()
      reading.abort()
      watch.disconnect()
    }
  }
  form.addEventListener('input', search, { signal })
  form.addEventListener('submit', (e) => e.preventDefault(), { signal })
  results.addEventListener('click', (e) => {
    let href = (e.target as Element).closest('a')?.getAttribute('href')
    if (!href?.startsWith('#row-')) return
    let row = doc.getElementById(href.slice(1))
    if (!row) return
    field.value = ''
    search()
    reveal(href.slice(5), () => row.scrollIntoView?.({ block: 'center' }))
  }, { signal })
  signal.addEventListener('abort', () => {
    cancel?.()
    // Opening an earlier match can reuse the title bar over the new history.
    field.value = ''
    render(null, results)
  }, { once: true })
  if (field.value) search()
}
