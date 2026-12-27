// The door an app's store answers a document search at, loading the search
// (./document-search.ts) only when it is asked.
import type { Route } from '@yaks/api/routed'
import type { SearchHost } from './document-search.ts'

/** A store's `POST /documents/search`. The host lets in only the kernel. */
export let searchRoutes = (host: SearchHost): Route[] => [{
  method: 'POST',
  path: '/documents/search',
  handle: async (request) =>
    (await import('./document-search.ts')).searchDoor(request, host),
}]
