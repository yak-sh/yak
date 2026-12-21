/** Find messages on the page, including the reply being written, and ask
 * the person's Operator store for matches outside the loaded history. */
import { createElement as h, Fragment } from 'react'
import { type Clock, system } from '@yaks/fp'
import { named, split } from '@yaks/fts/term'
import { prepare } from '@yaks/fts/terms'
import type { Bundle } from '@yaks/graph'
import { snippet } from '@yaks/graph/hit'
import { render } from '@yaks/react/draw'
import { type Built, joined, line, stringify, text } from '@yaks/query'
import { marked, Rows, Time } from '@yaks/ui/parts'
import { searchFor } from '@yaks/ux/search'
import { CONVERSATION_RESULTS } from './talk-views.ts'
import {
  atMessage,
  MESSAGE_FIELDS,
  MESSAGES,
  saved,
} from './operator-messages.ts'

let TAKE = 40
let quoted = (word: string) => word.startsWith('"')

// Only messages in this conversation, newest first, including archived ones.
let messages = (task: string, words: string[]): Built =>
  joined([
    line`.entry.session=${task}`,
    MESSAGES,
    ...words.map((word) =>
      quoted(word) ? stringify(text(word)) : line`.content.body~=${word}`
    ),
    line`.order=-entry.seq&.limit=${TAKE + 1}`,
    MESSAGE_FIELDS,
  ], '&')

type Hit = { id: string; text: string; at?: string; seq?: number }

// A line's own words, as its menu copies them. These include messages that
// have not reached the store yet.
let present = (box: HTMLElement): Hit[] =>
  [...box.querySelectorAll<HTMLElement>('.Transcript_Actions [data-copy]')]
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

// A mounted message is reachable in place. For one outside this window,
// the same conversation opens at its sequence with the app still beside it.
let result = ({ id, text, at, seq }: Hit, words: string[], search: string) => {
  return h(
    Rows.Item,
    { key: id },
    h(
      Rows.Main,
      {},
      h(
        Rows.Open,
        { href: atMessage(id, seq, search) },
        marked(snippet(text, words, { substring: !words.some(quoted) })),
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
    let { rank } = prepare(q)
    let words = split(q).filter(named)
    let task = words.length &&
      box.querySelector<HTMLElement>('[data-more], [data-earlier]')
        ?.dataset.task
    let status = task ? 'Searching earlier messages…' : ''
    let older: Hit[] = []
    let draw = () => {
      let seen = new Set<string>()
      let phrases: Hit[] = [], all: Hit[] = []
      for (let hit of [...present(box), ...older]) {
        if (seen.has(hit.id)) continue
        let score = rank(hit.text)
        if (score > 1) continue
        seen.add(hit.id)
        if (score == 0) phrases.push(hit)
        else all.push(hit)
      }
      let found = [...phrases, ...all]
      let note = status ||
        (found.length > TAKE
          ? `Showing ${TAKE} matches.`
          : !found.length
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
            found.slice(0, TAKE).map((hit) => result(hit, words, search)),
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
        // A phrase can be older than a full page of separated words.
        let searches = words.length > 1 ? [[`"${named(q)}"`], words] : [words]
        let pages = await Promise.all(
          searches.map((terms) => query(messages(task, terms), reading.signal)),
        )
        if (reading.signal.aborted) return
        older = pages.flat().map(saved)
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
