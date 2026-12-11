/**
 * Filters as data, and the setting a photo's row keeps.
 *
 * A **filter** is a named look: its title, its steps as a CSS `filter` value
 * and how dark its vignette makes the corners. {@link filters} is the set an
 * app offers unless it brings its own list.
 *
 * A **photo filter** is the setting a photo's row keeps in the
 * `photo_filter{name, steps, vignette, strength}` component: which filter was
 * chosen, its steps and vignette as they were chosen, and how strongly it
 * applies. The row keeps the steps, so retuning a filter later never changes a
 * photo already filtered with it.
 * @module
 */
import { identity, type Matrix, matrix } from './color.ts'

/** A named look: its title, its steps and its vignette, 0 to 1. */
export type Filter = {
  name: string
  title: string
  steps: string
  vignette?: number
}

/** The `photo_filter` component's value. An absent `steps` reads the named
 * filter's; an absent `strength` is 1. */
export type PhotoFilter = {
  name?: string
  steps?: string
  vignette?: number
  strength?: number
}

/** What a shader draws with: one color matrix and the vignette, both at the
 * setting's strength. */
export type Uniforms = { matrix: Matrix; vignette: number }

/** The photo as it is. */
export let original: Filter = {
  name: 'original',
  title: 'Original',
  steps: 'none',
}

/** The filters an app offers unless it brings its own. */
export let filters: Filter[] = [
  original,
  { name: 'warm', title: 'Warm', steps: 'sepia(.2) saturate(1.25)' },
  {
    name: 'vintage',
    title: 'Vintage',
    steps: 'sepia(.55) contrast(.88)',
    vignette: 0.25,
  },
  { name: 'mono', title: 'B&W', steps: 'grayscale(1)' },
  { name: 'cool', title: 'Cool', steps: 'hue-rotate(12deg) saturate(.8)' },
  { name: 'vibrant', title: 'Vibrant', steps: 'saturate(1.5) contrast(1.08)' },
  { name: 'soft', title: 'Soft glow', steps: 'brightness(1.08) contrast(.88)' },
]

/** The filter of a name in a list, or {@link original} when it has none, so
 * a name a list stopped offering shows the photo as it is. */
export let named = (name?: string, list: Filter[] = filters): Filter =>
  list.find((f) => f.name == name) ?? original

let unit = (n: number) => Math.min(1, Math.max(0, n))

/// chosen('vintage', 0.5)
///   -> { name: 'vintage', steps: 'sepia(.55) contrast(.88)', vignette: 0.25, strength: 0.5 }
/** The `photo_filter` value for choosing a filter, by name or as itself, at a
 * strength from 0 to 1. */
export let chosen = (
  filter: Filter | string,
  strength = 1,
  list: Filter[] = filters,
): Required<PhotoFilter> => {
  let { name, steps, vignette = 0 } = typeof filter == 'string'
    ? named(filter, list)
    : filter
  return { name, steps, vignette, strength: unit(strength) }
}

/** What a shader draws a photo filter with. No setting draws the photo as it
 * is. */
export let uniforms = (
  setting?: PhotoFilter | null,
  list: Filter[] = filters,
): Uniforms => {
  if (!setting) return { matrix: identity, vignette: 0 }
  let kept = setting.steps != null ? setting : named(setting.name, list)
  let strength = unit(setting.strength ?? 1)
  return {
    matrix: matrix(kept.steps ?? 'none', strength),
    vignette: unit(kept.vignette ?? 0) * strength,
  }
}
