// Erasing an app's storage: it is cleared before a fresh graph is planted.
import { Refused } from '@yaks/graph/errors'
import { PLATFORM_STORE } from '@yaks/platform/names'

type Page = { close?(code: number, reason: string): void }

/** Close the old graph's pages, clear the whole storage, then plant again. */
export let eraseStore = async <T extends Page>(name: string, host: {
  pages: Iterable<T>
  close: (page: T) => void
  clear: () => Promise<void>
  plant: (name: string) => Response
}): Promise<Response> => {
  if (name == PLATFORM_STORE) {
    throw new Refused('The directory cannot be erased')
  }
  for (let page of host.pages) {
    host.close(page)
    try {
      page.close?.(1000, 'deleted')
    } catch { /* already gone */ }
  }
  await host.clear()
  return host.plant(name)
}
