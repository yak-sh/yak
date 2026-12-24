// An app as it is made, and whether its space may make one.
import { blobPrefix } from '@yaks/platform/blob-prefix'
import { handle } from '@yaks/platform/directory-names'
import {
  type Access,
  type Preview,
  type Space,
} from '@yaks/platform/directory-types'
import { rootedPrefix } from '@yaks/platform/file-root'
import { type Host } from '@yaks/platform/host'
import { buildPaused } from '@yaks/platform/standing'
import { type Visit } from '@yaks/platform/visits'
import { type Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'

/**
 * An app's row as it is born, at both doors that make one — app_new and
 * app_install. The eid is minted here rather than by a `$alias` the store
 * resolves, because the handle everything the platform keeps for this app is
 * named by is made out of it (directory.ts `handle`) and there is no second
 * moment to write it in. `former` opens at the slug it is born at: the first
 * line of an address history, which is all that word is now (T-34657). An app
 * installed over a visit (@yaks/platform/visits) takes that visit's store and
 * uploads, so nothing moves.
 */
// Born in a space the box was given a site's address for, an app is that
// site's preview (newcomer.ts `previewing`): private, whatever was asked.
export let born = (
  space: Space,
  slug: string,
  o: {
    title: string
    access: Access
    kept?: Pick<Visit, 'store' | 'blobs'> | null
    previews?: Preview | null
  },
): Bundle => {
  let eid = crypto.randomUUID()
  let files = rootedPrefix(space, { eid })
  return {
    entity: { eid },
    doc: { title: o.title },
    app: {
      slug,
      space: space.eid,
      version: 0,
      access: o.previews ? 'private' : o.access,
      store: o.kept?.store ?? handle(space, slug, eid),
      files,
      blobs: o.kept?.blobs ?? blobPrefix(space, { slug, files }),
    },
    former: { slug },
  }
}

/** Refuse building in a space whose building is paused. */
export let paused = (space: Space, site: Host): void => {
  let no = buildPaused(space, site)
  if (no) throw refuse('limit', no)
}
