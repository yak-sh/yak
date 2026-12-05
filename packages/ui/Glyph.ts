/**
 * An icon named by a word for what was done: `<Glyph of="search" />`. The
 * word is the caller's (a tool's step names it beside its words, @yaks/tools
 * `Step`); which glyph draws it is the stylesheet's, so a skin redraws any
 * word by setting `--glyph` on `.Glyph-<word>`. The kit draws each word from
 * Lucide, and a word it does not know as the wrench. Like {@link Icon}, it
 * says nothing to a screen reader, and a terminal paints nothing.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { el, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Mark = el('span', 'Glyph')

/** The words the kit draws, each a glyph of Glyph.css: `tool` is the one a
 * step with no better word wears, and `steps` a fold of several. */
export let glyphs = [
  'tool',
  'steps',
  'search',
  'look',
  'read',
  'list',
  'make',
  'edit',
  'delete',
  'restore',
  'send',
  'ask',
  'chat',
  'deploy',
  'run',
  'browse',
  'remember',
  'think',
  'image',
  'download',
  'upload',
] as const

/** A word the kit draws. A skin may draw others. */
export type GlyphWord = typeof glyphs[number]

/** The glyph a word names. */
export let Glyph: FunctionComponent<Props & { of: string }> = (
  { of, ...props },
) => h(Mark, { mod: of, 'aria-hidden': 'true', ...props })

/** What it is, in a line. */
export let description =
  'An icon named by a word for what was done, drawn by the skin.'

/** A terminal draws no lines. */
export let sheet = (_c: Colors): Sheet => ({ Glyph: { hidden: true } })

/** Every word the kit draws, beside its name. */
export let specimens = (): Specimen[] =>
  glyphs.map((w): Specimen => [
    `Glyph-${w}`,
    h('span', null, h(Glyph, { of: w }), ' ', w),
  ])
