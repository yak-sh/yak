/**
 * A space's keys as the file its recovery keys open (./recovery.ts), over a
 * host's connection reads.
 *
 * @module
 */
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { ConnectionEnv, ConnectionReads } from './connection-reads.ts'
import { recoveryAt, spaceExport } from './recovery.ts'

/** What a host lends the exports. */
export type SpaceExportsHost<E extends ConnectionEnv> =
  & Pick<ConnectionReads<E>, 'readOf'>
  & {
    /** the credentials the host was started with, for the platform's space */
    workerKeys: (env: E) => Record<string, string>
  }

/** The exports of a host's spaces. */
export type SpaceExports<E> = {
  /** The space's keys as the text its recovery keys open, or null for a space
   * with none. */
  exported: (env: E, space: Space) => Promise<string | null>
  /** The recovery keys in effect for a space. */
  recipientsOf: (env: E, space: Space) => Promise<string[]>
  /** The space's keys as a file for an owner to keep; null for anyone else, or
   * a space with no key. */
  exportOf: (env: E, space: Space, who: Who) => Promise<Response | null>
}

/** Bind the exports to a host. */
export let spaceExports = <E extends ConnectionEnv>(
  { readOf, workerKeys }: SpaceExportsHost<E>,
): SpaceExports<E> => {
  let exported = (env: E, space: Space) =>
    spaceExport(env, readOf(env), space, () => workerKeys(env))
  return {
    exported,
    recipientsOf: async (env, space) =>
      (await recoveryAt(env, readOf(env), space.eid)).recipients,
    exportOf: async (env, space, who) => {
      if (who.role != 'owner') return null
      let text = await exported(env, space)
      return text == null ? null : new Response(text, {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': `attachment; filename="${space.slug}.age"`,
          'cache-control': 'no-store',
        },
      })
    },
  }
}
