// Two doors a connection answers at: the Connect button an app asks each person
// to press, at the app's own address, and the webhooks a service sends.
//
// An app may ask each person who uses it to connect their own account
// (@yaks/connections `each`). The platform draws the Connect button for it, at
// the app's own address, `/<app>/api/connections/<integration>`: the page says
// which app wants which service, and connecting there makes the person's own
// connection, owned by them and shown on their own space's connections page,
// and brings them back to the app. The space holds only the ask, which its page shows and
// nobody connects.
//
// A webhook lands as a `hook` (@yaks/hook) in the store of an app that uses
// the connection, at `/_yaks/hooks/<app>/<connection>` on the space's own
// address, checked and kept by @yaks/connections/webhook.
import { decodedPath } from '@yaks/platform/routes'
import { domainOf } from '@yaks/platform/routes'
import { accessOf, whyOf } from './why.ts'
import { appReads } from '@yaks/platform/app-authority'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import {
  connect,
  CONNECTION,
  fieldsOf,
  type Given,
  holds,
  keyed,
  known,
  need,
  REFUSED,
  USES,
  using,
} from './mod.ts'
import { edgeEid } from '@yaks/edge'
import { webhook } from './webhook.ts'
import { givenOf } from './form.ts'
import type { Space } from '@yaks/platform/directory-types'
import { comp } from './connection-reads.ts'
import { faceOf, strs } from './connections-rows.ts'
import { apex } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import type { Door } from '@yaks/platform/routes'
import { OURS, signInAt } from '@yaks/platform/routes'
import { caught } from '@yaks/workerd/defects'
import { vaulted, vaultOf } from './vault.ts'
import { instructionsOf } from './connection-catalog.ts'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { ConnectionReads } from './connection-reads.ts'
import type { Settling } from './connection-settling.ts'
import type { Door as Store } from '@yaks/durable-object/door'
import type { ActsEnv } from './connection-acts.ts'
import { no, type Said } from './connection-acts.ts'
import type { ConnectionApps } from './connection-apps.ts'
import { type ConnectionSignIn, enabled } from './connection-signin.ts'
import type { Face } from './connections-page.ts'
import type { App } from '@yaks/platform/directory-types'

/** Where a service's webhooks for one app and connection arrive. */
export let HOOKS: string = `${OURS}/hooks/`

// Where an app sends a person to connect their own account, within its
// `/api/`.
let OWN = '/connections/'

/** A request at an app's own address. */
export type AppAsked<E> = {
  env: E
  req: Request
  path: string
  space: Space
  app: App
  who: Who
  refuse: (what?: string) => Promise<Response>
}

/** What the page asking a person to connect their own account shows. */
export type AskConnect = {
  app: string
  face: Face
  keyed: boolean
  on: boolean
  held: boolean
  refused: boolean
  back: string
  why?: ReturnType<typeof whyOf>
  access?: string[]
  say?: string
  no?: boolean
}

/** What a host lends the doors. */
export type OpensDoors<E extends ActsEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf' | 'readOf'>
  & Pick<Settling<E>, 'settling'>
  & Pick<ConnectionSignIn<E>, 'signingIn'>
  & Pick<ConnectionApps<E>, 'usedBy'>
  & {
    directory: (env: E) => Directory
    /** an app's own store */
    appStore: (env: E, space: Space, app: App) => Store
    lost: (env: E) => Response | Promise<Response>
    askConnect: (at: AskConnect, env: E) => Response | Promise<Response>
  }

/** The doors, bound to one host. */
export type ConnectionDoors<E extends ActsEnv> = {
  own: (asked: AppAsked<E>) => Promise<Response | null>
  hook: Door<E>
}

