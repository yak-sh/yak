// A history port is the platform primitive beneath an app's pages.
// Its path names the page; state holds whatever the app restores with it.
import { filled, used } from '@yaks/fp/fills'

export type HistoryEntry = { path: string; state: unknown }
export interface HistoryPort {
  read(): HistoryEntry
  write(entry: HistoryEntry, replace?: boolean): void
  listen(fn: (entry: HistoryEntry) => void): () => void
  back(): void
  forward(): void
}

let port: HistoryPort | undefined
/** A door installs its history before mounting an app; return the prior door
 * so a temporary host can put it back when it leaves. */
export let installHistory = (
  history?: HistoryPort,
): HistoryPort | undefined => {
  let prior = port
  port = filled(history)
  return prior
}
export let historyPort = (): HistoryPort | undefined => used(port)
