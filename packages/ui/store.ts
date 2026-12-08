import { useSyncExternalStore } from 'react'

/** Read a synchronous snapshot on the server and subscribe to it on mount.
 * `server` is what a server's drawing read, which hydrating over it reads
 * too (`read` by default). */
export let useStore = <T>(
  subscribe: (changed: () => void) => () => void,
  read: () => T,
  server: () => T = read,
): T => {
  let useSnapshot: (
    subscribe: (changed: () => void) => () => void,
    read: () => T,
    server: () => T,
  ) => T = useSyncExternalStore
  return useSnapshot(subscribe, read, server)
}