/** Bind the doors to a host. */
export let connectionDoors = <E extends ActsEnv>({
  ctxOf,
  readOf,
  settling,
  signingIn,
  usedBy,
  directory,
  appStore,
  lost,
  askConnect,
}: OpensDoors<E>): ConnectionDoors<E> => {
  // The Connect button an app asks for, drawn by the platform at the app's own
  // address. Whoever may read the app may connect their own account for it, once
  // the app asks each person for that integration; what they connect is theirs,
  // and only they call out through it. A sign-in is begun at the platform's
  // address, so a request at a space's own domain is sent to the same page there
  // first.
  let own: ConnectionDoors<E>['own'] = async (
    { env, req, path, space, app, who, refuse },
  ) => {
    if (!path.startsWith(OWN)) return null
    let integration = decodedPath(path.slice(OWN.length))
    if (integration == null) return lost(env)
    let here = `https://${space.slug}.${apex(env)}/${app.slug}/api${path}${
      new URL(req.url).search
    }`
    if (!domainOf(req, env)) return Response.redirect(here, 303)
    if (!who.person) return Response.redirect(signInAt(here, env), 303)
    if (!appReads(app.access, who)) return refuse('not_a_reader')
    let c = ctxOf(env, who)
    let asked = await using(c.graph.read, {
      app: app.eid,
      integration,
      owner: space.eid,
      each: true,
    })
    let i = asked && await known(c.graph.read, integration)
    if (!asked || !i || (i.testing && !enabled(req).includes(integration))) {
      return lost(env)
    }
    let back = `https://${space.slug}.${apex(env)}/${app.slug}/`
    let page = async (said?: Said) => {
      // A sign-in finished at a broker shows as connected here too.
      await settling(env, [who.person!], integration)
      let mine = await using(c.graph.read, {
        app: app.eid,
        integration,
        owner: who.person!,
        each: true,
      })
      // The app's ask, which says why it wants one.
      let [ask] = await c.graph.read(
        line`.entity.eid=${
          edgeEid(app.eid, USES, asked.entity.eid)
        }&.${USES}&*`,
      )
      return askConnect({
        app: app.title,
        why: whyOf(ask),
        access: accessOf(i, strs(comp(asked, CONNECTION).scopes)),
        face: await faceOf(integration, i, await instructionsOf(env, i)),
        keyed: keyed(i),
        on: !keyed(i) || vaulted(env),
        held: holds(mine),
        refused: !!mine?.[REFUSED],
        back,
        ...said,
      }, env)
    }
    if (req.method != 'POST') return page()
    let form = await req.formData().catch(() => new FormData())
    let given = givenOf(form, fieldsOf(i))
    if (keyed(i) && !vaulted(env)) {
      return page(no('Saving credentials is currently unavailable.'))
    }
    if (keyed(i) && typeof given == 'string') return page(no(given))
    try {
      // Their own is read by the name the app's ask gives it.
      let [ask] = await c.graph.read(
        line`.entity.eid=${edgeEid(app.eid, USES, asked.entity.eid)}&.${USES}`,
      )
      let binding = comp(ask, USES).binding
      let [made] = await c.graph.apply(
        await need(c.graph.read, {
          owner: who.person,
          app: app.eid,
          integration,
          scopes: (comp(asked, CONNECTION).scopes ?? []) as string[],
          each: true,
          binding: typeof binding == 'string' ? binding : undefined,
        }),
      )
      let eid = made.entity.eid
      if (!keyed(i)) return await signingIn(req, env, c, space, who, eid, back)
      await connect(c, eid, given as Given)
      let [now] = await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
      return now?.exception
        ? page(
          no(String(comp(now, 'content').body ?? 'It could not be saved.')),
        )
        : Response.redirect(back, 303)
    } catch (e) {
      if (e instanceof CallError) return page(no(e.message))
      caught(e, { request: `POST /api${path}` })
      return page(no(e instanceof Error ? e.message : "That didn't work."))
    }
  }

  // A webhook, kept in the app's store as the request it was.
  let hook: Door<E> = async ({ env, req, path, space: slug }) => {
    if (slug == null || !path.startsWith(HOOKS)) return null
    let [name, eid, ...rest] = path.slice(HOOKS.length).split('/')
    return await webhook({
      request: req,
      path,
      read: readOf(env),
      vault: vaultOf(env),
      find: async () => {
        let dir = directory(env)
        // A hook keeps arriving at the address it was registered with after the
        // space or the app moves, and its sender follows no redirect, so it is
        // served where it lands (directory.ts `answering`, D-131924).
        let space = rest.length ? null : await dir.answering(slug)
        let app = space && name ? await dir.answeringApp(space, name) : null
        let connection = space && app && !app.trashed
          ? await usedBy(env, space.eid, app.eid, eid)
          : null
        return space && app && connection
          ? {
            connection,
            keep: (hook) =>
              metaOf(appStore(env, space, app)).apply(hook, KERNEL),
          }
          : null
      },
    })
  }

  return { own, hook }
}
