// The worker's curated registries. Page projections become component bundles
// at this door. The dashboard's tiles are Preact components wearing the kit's
// parts, each a row for a `Rows` list, drawn into its pages as nodes; the admin's directory rows are
// portable renderers, drawn as markup (admin.ts).

import type { AppAround } from '@yaks/dashboard/app-tile'
import type { Stamp, Writers } from '@yaks/dashboard/stamps'
import { render as markup } from '@yaks/html'
import { type Bundle, type Context, define } from '@yaks/render'
import type { Listed } from '@yaks/dashboard/space-index'
import { platformVocab } from '../vocab.ts'
import { once } from '@yaks/fp'
import { app, appTile } from '@yaks/dashboard/app-tile'
import { directory } from '@yaks/directory/directory-view'

export let registry = define([app])
let rows = define(directory)
// The directory's words, composed when a page first draws a row.
export let vocab = once(platformVocab)

/** A directory row, drawn as `view` by whichever renderer here draws it. */
export let drawn = (b: Bundle, view: string, ctx: Context = {}) =>
  markup(rows, b, view, vocab(), ctx)

/** What a page around a tile says about it (@yaks/dashboard/app-tile). */
export type Around = AppAround & {
  editor?: boolean
  host?: string
  icon?: string
  made?: Stamp | null
  deployed?: Stamp | null
  writers?: Writers
  me?: string
}

export let tile = (a: Listed, around: Around = {}) =>
  appTile(a, { gallery: a.gallery, ...around })
