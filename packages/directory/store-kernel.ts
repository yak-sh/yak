// What an app's store tells its kernel (@yaks/store/lent `Kernel`): the bytes it
// holds and that its data changed, both kept by the directory for the meter and
// the admin's list. A draft's store tells none.
import type { Kernel } from '@yaks/store/lent'
import { scheduleMark } from './used.ts'

/** What a store object lends what it tells its kernel. */
export type StoreKernelHost = {
  /** the app the store holds, once told */
  app: () => string | null
  name: () => string | null
  /** whether the directory is bound */
  bound: () => boolean
  /** keeps an app's measured bytes on its row */
  held: (app: string, bytes: number) => Promise<unknown>
  mark: Kernel['mark']
  /** whether the write under way is the store's own upkeep */
  maintenance: () => boolean
  /** the children and cache a receipt is sent through */
  sender: () => Parameters<typeof scheduleMark>[0]
  /** keeps the object running until work ends */
  keep: (work: Promise<void>) => void
  failed: Kernel['failed']
}

/** The kernel of the store `host` lends. */
export let storeKernel = (host: StoreKernelHost): Kernel => {
  let known = () =>
    !!host.app() && host.bound() && !host.name()?.startsWith('preview/')
  return {
    known,
    held: (bytes) => host.held(host.app()!, bytes),
    mark: host.mark,
    // At most a receipt an hour (./used.ts). An install or a schema move
    // changes no one's data.
    changed: () => {
      if (!known() || host.maintenance()) return
      scheduleMark(host.sender(), host.app()!, 'changed', host.keep)
    },
    wait: host.keep,
    failed: host.failed,
  }
}
