// Page graph reads are an optional cache; growth must work without them.
import type { Access } from '@yaks/graph'

export type Cache = Pick<Access, 'get'>

const missed = Symbol('page cache time budget expired')

/** Bound the time spent borrowing per growth request. If the page is busy,
 * work out the missing ground in the worker rather than waiting for the
 * message channel to time out. Unexpected read failures still get reported. */
export let cached = async <T>(
  page: Cache,
  work: (cache: Cache) => T | Promise<T>,
  budgetMs = 750,
): Promise<{ value: T; warning?: string }> => {
  let deadline = performance.now() + budgetMs
  let bypass = false
  let warning: string | undefined
  let value = await work({
    get: async (...args) => {
      let left = deadline - performance.now()
      if (bypass || left <= 0) return []
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        let result = await Promise.race([
          page.get(...args),
          new Promise<typeof missed>((resolve) => {
            timer = setTimeout(() => resolve(missed), left)
          }),
        ])
        if (result !== missed) return result
        bypass = true
        return []
      } catch (error) {
        bypass = true
        warning ??= error instanceof Error ? error.message : String(error)
        return []
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    },
  })
  return warning === undefined ? { value } : { value, warning }
}
