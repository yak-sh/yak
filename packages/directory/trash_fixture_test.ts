import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import {
  type Binned,
  binnedRows,
  settingsRow,
} from '@yaks/dashboard/space-pages'
import {
  type TrashHeld,
  trashRows,
  type TrashView,
  trashView,
} from './trash-view.ts'

export let SPACE = 'space-ada'

/** The rows Ada's Trash is drawn from, holding `binned`. */
export let held = (binned: Binned[] = []): TrashHeld => ({
  settings: [settingsRow(SPACE, {
    slug: 'ada',
    title: 'Ada',
    home: '',
    byline: false,
    paying: true,
    included: true,
  })],
  page: binnedRows(SPACE, binned),
})

/** Ada's Trash drawn from `rows` as a server draws it. */
export let page = (rows = held()): HTMLElement => {
  let view: TrashView = { person: 'person-ada', space: SPACE, apex: 'yaks.app' }
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'trash', 'data-trash-view': JSON.stringify(view) },
      trashView(view, trashRows(rows)!),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  return document.querySelector<HTMLElement>('[data-view]')!
}
