// Page graph reads are an optional cache; growth must work without them.
import type { Access } from '@yaks/graph'

export type Cache = Pick<Access, 'get'>

/** Treat a failed page read as a miss. Do not wait for the cache again in the
 * same ask; the next ask can borrow from the page normally. */
export let cached = async <T>(
  page: Cache,
  work: (cache: Cache) => T | Promise<T>,
): Promise<{ value: T; warning?: string }> => {
  let warning: string | undefined
  let value = await work({
    get: async (...args) => {
      if (warning !== undefined) return []
      try {
        return await page.get(...args)
      } catch (error) {
        warning ??= error instanceof Error ? error.message : String(error)
        return []
      }
    },
  })
  return warning === undefined ? { value } : { value, warning }
}
