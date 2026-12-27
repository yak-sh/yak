/**
 * A space's Settings, Domains and Apps pages as the server sends them, each
 * drawn from the space's rows as the browser draws it again
 * (./space-pages-view.ts, ./space-apps-view.ts) and carrying those rows for
 * its first paint.
 *
 * @module
 */
import { Stack } from '@yaks/ui/parts'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { agentsOf } from './agents.ts'
import { drawing, type Drawn, drawnView } from './drawn-view.ts'
import { listedOf } from './space-apps.ts'
import { appsSearch, type AppsView, appsView } from './space-apps-view.ts'
import {
  type Held,
  heldRows,
  spacePageView,
  type SpaceView,
} from './space-pages-view.ts'

/** A space's Settings or Domains. */
export let spacePage = (
  view: SpaceView,
  at: Drawn & { held?: Held },
): ReactElement => {
  let rows = heldRows(view, at.held ?? { settings: [], apps: [] })
  return h(
    Stack,
    { 'data-view': 'space-page', 'data-space-view': JSON.stringify(view) },
    rows ? spacePageView(view, rows) : null,
    drawing(at),
  )
}

/** A space's Apps, and the search over them. */
export let appsPage = (
  view: AppsView,
  at: Drawn,
): { search: ReactNode; body: ReactElement } => {
  let rows = at.drawn ?? []
  return {
    search: appsSearch(view.sift),
    body: drawnView(
      'apps',
      view,
      at,
      appsView(view, {
        apps: listedOf(rows, view.space.eid),
        agents: agentsOf(rows)?.length,
      }),
    ),
  }
}
