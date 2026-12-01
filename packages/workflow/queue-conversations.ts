import { line } from '@yaks/query'
import { Button, Notice } from '@yaks/ui/parts'
import { type Front, useRows } from '@yaks/ux'
import { createElement as h, type JSX, useEffect, useState } from 'react'
import { error } from './queue-form.ts'
import { eidOf, type Task } from './work.ts'

export type Conversation = {
  request: string
  state: 'working' | 'answered' | 'failed'
  conversation: string
  event?: string
  file?: string
  summary?: string
}

export type ItemConversations = {
  read: (items: string[]) => Promise<Record<string, Conversation>>
  open: (row: Task) => Promise<string>
  retry?: (row: Task, standing?: Conversation) => Promise<unknown>
  handoff: string
  changeLink?: (row: Task, suggested?: string) => string | undefined
}

export let useConversations = (
  api: ItemConversations | undefined,
  items: string,
  pending: string,
) => {
  let [rows, show] = useState<Record<string, Conversation>>({})
  useEffect(() => {
    if (!api || !items) return
    let timer: ReturnType<typeof setTimeout>
    let closed = false
    let read = async () => {
      let delay = pending ? 1500 : 8000
      try {
        if (document.visibilityState != 'hidden') {
          let ids = items.split(',')
          let results: Record<string, Conversation> = Object.assign(
            {},
            ...await Promise.all(
              Array.from(
                { length: Math.ceil(ids.length / 100) },
                (_, i) => api.read(ids.slice(i * 100, i * 100 + 100)),
              ),
            ),
          )
          if (!closed) show(results)
          if (Object.values(results).some((row) => row.state == 'working')) {
            delay = 1500
          }
        }
      } catch (failure) {
        if (!closed) globalThis.reportError?.(failure)
      } finally {
        if (!closed) timer = setTimeout(read, delay)
      }
    }
    let visible = () => {
      if (document.visibilityState == 'hidden') return
      clearTimeout(timer)
      void read()
    }
    void read()
    document.addEventListener('visibilitychange', visible)
    return () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [api, items, pending])
  return rows
}

let Reading = ({ app, attempt, handoff, retry }: {
  app: Pick<Front, 'watch'>
  attempt: string
  handoff: string
  retry?: () => Promise<unknown>
}): JSX.Element => {
  let [row] = useRows(app, line`.eid=${attempt}&.work_attempt&?doc`) as Array<{
    work_attempt?: { outcome?: string }
    doc?: { body?: string }
  }>
  let [call] = useRows(
    app,
    line`.call.source=${attempt}&.call.to.tool.name=${handoff}&?execution .order=-created.at .limit=1`,
  ) as Array<
    { execution?: { state?: string } }
  >
  let failed = ['failed', 'interrupted'].includes(call?.execution?.state || '')
  let found = row?.work_attempt?.outcome == 'found'
  return h(
    'p',
    { role: 'status' },
    found && row.doc?.body ? row.doc.body + ' · ' : null,
    failed
      ? 'Review failed to start.'
      : found
      ? 'Uploaded, reading…'
      : 'Reviewing search…',
    failed && retry ? [' ', h(Retry, { retry })] : null,
  )
}

let Retry = ({ retry }: { retry: () => Promise<unknown> }): JSX.Element => {
  let [busy, running] = useState(false)
  let [message, report] = useState<string>()
  let run = async () => {
    running(true)
    report(undefined)
    try {
      await retry()
    } catch (failure) {
      report(error(failure))
    } finally {
      running(false)
    }
  }
  return h(
    'span',
    {},
    h(Button, {
      type: 'button',
      mod: 'quiet',
      disabled: busy,
      onClick: () => void run(),
    }, busy ? 'Retrying…' : 'Retry review'),
    message ? h('span', { role: 'alert' }, message) : null,
  )
}

/** The Operator thread is the source of the latest result and its follow-up. */
export let ConversationLine = ({ api, app, row, standing, actor }: {
  api: ItemConversations
  app: Pick<Front, 'watch'>
  row: Task
  standing?: Conversation
  actor?: string | null
}): JSX.Element => {
  let [opening, open] = useState(false)
  let [message, report] = useState<string>()
  let attempt = eidOf(row.work_review?.attempt)
  let waiting = attempt === standing?.event ? undefined : attempt
  let retry = actor ? api.retry : undefined
  let go = async () => {
    if (opening) return
    open(true)
    report(undefined)
    try {
      globalThis.location.assign(await api.open(row))
    } catch (failure) {
      report(error(failure))
      open(false)
    }
  }
  let summary = standing?.summary?.trim()
  let linked = summary?.match(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/)
  let changed = api.changeLink ? api.changeLink(row, linked?.[2]) : linked?.[2]
  let brief = summary?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(
    /[*`]/g,
    '',
  )
  return h(
    'div',
    {},
    waiting
      ? h(Reading, {
        app,
        attempt: waiting,
        handoff: api.handoff,
        retry: retry && (() => retry(row)),
      })
      : standing
      ? h(
        'p',
        { role: 'status' },
        standing.file ? h('span', {}, standing.file, ' · ') : null,
        h(
          'span',
          {},
          standing.state == 'working'
            ? standing.file ? 'Uploaded, reading…' : 'Operator is working…'
            : standing.state == 'failed'
            ? 'Review failed.'
            : brief
            ? brief.slice(0, 180) + (brief.length > 180 ? '…' : '')
            : 'Read the conversation',
        ),
        standing.state == 'answered' && changed
          ? [' ', h('a', { href: changed }, 'See what changed')]
          : null,
        standing.state == 'failed' && retry
          ? [' ', h(Retry, { retry: () => retry(row, standing) })]
          : null,
      )
      : null,
    actor && standing && !waiting
      ? h('a', { href: standing.conversation }, 'Ask the Operator')
      : actor
      ? h(Button, {
        type: 'button',
        mod: 'quiet',
        disabled: opening,
        onClick: () => void go(),
      }, opening ? 'Opening…' : 'Ask the Operator')
      : null,
    message ? h(Notice, { mod: 'negative', role: 'alert' }, message) : null,
  )
}
