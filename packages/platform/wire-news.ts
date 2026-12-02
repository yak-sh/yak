/** One person's resumable MCP notification log and its recent receipts. */
export type News = {
  seq: number
  lines: { id: number; frame: string }[]
  receipts?: { key: string; id: number }[]
}

let DEEP = 8
let RECEIPTS = 128

/** A notification and its receipt land together in one storage write. */
export let appendNews = (
  news: News,
  frame: (id: number) => string,
  key?: string,
): { id: number; next?: News } => {
  let seen = key && news.receipts?.find((receipt) => receipt.key == key)
  if (seen) return { id: seen.id }
  let id = news.seq + 1
  return {
    id,
    next: {
      seq: id,
      lines: [...news.lines, { id, frame: frame(id) }].slice(-DEEP),
      receipts: key
        ? [...news.receipts ?? [], { key, id }].slice(-RECEIPTS)
        : news.receipts,
    },
  }
}
