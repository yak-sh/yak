/**
 * The text of a function a page runs alone, as an inline `<script>` carries
 * it: `(${script(fn)})(…)`.
 *
 * Here it is the function's own source. A bundle that keeps names wraps
 * each function named inside `fn` in a helper of its own, which a page's
 * inline script does not have, so a bundle puts each `script(fn)` in its
 * place as `fn`'s source compiled apart (@yaks/esbuild/scripts). Either
 * way `fn` may name what it likes, and reaches for nothing outside itself.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { script } from '@yaks/ui/script'
 * let twice = (n: number) => {
 *   let double = (m: number) => m * 2
 *   return double(n)
 * }
 * assertEquals(new Function(`return (${script(twice)})(4)`)(), 8)
 * ```
 *
 * @module
 */

// deno-lint-ignore no-explicit-any
export let script = (fn: (...args: any[]) => unknown): string => String(fn)
