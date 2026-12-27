/**
 * A page drawn from the page graph's rows, as the server sends it: its
 * sections in a stack the browser finds and redraws (`data-view`), and the
 * rows it was drawn from, carried for its first paint (./page-graph.ts
 * `drawnRows`).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { Stack } from '@yaks/ui/parts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { drawnRows } from './page-graph.ts'

/** Whose page it is, and the rows it was drawn from. */
export type Drawn = { person?: string; drawn?: Bundle[] }

/** The rows the page was drawn from, carried for its first paint. */
export let drawing = (at: Drawn): ReactNode =>
  at.drawn && at.person
    ? h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(at.person, at.drawn) },
    })
    : null

/** `content` as the page `name` draws it from `view`. Each page graph view
 * keeps its sections in a stack through redraws. */
export let drawnView = (
  name: string,
  view: object,
  at: Drawn,
  content: ReactNode,
): ReactElement =>
  h(
    Stack,
    { 'data-view': name, [`data-${name}-view`]: JSON.stringify(view) },
    content,
    drawing(at),
  )
