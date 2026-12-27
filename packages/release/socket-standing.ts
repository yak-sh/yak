// Whether a socket an app's store holds may still be answered. Its attachment
// keeps the caller's identity across wakes, and the directory supplies current
// standing for each frame, including a browser's visit to the app and a
// draft's preview link.
import type { Actor, ReadOpts } from '@yaks/graph'
import { mode, type Policy, reads, writes as mayWrite } from '@yaks/member'
import type { Vouch } from '@yaks/member/app-authority'
import type { Directory } from '@yaks/platform/directory-client'
import { instrumentActor } from '@yaks/platform/instrument'
import { PASSES } from '@yaks/platform/names'

/** What a store lends the standing of its sockets. */
export type SocketStandingHost = {
  /** the app the store holds, or null where no directory is bound */
  app: () => string | null
  directory: () => Directory
  /** the paired screen a preview link carries */
  screen: (
    dir: Directory,
    eid: string,
  ) => Promise<{ person?: string | null } | null>
  /** brings a request's vouch and access up to date with the directory */
  learn: (request: Request) => Promise<unknown>
  vouchOf: (request: Request) => Vouch
  /** keeps a caller's standing */
  vouch: (vouch: Vouch) => void
  /** drops a person's standing */
  forget: (actor: Actor | null | undefined, person: string) => void
  /** told of a check that failed, which answers no */
  failed: (error: unknown) => unknown
}

/** Asks whether a socket's caller may still read, by the store's own grants
 * (`local`) where the directory gives none. */
export type SocketStanding = (
  local: Pick<Policy, 'levelOf'>,
  person: string | null,
  actor?: Actor | null,
  held?: ReadOpts,
  branch?: number,
) => Promise<boolean>

// A preview link's: it reads while its draft is shown and its maker may write.
let previewing = async (
  host: SocketStandingHost,
  app: string,
  via: string,
  held: ReadOpts,
  branch?: number,
): Promise<boolean> => {
  let dir = host.directory()
  let link = await dir.previewLinkAt(via)
  if (!link || link.app != app) return false
  let [{ targetOf }, { reading, shows }, { withLegacy }] = await Promise.all([
    import('./app-preview.ts'),
    import('./preview.ts'),
    import('./draft-choice.ts'),
  ])
  let [current, paired, drafts] = await Promise.all([
    targetOf(dir, link.space, link.person, app),
    link.screen ? host.screen(dir, link.screen) : null,
    link.version == null ? dir.drafts({ eid: app }) : [],
  ])
  if (
    !current.space || current.space.trashed || !current.app ||
    current.app.trashed || !mayWrite(current.role) ||
    link.screen && paired?.person != link.person
  ) return false
  let ticket = {
    ...link,
    of: link.draft,
    screen: link.screen ?? undefined,
    version: link.version ?? undefined,
  }
  let draft = shows(ticket, withLegacy(current.app, drafts))
  let role = reading(ticket, !!draft) ? 'viewer' : current.role
  if ((draft?.branch ?? undefined) != branch || role != held.level) {
    return false
  }
  host.vouch({ person: null, via, level: role, title: null, browsers: [] })
  return true
}

/** The standing of one store's sockets. */
export let socketStanding =
  (host: SocketStandingHost): SocketStanding =>
  async (local, person, actor, held, branch) => {
    let app = host.app()
    if (!app) return false
    let via = instrumentActor(actor)?.via
    if (!person && via && held?.browsers?.length === 0 && held.level) {
      return await previewing(host, app, via, held, branch)
    }
    // Retire sockets opened by older links that impersonated their maker.
    if (person && via == app && person != app) return false
    let req = new Request('http://store', {
      headers: {
        'x-yak-app': app,
        ...(person ? { 'x-yak-person': person } : {}),
        ...(person && actor?.by && actor.by != person
          ? { 'x-yak-actor': actor.by }
          : {}),
        ...(via ? { 'x-yak-via': via } : {}),
        ...(held?.passes?.length ? { [PASSES]: held.passes.join(',') } : {}),
      },
    })
    try {
      await host.learn(req)
      let v = host.vouchOf(req)
      let access = mode(req.headers.get('x-yak-access'))
      if (
        (held?.roles || v.roles) &&
        (held?.level != v.level ||
          (held?.roles ?? []).length != (v.roles ?? []).length ||
          held?.roles?.some((role) => !v.roles?.includes(role)))
      ) return false
      if (
        reads(access, v.level, v.friend) ||
        !v.roles && reads(access, await local.levelOf(person, app))
      ) {
        host.vouch(v)
        return true
      }
    } catch (error) {
      host.failed(error)
    }
    if (person) host.forget(actor, person)
    return false
  }
