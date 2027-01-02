/**
 * What the iOS shell draws as its own: the kit parts iOS has a control for.
 * The shell (`native/kit.tsx`) holds a drawing for each, and anything showing
 * a part as an iPhone draws it mounts with the same `claims`.
 *
 * @module
 */

/** The kit parts the iOS shell claims in its look (`Look` `claims`). */
export let claims = ['Composer', 'Tabs'] as const

/** The name of a part the iOS shell claims. */
export type Claim = typeof claims[number]
