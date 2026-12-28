/** A keyboard search across the destinations a host provides. @module */
import { caught } from '@yaks/client/caught'
import { render } from '@yaks/react/draw'
import { navigable } from '@yaks/ui/navigable'
import { LEAVE } from '@yaks/ui/navigate'
import { openOverlay } from '@yaks/ui/overlays'
import {
  Combobox,
  ErrorNotice,
  marked,
  Modal,
  Notice,
  Palette,
} from '@yaks/ui/parts'
import { createElement as h } from 'react'
import type { Destination, Search } from './jump.ts'

let label = 'Search everywhere'
type Picked = (query: string, row: Destination) => void

let open = (
  doc: Document,
  search: Search,
  initial: string,
  dismissed: () => Promise<void> | undefined,
  picked?: Picked,
) => {
  let root = doc.createElement('div')
  root.setAttribute('data-replay-block', '')
  doc.body.appendChild(root)
  let opener = doc.activeElement as HTMLElement | null
  let current: AbortController
  let selected: string | undefined
  let results: Destination[] = []
  // Where its history entry is still being taken back, a promise that
  // settles once it is, so a link followed after it is never undone by
  // that Back.
  let close = (): Promise<void> | undefined => {
    if (!root.isConnected) return
    current.abort()
    drop()
    dialog.close()
    render(null, root)
    root.remove()
    return dismissed()
  }
  let choose = (href: string, index: number) => {
    let row = results[index]
    let query = input.value
    let moving = close()
    if (moving) void moving.then(() => follow(href, row, query))
    else follow(href, row, query)
  }
  let follow = (href: string, row: Destination, query: string) => {
    picked?.(query, row)
    if (row.run && row.run() !== false) return
    // Follow the same link as a click, including in-place page changes.
    let link = doc.createElement('a')
    link.href = href
    doc.body.appendChild(link)
    link.click()
    link.remove()
  }
  let draw = (status: string, failed = false) => {
    let active = Math.max(0, results.findIndex((r) => r.href == selected))
    render(
      h(
        Modal,
        { 'aria-label': label },
        h(Modal.Backdrop, {
          as: 'button',
          type: 'button',
          tabIndex: -1,
          'aria-label': 'Close search',
          onClick: close,
        }),
        h(
          Modal.Body,
          {
            style: {
              marginBlockStart:
                'min(calc(var(--viewport-height, 100dvh) * .1), 5rem)',
            },
          },
          h(
            Palette.Search,
            null,
            h(Combobox, {
              inline: true,
              autoFocus: true,
              type: 'search',
              defaultValue: initial,
              placeholder: label,
              'aria-label': label,
              options: results.map((
                { href, title, group, subtitle, fullText },
              ) => ({
                value: href,
                label: title,
                note: group,
                group: fullText ? 'matches' : 'shortcuts',
                subtitle: subtitle && marked(subtitle),
              })),
              active,
              onActive: (index) => {
                selected = results[index]?.href
                if (index != active) draw(status, failed)
              },
              onText: ask,
              onChoose: choose,
            }),
            failed
              ? h(ErrorNotice, null, status)
              : h(Notice, { role: 'status' }, status),
          ),
        ),
      ),
      root,
    )
  }
  let ask = async (query: string) => {
    current?.abort()
    current = new AbortController()
    let { signal } = current
    selected = undefined
    results = []
    try {
      let waiting = search(query, signal, (rows) => {
        if (signal.aborted) return
        results = rows
        draw('Searching…')
      })
      if (!results.length) draw('Searching…')
      if (await waiting == 'partial' && !signal.aborted) {
        draw('Some results are unavailable. Try again.', true)
        return
      }
    } catch (error) {
      if (signal.aborted) return
      caught(error, 'palette.search')
      draw('Search could not finish. Try again.', true)
      return
    }
    if (!signal.aborted) draw(results.length ? '' : 'No matches.')
  }
  void ask(initial)
  let dialog = root.querySelector('dialog')!
  let input = dialog.querySelector('input')!
  dialog.showModal()
  let drop = openOverlay(dialog, () => void close(), { opener, blur: false })
  dialog.addEventListener('close', close)
  input.focus({ preventScroll: true })
  if (initial) input.select()
  return {
    close,
    focus: () => {
      input.focus({ preventScroll: true })
      input.select()
    },
  }
}

/** Create the opener once per document. Reopening selects the current query. */
export let palette = (
  doc: Document,
  search: () => Search,
  picked?: Picked,
): (initial: string) => void => {
  let shown: ReturnType<typeof open> | undefined
  // Opening it is a step in history: Back closes it, and closing it takes
  // the step back (@yaks/ui/navigable).
  let win = doc.defaultView
  let gone = false
  let nav = win
    ? navigable(win, 'search', {
      show: (q) => show(q),
      hide: () => {
        gone = true
        void shown?.close()
      },
    })
    : undefined
  let dismissed = () => {
    shown = undefined
    let left = gone
    gone = false
    return left ? undefined : nav?.closed()
  }
  let show = (initial: string) => {
    if (shown) shown.focus()
    else shown = open(doc, search(), initial, dismissed, picked)
    nav?.opened('')
  }
  doc.addEventListener(LEAVE, () => {
    nav?.forget()
    gone = true
    void shown?.close()
  })
  // A loaded address naming the search opens it.
  nav?.start()
  return show
}
