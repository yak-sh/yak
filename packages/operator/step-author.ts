// A stored step's author as an app's store holds them when it runs: what they
// may read, and the store's own door with them at it, so a step writes what
// its author could write by hand and nothing more (@yaks/workflow `Authored`).
import type { Door } from '@yaks/durable-object/door'
import { type Level, writes } from '@yaks/member'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Role } from '@yaks/platform/directory-types'
import type { Acting } from '@yaks/workflow'
import type { Graph } from '@yaks/graph'
import { metaOf } from '@yaks/store/meta'

/** What a host knows of the people who may write an app's steps. */
export type AuthorHost = {
  /** the person an author stands for: an agent's, or themself */
  person: (author: string) => Promise<string>
  standing: (
    person: string,
  ) => Promise<{ role: Level | null; roles?: string[] }>
  /** whether they are the platform's admin, an owner in every space */
  admin: (person: string) => Promise<boolean>
  door: () => Door
  /** the store's reads, each judged by whom it names */
  graph: Pick<Graph, 'read'>
}

/** `author` at their standing in `app` now, or null where they may no longer
 * write it. The app's own worker writes as its editor. */
export let authorAt = async (
  author: string,
  app: string,
  host: AuthorHost,
): Promise<Acting | null> => {
  let person = author == app ? app : await host.person(author)
  let held: { role: Level | null; roles?: string[] } = person == app
    ? { role: 'editor' }
    : await host.standing(person)
  if (!writes(held.role) && await host.admin(person)) held = { role: 'owner' }
  let { role, roles } = held
  if (!writes(role)) return null
  let who: Who = {
    person,
    role: role as Role,
    ...roles ? { roles } : {},
    ...author != person ? { actor: author } : {},
  }
  return {
    read: (query) =>
      host.graph.read(query, {
        person,
        level: role,
        ...roles ? { roles } : {},
        // The app's own worker reads its people's rows to serve them.
        ...person == app ? { administrative: true } : {},
      }),
    write: (bundles) => metaOf(host.door()).apply(bundles, vouched(who)),
  }
}
