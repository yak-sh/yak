// A global a test sets for a while, such as `document` for a page it draws,
// and puts back. Files run in one runtime, so whatever is there may be
// another module's: the terminal's document is installed read-only as its
// module loads (@yaks/browse/tui/doc), and a plain assignment over it throws.

/**
 * Lend `globalThis[name]` the value `value`, over whatever is there, read-only
 * or not; the call it returns puts back what was there, or removes the name
 * where nothing was. Name another object `on` to lend on it instead: a
 * prototype every linkedom page shares, say, which a test must give back as
 * it would a global, since files run in one runtime.
 *
 * ```ts
 * import { equal, lend } from '@yaks/testing'
 *
 * let back = lend('lent', 1)
 * equal((globalThis as { lent?: number }).lent, 1)
 * back()
 * equal('lent' in globalThis, false)
 * ```
 */
export let lend = (
  name: string,
  value: unknown,
  on: object = globalThis,
): () => void => {
  let prior = Object.getOwnPropertyDescriptor(on, name)
  Object.defineProperty(on, name, {
    value,
    configurable: true,
    writable: true,
  })
  return () => {
    if (prior) Object.defineProperty(on, name, prior)
    else Reflect.deleteProperty(on, name)
  }
}
