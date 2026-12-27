/**
 * A space's Trash page as the server sends it, drawn from the space's rows as
 * the browser draws it again (./trash-view.ts).
 *
 * @module
 */
import { type Drawn, drawnView } from '@yaks/dashboard/drawn-view'
import type { ReactElement } from 'react'
import {
  type TrashHeld,
  trashRows,
  type TrashView,
  trashView,
} from './trash-view.ts'

/** What the page holds. */
export let trashPage = (
  view: TrashView,
  at: Drawn & { held?: TrashHeld },
): ReactElement => {
  let rows = trashRows(at.held ?? { settings: [] })
  return drawnView('trash', view, at, rows ? trashView(view, rows) : null)
}
