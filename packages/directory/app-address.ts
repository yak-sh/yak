// Who an app is open to, and the address it takes in its space.
import type { Bundle } from '@yaks/graph'
import { picked } from '@yaks/connector/command-pool'
import { narrowed } from '@yaks/identity/grants'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { refuse, text } from '@yaks/tools/arguments'
import type { CallError } from '@yaks/tools/errors'
import type { Trash } from './app-trash-tools.ts'
import type { Who } from '@yaks/platform/caller'
import { type Directory } from '@yaks/platform/directory-client'
import { MODES } from './directory.ts'
import { RESERVED } from '@yaks/platform/directory-names'
import type { Access, App, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host, spaceHost } from '@yaks/platform/host'
import { landing } from '@yaks/platform/installs'

/** What taking an address reads, and how it puts an app in the trash. */
export type Addressing = {
  site: Host
  directory: Pick<Directory, 'app' | 'former' | 'claimApp'>
  trash: Pick<Trash, 'discard'>
}

/** An `access` argument, or the refusal naming the modes. */
export let access = (v: unknown): Access => {
  let s = text(v, 'access')
  if (!(MODES as readonly string[]).includes(s)) {
    throw refuse('arguments', `access: one of ${MODES.join(', ')}`)
  }
  return s as Access
}

/** Who an app at this access is open to, in a sentence's words. */
export let told = (access: Access): string =>
  access == 'open'
    ? 'anyone with the link can use it, signed in or not'
    : access == 'friends'
    ? 'space owners, confirmed friends of a space owner and people with an app grant can read it'
    : access == 'private'
    ? 'only its members can see it; member_add mails an invitation to one'
    : 'anyone with the link can see it; only its members can change it'

// The first numbered address beside `slug` that no app answers at, live or
// by redirect: the one to build at instead.
let vacancy = (work: Addressing, space: Space, slug: string) =>
  landing(slug, slug, async (at) => {
    if (RESERVED.has(at)) return false
    let [held, left] = await Promise.all([
      work.directory.app(space, at),
      work.directory.former(space, at),
    ])
    return (!held || !!held.trashed) && !left
  })

// What a caller asking for an address an app holds is answered: that app,
// and where to build instead. Nothing was made, and the app stays. An app being
// renamed there (`renaming`) can still take the address over, once the app
// that holds it is renamed aside: letters reach one or the other throughout.
let occupied = (
  work: Addressing,
  space: Space,
  app: App,
  free: string,
  renaming: boolean,
) =>
  refusalWords(
    `app ${app.slug} exists in ${space.slug}: ${app.title} (${app.eid}), ` +
      `${
        appUrl(space, app, work.site)
      }. Nothing was made or changed. Build at ` +
      `${free}, which is free; an app is never deleted` +
      `${renaming ? '' : ', moved'} or replaced to take its slug. `,
    ...(renaming
      ? [
        `If the person wants this app to take over ${app.slug}'s address and ` +
        'its email, rename that app aside first with ',
        commandRef('app_set', { app: app.slug, slug: free }),
        ', then repeat this rename; no letter is lost. ',
      ]
      : []),
    `To change ${app.slug}, `,
    ...(app.installed
      ? [
        'use ',
        commandRef('app_update', { app: app.slug }),
        " to take its publisher's release, ",
      ]
      : []),
    'write files with ',
    commandRef('app_files'),
    ' and release them with ',
    commandRef('app_deploy', { app: app.slug }),
    '.',
  )

export let occupiedAt = async (
  work: Addressing,
  space: Space,
  app: App,
  slug: string,
  renaming = false,
): Promise<CallError> =>
  refuse(
    'conflict',
    occupied(work, space, app, await vacancy(work, space, slug), renaming),
  )

// Taking an address supersedes redirects and any legacy trash reservation.
// `apps`, where the caller has already read the space's, answers who holds
// the address without asking the directory again.
export let taking = async (
  work: Addressing,
  space: Space,
  slug: string,
  who: Who,
  by?: string,
  apps?: App[],
): Promise<Bundle[]> => {
  let taken = apps
    ? apps.find((a) => a.slug == slug) ?? null
    : await work.directory.app(space, slug)
  if (taken && taken.eid != by) {
    if (!taken.trashed) {
      throw await occupiedAt(work, space, taken, slug, by != null)
    }
    await work.trash.discard(space, taken, who)
  }
  return work.directory.claimApp(space, slug, by, apps)
}

/** Whose apps a selector is read among, and the space their grant is narrowed
 * to, if it is. */
export type Asker = {
  person: string
  space?: string | null
  spaceEid?: string | null
}

/** The app a selector (`slug` or `space/slug`) names among those its asker
 * reaches, with the address of its API, or why it names none. An app of a
 * space they don't reach reads as no app at all. */
export let resolveApp = async (
  site: Host,
  dir: Directory,
  who: Asker | null,
  said: string,
): Promise<
  { app: string; url: string } | {
    status: 400 | 401 | 404
    code: string
    message: string
  }
> => {
  let no = (status: 400 | 401 | 404, code: string, message: string) => ({
    status,
    code,
    message,
  })
  if (!who) return no(401, 'sign_in', 'Sign in with yak auth yaks.app first')
  if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/.test(said)) {
    return no(400, 'arguments', 'name an app by its slug or <space>/<app>')
  }
  let reach = who.space
    ? narrowed(dir, who.space, who.spaceEid ?? undefined)
    : dir
  let found = picked(await reach.reachable(who.person), said)
  if (!found.length) {
    return no(404, 'not_found', `no app ${said} in your spaces`)
  }
  if (found.length > 1) {
    return no(
      400,
      'arguments',
      `${said} is in several spaces — name <space>/<app>`,
    )
  }
  let { space, app } = found[0]
  return {
    app: `${space.slug}/${app.slug}`,
    url: `https://${spaceHost(site, space.slug)}/${app.slug}/api`,
  }
}
