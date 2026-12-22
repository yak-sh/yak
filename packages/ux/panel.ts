/**
 * How a panel (@yaks/ui `Panel`) behaves. {@link PanelSheet} draws one as its
 * owner says it is: open or shut, on which tab. Its close button, a tap beside
 * it and Escape ask to close it: open, it is a layer (./keys.ts), and Escape
 * closes the front one, unless the pointer is locked and Escape is the
 * browser's to free it. {@link panelKeys} opens and folds panels by their keys.
 *
 * It keeps no state: its owner holds which panel is open and hears `onPick`
 * and `onClose`.
 *
 * @module
 */

import {
  createElement as h,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from 'react'
import { Keycap, Panel, Tabs } from '@yaks/ui/parts'
import { layer, typing } from './keys.ts'

/** What heads a sheet or a page: something drawn, or markup of its owner's. */
export type Heading = ReactNode | { __html: string }

/** A page of a panel: the whole body, or one tab of several. */
export type PanelPage = {
  /** which tab this is, where the panel has tabs */
  name?: string
  /** its tab's name */
  title?: string
  /** its tab's face */
  face?: ReactNode
  /** the key that opens the panel on it, as it is written on a cap */
  keycap?: string
  /** dot its tab, while something new waits behind it */
  marked?: boolean
  /** what heads the page, under the tabs */
  heading?: Heading
  body?: ReactNode
  /** hears the element the body stands in, for an owner filling it itself */
  mount?: (node: HTMLDivElement | null) => void
}

export type PanelSheetProps = {
  open: boolean
  /** what the panel is, as it is heard */
  label: string
  /** what heads a panel with no tabs */
  heading?: Heading
  pages: PanelPage[]
  /** the tab showing */
  pane?: string
  onPick?: (name: string) => void
  onClose: () => void
  /** the close button's face, and the key that does the same */
  close?: ReactNode
  closeKey?: string
  /** whether it is open now, asked as Escape is pressed, for an owner that
   * draws after its state changes; `open` otherwise */
  shown?: () => boolean
  mod?: string
  style?: Record<string, string>
}

let markup = (v: Heading): v is { __html: string } =>
  typeof v == 'object' && v != null && '__html' in v

let title = (heading: Heading, sub?: boolean): ReactNode =>
  h(Panel.Title, {
    className: sub ? 'Panel_Subtitle' : undefined,
    ...markup(heading) ? { dangerouslySetInnerHTML: heading } : {},
  }, markup(heading) ? undefined : heading)

// A page's own heading, only where it has words.
let sub = (heading: Heading): ReactNode =>
  (markup(heading) ? heading.__html : heading) ? title(heading, true) : null

/** One panel, its pages drawn whether or not they show. */
export let PanelSheet = (
  {
    open,
    label,
    heading,
    pages,
    pane,
    onPick,
    onClose,
    close = '×',
    closeKey,
    shown,
    mod,
    style,
  }: PanelSheetProps,
): ReactElement => {
  let node = useRef<HTMLElement | null>(null)
  let now = useRef({ open, onClose, shown })
  now.current = { open, onClose, shown }
  useLayoutEffect(() => {
    let at = node.current!
    // A press on the sheet stays the panel's, and one beside it closes it.
    // Heard on the element, which a renderer and a test's document alike do.
    let pressed = (event: Event) => {
      event.stopPropagation()
      if (event.target == at) now.current.onClose()
    }
    at.addEventListener('pointerdown', pressed)
    let down = layer(at, () => {
      if (at.ownerDocument.pointerLockElement) return false
      now.current.onClose()
    }, {
      opener: null,
      shown: () => now.current.shown?.() ?? now.current.open,
    })
    return () => {
      at.removeEventListener('pointerdown', pressed)
      down()
    }
  }, [])
  let tabbed = pages.some((page) => page.name != null)
  return h(
    Panel,
    {
      elRef: node,
      mod: [mod, tabbed && 'tabs'],
      hidden: !open,
      'aria-label': label,
      style,
    },
    h(
      Panel.Sheet,
      null,
      h(
        Panel.Head,
        null,
        tabbed
          ? h(
            Panel.Tabs,
            { role: 'tablist' },
            pages.map((page) =>
              h(
                Tabs.Tab,
                {
                  key: page.name,
                  type: 'button',
                  mod: page.name == pane && 'on',
                  role: 'tab',
                  'aria-selected': String(page.name == pane),
                  'aria-label': page.title,
                  'data-tip': page.title,
                  'data-tip-key': page.keycap || undefined,
                  onClick: () => onPick?.(page.name!),
                },
                page.face,
                h(Panel.TabLabel, null, page.title),
                page.keycap ? h(Keycap, null, page.keycap) : null,
                page.marked ? h(Tabs.Badge, null) : null,
              )
            ),
          )
          : title(heading),
        h(Panel.Close, {
          type: 'button',
          'aria-label': 'Close',
          'data-tip': 'Close',
          'data-tip-key': closeKey,
          onClick: onClose,
        }, close),
      ),
      pages.map((page) =>
        h(
          Panel.Content,
          { key: page.name ?? '', hidden: tabbed && page.name != pane },
          page.heading != null ? sub(page.heading) : null,
          h(Panel.Native, { elRef: page.mount }, page.body),
        )
      ),
    ),
  )
}

/** A panel the keys open: its `KeyboardEvent.code`s, and what they do. */
export type Keyed = { keys?: string[]; toggle: () => void }

/** Open and fold panels by their keys, heard on the document's window. A key
 * held, with a modifier, typed into a field, or pressed while `off` is left
 * alone. Returns what takes it down. */
export let panelKeys = (
  doc: Document,
  rows: () => Keyed[],
  off?: () => boolean,
): () => void => {
  let view = doc.defaultView
  let heard = (event: KeyboardEvent) => {
    if (event.code == 'Escape' && doc.pointerLockElement) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
    if (typing(event.target) || off?.()) return
    let hit = rows().find((row) => row.keys?.includes(event.code))
    if (!hit) return
    event.preventDefault()
    hit.toggle()
  }
  view?.addEventListener('keydown', heard)
  return () => view?.removeEventListener('keydown', heard)
}

/** How a key is written on a cap: `KeyB` is B, `Digit1` is 1.
 *
 * ```ts
 * import { cap } from './panel.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   ['KeyB', 'Digit1', 'ShiftLeft', 'Escape', 'Space', 'Enter'].map(cap),
 *   ['B', '1', 'Shift', 'Esc', 'Space', 'Enter'],
 * )
 * ```
 */
export let cap = (code: string): string =>
  code.startsWith('Key')
    ? code.slice(3)
    : code.startsWith('Digit')
    ? code.slice(5)
    : code == 'Escape'
    ? 'Esc'
    : code.replace(/(Left|Right)$/, '')
