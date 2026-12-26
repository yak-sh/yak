// A short list of entries as a paged source. Progress is the names already
// given, so a list that gains or loses entries between pages repeats none.
import type { Checkpoints, PagedSource } from './paged-types.ts'
import type { SourceEntry } from './types.ts'

/** The entries `list` gives, at most `size` a page. It is asked again for each
 * page, and a page asked for again is given again. */
export let pagedEntries = (
  id: string,
  compatibility: string,
  list: () => AsyncIterable<SourceEntry> | Iterable<SourceEntry>,
  size = 4,
): PagedSource => ({
  id,
  compatibility,
  page: async (cursor: string | undefined, work: Checkpoints) => {
    let given = cursor === undefined
      ? []
      : await work.get<string[]>(`given/${cursor}`)
    if (!given) throw new Error(`backup checkpoint of ${id} is missing`)
    let done = new Set(given), entries: SourceEntry[] = []
    for await (let entry of list()) {
      if (done.has(entry.name)) continue
      if (entries.length == size) {
        let next = String(Number(cursor ?? 0) + 1)
        await work.put(`given/${next}`, [
          ...given,
          ...entries.map(({ name }) => name),
        ])
        return { entries, next }
      }
      entries.push(entry)
    }
    return { entries }
  },
})
