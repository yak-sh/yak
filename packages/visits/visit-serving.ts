import { type Hold, type Scope, sharing } from '@yaks/fp'
import type { App } from '@yaks/platform/directory-types'
import { holder, holding, storeCookie, type Visit } from './visits.ts'
import type { Ledger } from '@yaks/platform/directory-types'
import { offered } from '@yaks/platform/installs'

type Deployments = {
  deployAt: (app: App, version: number) => Promise<Release | null>
}

/** What a stranger is served of a published release that is no longer the
 * app's live one: its files, its worker and its words. */
export type Release = Pick<
  App,
  'version' | 'source' | 'script' | 'worker' | 'lenses'
>

// What each answer has to tell its browser, by the request it answers.
let telling = new WeakMap<Request, { via: string; names: string[] }>()
let tell = (req: Request, via: string, names: string[]) => {
  if (!names.length) return
  let held = telling.get(req)
  telling.set(req, { via, names: [...held?.names ?? [], ...names] })
}

/**
 * This browser's own store of the app (@yaks/visits/visits `holding`), its
 * cookies read and what they are to say remembered for its answer. `req` is
 * the request as the browser sent it: its cookies are what it says.
 */
export let ownOf = async (
  ledger: Ledger,
  req: Request,
  via: string,
  app: string,
  newcomer: boolean,
): Promise<Visit | null> => {
  let { visit, tell: names } = await holding(
    ledger,
    {
      cookie: req.headers.get('cookie'),
      newcomer,
    },
    via,
    app,
  )
  tell(req, via, names)
  return visit
}

/** The store just made for this browser, told to it on the answer. */
export let tellBorn = (req: Request, via: string, app: string): void =>
  tell(req, via, [storeCookie(app)])

/** The answer to `req`, carrying the cookies it has to tell its browser. */
export let toldStores = (
  req: Request,
  res: Response,
  domain: string,
  age: number,
): Response => {
  let said = telling.get(req)
  if (!said || res.status == 101) return res
  let me = holder(said.via)
  let out = new Response(res.body, res)
  for (let name of said.names) {
    out.headers.append(
      'set-cookie',
      `${name}=${me}; ${domain ? `Domain=${domain}; ` : ''}` +
        `Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`,
    )
  }
  return out
}

/** One release of the app, by its version, read once per isolate: a release
 * never changes. */
let releases = new Map<string, Release | null>()
export let releaseAt = (
  dir: Deployments,
  app: App,
  version: number,
  reads: { scope?: Scope; hold?: Hold } = {},
): Promise<Release | null> =>
  sharing(
    releases,
    `${app.eid} ${version}`,
    () =>
      dir.deployAt(app, version).then((d) =>
        d
          ? {
            version: d.version,
            source: d.source,
            script: d.script,
            worker: d.worker,
            lenses: d.lenses,
          }
          : null
      ),
    { ...reads, limit: 256 },
  )

/** The source of the release the app offers, whose files anyone may have
 * (@yaks/platform/installs `offered`): the published version's. Null for an
 * app that offers none. */
export let offeredSource = async (
  dir: Deployments,
  app: App,
  reads?: { scope?: Scope; hold?: Hold },
): Promise<string | null> => {
  if (!offered(app)) return null
  let version = app.published!.version
  if (version == app.version) return app.source ?? null
  return (await releaseAt(dir, app, version, reads))?.source ?? null
}

/** The published release a stranger is served when the app has moved past
 * it. */
export let releaseFor = (
  dir: Deployments,
  app: App,
  reads?: { scope?: Scope; hold?: Hold },
): Promise<Release | null> => {
  let version = app.demo?.version
  return version == null || version == app.version
    ? Promise.resolve(null)
    : releaseAt(dir, app, version, reads)
}
