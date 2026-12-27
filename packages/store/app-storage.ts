// Erasing an app's storage: it is cleared before a fresh graph is planted.
import { Refused } from '@yaks/graph/errors'
import { PLATFORM_STORE } from '@yaks/platform/names'

type Page = { close?(code: number, reason: string): void }

/** What a store object lends its erase. */
export type EraseHost<T extends Page> = {
  name: () => string
  kind: () => string
  /** forgets what the store's serving copy and its lexicon hold */
  forget: () => Promise<unknown>
  pages: () => Iterable<T>
  close: (page: T) => void
  /** empties the storage, the object's own memory with it */
  clear: () => Promise<void>
  /** binds the empty file and raises its slots */
  open: () => void
  write: (key: 'name' | 'kind', value: string) => void
  /** plants the schema, answering why it would not start */
  boot: () => Response | null
}

/** Everything in a store, gone, and the store born again on the spot: an app
 * made later at the same address finds a planted, empty graph rather than one
 * with no tables at all. Clearing takes the object's own memory, so its name
 * and kind are written back before it boots, since they say which vocabulary it
 * speaks. */
export let eraseStore = async <T extends Page>(
  host: EraseHost<T>,
): Promise<Response> => {
  let name = host.name(), kind = host.kind()
  if (name == PLATFORM_STORE) {
    throw new Refused('The directory cannot be erased')
  }
  await host.forget()
  for (let page of host.pages()) {
    host.close(page)
    try {
      page.close?.(1000, 'deleted')
    } catch { /* already gone */ }
  }
  await host.clear()
  host.open()
  if (name) host.write('name', name)
  host.write('kind', kind)
  return host.boot() ?? Response.json({ ok: true })
}
