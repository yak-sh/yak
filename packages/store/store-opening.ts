/** Opens a store's storage and binds its graph before serving. */
import { rekey } from '@yaks/api/log'
import type { Actor } from '@yaks/graph'
import type { WriteLog } from '@yaks/sql'

type Opening<Word extends string> = {
  listing: () => Promise<void>
  dormant: () => boolean
  storage: () => void
  writes: () => WriteLog
  writer: (request: Request) => Actor | null
  gather: () => void
  settle: () => void
  name: () => string | null
  pending: (name: string) => void
  budget: (name: string) => void
  prepare: () => Promise<void>
  fencing: (run: () => void) => void | Promise<void>
  atomic: (run: () => void) => void
  heard: (request: Request) => [Word, string][]
  write: (key: Word, value: string) => void
  bind: () => void
  told: (heard: Map<Word, string>) => void
  copied: () => boolean
  forgive: () => Promise<void>
}

let logged = (
  writes: WriteLog,
  dormant: boolean,
  writer: Opening<string>['writer'],
): void => {
  // The write log must stand even when the graph cannot boot. A dormant
  // store leaves kept writes alone; otherwise recover interrupted writes
  // and name old receipts by their writer before anyone reads them.
  writes.raise()
  if (dormant) return
  writes.interrupted()
  writes.revived()
  rekey(writes, writer)
}

let bind = <Word extends string>(
  host: Opening<Word>,
  request?: Request,
): void | Promise<void> =>
  host.fencing(() =>
    host.atomic(() => {
      // Bind with the first request's capabilities so admission does not need
      // to replace the graph to teach it its app and access mode.
      let heard = new Map(request ? host.heard(request) : [])
      for (let [key, value] of heard) host.write(key, value)
      host.bind()
      host.told(heard)
    })
  )

export let openStore = async <Word extends string>(
  host: Opening<Word>,
  request?: Request,
): Promise<void> => {
  await host.listing()
  host.storage()
  logged(host.writes(), host.dormant(), host.writer)
  host.gather()
  host.settle()
  let remembered = host.name()
  let name = request?.headers.get('x-store') ?? remembered ?? ''
  if (!host.dormant()) host.pending(name)
  host.budget(name)
  await host.prepare()
  await bind(host, request)
  if (host.copied()) await host.forgive()
}
