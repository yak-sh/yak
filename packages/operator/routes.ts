// The routes facet: who a request to a space's store is from. The kernel is
// the only caller of the store's routes, and says in its headers whom it asks
// for, having checked them itself.
import type { Arrived, Filter } from '@yaks/api'
import { writer } from '@yaks/member/app-authority'
import { rejected } from '@yaks/tools/arguments'
import { NOBODY } from './operator-seat.ts'

/** A request without the kernel's word reaches no route. */
export let filter = (): Filter => (request) => {
  if (request.headers.get('x-yak-kernel') != '1') throw rejected(403, NOBODY)
}

/** Whom the kernel says it asks for. */
export let arrived = (): Arrived => (request) => writer(request)
