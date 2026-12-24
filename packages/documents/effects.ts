// The `yak/documents` effects facet on a host with no converter of its own to
// lend (@yaks/platform/released): it reads an upload with the local one
// (./document-local.ts). yaks.app's facet lends its models' instead and calls
// ./extracting.ts, so a Worker never bundles the local reader.
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import { local } from './document-local.ts'
import { extracting, type Reading } from './extracting.ts'

export let effects = (
  host: Host,
  { store }: { store: Reading },
): Handlers =>
  extracting(host, {
    store: { ...store, converter: store.converter ?? local },
  })
