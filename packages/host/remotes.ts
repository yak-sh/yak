/** Another graph rows can be sent to. A plugin lends one from its graph facet's
 * `remotes(host, options)`, named by the host that keeps the rows; whoever
 * sends them (@yaks/task `task_move`) is told no more than this. */

import type { Member } from '@yaks/reach'

/** The place an address names there: its space, the app it is about where the
 * address names one, the project the space files work under, and the graph as
 * a reach member, whose `apply` keeps the stamps its rows carry. */
export type Place = {
  space: string
  /** the space's own entity there, which a rename keeps and {@link Remote}
   * also opens it by */
  id: string
  app?: string
  project: string
  member: Member
}

/** Opens the place an address names (`<space>/<app>` or a space), refusing one
 * that names nothing. */
export type Remote = (to: string) => Promise<Place>
