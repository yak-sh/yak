/**
 * Which kind of child stack an object is. Its parent knows the kind when it
 * opens the child, so it says so on the request ({@link KIND}), and the object
 * keeps the first it is told: one woken by its own alarm, or by a caller that
 * says another, is still what it was opened as. An object's name says nothing
 * about its kind.
 *
 * @module
 */

/** The header a parent names the kind of child it is opening in. Only the
 * parent may set it, so its door scrubs a caller's own (`./door.ts` `doorOf`). */
export let KIND = 'x-yak-kind'

/** A child as its parent asks for it: its kind, a key of the parent config's
 * `stacks`, and its name among them. */
export type Child = { kind: string; name: string }

/** Where an object keeps its kind. */
export type Kept = {
  read(): string | null | undefined
  write(kind: string): void
}

/**
 * The kind an object keeps, or `said`, kept from now on, where it keeps none.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let held: string | undefined
 * let kept = { read: () => held, write: (kind: string) => void (held = kind) }
 * assertEquals(settled(null, kept), undefined)
 * assertEquals(settled('git', kept), 'git')
 * assertEquals(settled('app', kept), 'git')
 * ```
 */
export let settled = (
  said: string | null | undefined,
  kept: Kept,
): string | undefined => {
  let held = kept.read()
  if (held) return held
  if (said) kept.write(said)
  return said || undefined
}
