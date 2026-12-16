/** A keyboard search across the destinations a host provides. @module */
import { caught } from '@yaks/client/caught'
import { render } from '@yaks/react/draw'
import { LEAVE } from '@yaks/ui/navigate'
import { openOverlay } from '@yaks/ui/overlays'
import { Combobox, ErrorNotice, marked, Modal, Notice } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import type { Destination, Search } from './jump.ts'

let label = 'Search everywhere'
type Picked = (query: string, row: Destination) => void

let open = (
  doc: Document,
  search: Search,
  initial: string,
  dismissed: () => void,
  picked?: Picked,
) => {
  let root = doc.createElement('div')
  root.setAttribute('data-replay-block', '')
  doc.body.appendChild(root)
  let opener = doc.activeElement as HTMLElement | null
  let current: AbortController
  let selected: string | undefined
  let results: Destination[] = []
  let close = () => {
    if (!root.isConnected) return
    current.abort()
    drop()
    dialog.close()
    render(null, root)
    root.remove()
    dismissed()
  }
  let choose = (href: string, index: number) => {
    let row = results[index]
    let query = input.value
    close()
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
          { style: { marginBlockStart: 'min(10dvh, 5rem)' } },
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
  let drop = openOverlay(dialog, close, { opener, blur: false })
  dialog.addEventListener('close', close)
  input.focus()
  if (initial) input.select()
  return {
    close,
    focus: () => {
      input.focus()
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
  doc.addEventListener(LEAVE, () => shown?.close())
  return (initial) => {
    if (shown) shown.focus()
    else shown = open(doc, search(), initial, () => shown = undefined, picked)
  }
}
