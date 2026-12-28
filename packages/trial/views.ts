/** The `@yaks/trial/views` facet: the Trials page the sidebar offers, every
 * attempt by its inputs and scores (./grid-page.ts), and an attempt's own
 * page; the Adopted page, every change a trial decided, and an adoption's
 * own page (./adopted-page.ts), loaded only by an interface that draws them;
 * and how an attempt is named wherever one is drawn.
 * @module
 */
import type { Line } from '@yaks/ui/SideNav'
import { define, type Registry, type RenderContext } from '@yaks/render'
import { parse } from '@yaks/query/core'
import type { Bundle } from '@yaks/graph'
import type { View } from '@yaks/inspect'
import type { Shown } from '@yaks/render/views'
// @ts-types="@yaks/ui/lucide"
import FlaskConical from 'lucide/dist/esm/icons/flask-conical.mjs'
// @ts-types="@yaks/ui/lucide"
import GitCompareArrows from 'lucide/dist/esm/icons/git-compare-arrows.mjs'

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
  Promise.all([import('./grid-page.ts'), import('./adopted-page.ts')])
    .then((ms) => ms.flatMap((m) => m.inspectViews))

/** The pages the sidebar offers: every trial's attempts by their inputs,
 * and every change a trial decided (./adopted-page.ts). */
export let places: Line[] = [
  {
    href: '/trials',
    label: 'Trials',
    icon: FlaskConical,
    needs: ['writing'],
    page: { view: 'Trials.Page' },
  },
  {
    href: '/adopted',
    label: 'Adopted',
    icon: GitCompareArrows,
    needs: ['adoption'],
    page: { view: 'Adopted.Page' },
  },
]

/** The glyphs they wear there. */
export let icons = {
  'flask-conical': FlaskConical,
  'git-compare-arrows': GitCompareArrows,
}
