/** The `@yaks/trial/views` facet: the Trials page the sidebar offers, every
 * attempt by its inputs and scores (./grid-page.ts), and an attempt's own
 * page, loaded only by an interface that draws them; and how an attempt is
 * named wherever one is drawn.
 * @module
 */
import { define, type Registry, type RenderContext } from '@yaks/render'
import { parse } from '@yaks/query/core'
import type { Bundle } from '@yaks/graph'
import type { View } from '@yaks/inspect'
import type { Shown } from '@yaks/render/views'
// @ts-types="@yaks/ui/lucide"
import FlaskConical from 'lucide/dist/esm/icons/flask-conical.mjs'

let named = <Node>(e: Bundle, ctx: RenderContext<Node>) => {
  let w = (e.writing ?? {}) as { case?: string; run?: number }
  let name = (ctx as Partial<Shown<Node>>).name
  let kase = w.case ? name?.(w.case) ?? '' : ''
  return [kase || 'An attempt', w.run != null ? `run ${w.run}` : '']
    .filter(Boolean).join(' · ')
}

/** Names an attempt: its case and run. */
export let views: Registry = define([
  {
    view: 'Title',
    match: parse('.writing'),
    render: (e, h, ctx) => h('span', null, named(e, ctx)),
  },
])

/** The page and an attempt's page, loaded when first drawn. */
export let inspectViews = (): Promise<View[]> =>
  import('./grid-page.ts').then((m) => m.inspectViews)

/** The page the sidebar offers: every trial's attempts by their inputs. */
export let destinations = [
  { key: 'trials', name: 'Trials', icon: 'flask-conical', view: 'Trials.Page' },
]

/** The glyph it wears there. */
export let icons = { 'flask-conical': FlaskConical }
