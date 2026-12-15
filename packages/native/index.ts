import { type Colors, type Composition, composition, native } from '@yaks/ui'
import { drawing, type Look } from './mod.ts'

export * from './mod.ts'

/** The native look over a theme's colours, of the parts in `at`'s kits as
 * its skin wears them, @yaks/ui's own composition by default. A
 * white-labelled app themes it with data: its colours, and the composition
 * it wears. */
export let look = (c: Colors, at: Composition = composition): Look =>
  drawing(c, native({ ...at, theme: { ...at.theme, colors: c } }))
