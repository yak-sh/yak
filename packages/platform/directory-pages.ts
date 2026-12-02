import { type Built, line, sub } from '@yaks/query'

type Row = { entity: { eid: string } }
type Read<R> = (query: Built) => Promise<R[]>

// The directory can relay a budget refusal from a rolling Store release.
export let overBudget = (error: unknown) =>
  /(?:^|: )Query page exceeds the Store read budget\./.test(
    error instanceof Error
      ? error.message
      : typeof error == 'string'
      ? error
      : '',
  )

/** Read history in stable entity order. Halve a page whose rows are wider
 * than expected. A single row that still cannot be read is a platform error. */
export let directoryPages = async <R extends Row>(
  read: Read<R>,
  query: Built,
  size: number,
): Promise<R[]> => {
  let rows: R[] = []
  let cursor = line``
  for (;;) {
    let page: R[]
    try {
      page = await read(
        line`${sub(query)}&.order=entity.eid&.limit=${size}${sub(cursor)}`,
      )
    } catch (error) {
      if (!overBudget(error)) throw error
      if (size == 1) {
        throw new Error(
          'A directory history row exceeds the Store read budget',
          {
            cause: error,
          },
        )
      }
      size = Math.floor(size / 2)
      continue
    }
    rows.push(...page)
    if (page.length < size) return rows
    cursor = line`&.after=${page.at(-1)!.entity.eid}`
  }
}
