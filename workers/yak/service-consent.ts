import { Form, Rows } from '@yaks/ui/parts'
import { detailRow, listCard } from '@yaks/dashboard/page-parts'
// A page requests service access; only the platform's consent form grants it.
import { createElement as h } from 'react'
import { CallError, refused } from '@yaks/tools/errors'
import { spaceHost, url } from '@yaks/platform/host'
import { signInAt } from '@yaks/platform/routes'
import { type Directory, directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { opened, seal } from '@yaks/platform/seal'
import { held, send } from '@yaks/dashboard/page-parts'
import { page } from '@yaks/site/document'
import type { Who } from '@yaks/platform/caller'
import { whoIs } from './session.ts'
import {
  connectService,
  offeredService,
  requestService,
  serviceRole,
  serviceUser,
} from './service-call.ts'

type Ask = {
  person: string
  app: string
  service: string
  operations: string[]
  /** The source app's worker vouched for the person (session.ts `customer`). */
  customer?: true
  /** The page of the app they asked from, where Allow and Cancel return. */
  back?: string
  exp: number
}
type Consent = { person: string; request: string; exp: number }
let DOOR = '/connect/service'
let HOUR = 60 * 60

/** Retain the ask and return the platform page where it can be approved.
 * `back` is the page asked from; the person returns there once they answer,
 * if it is one of the app's own addresses. */
export let askService = async (
  env: Env,
  dir: Directory,
  source: { space: Space; app: App },
  who: Who,
  service: string,
  operations: string[],
  back?: unknown,
) => {
  let connection = await requestService(
    env,
    dir,
    source,
    who,
    service,
    operations,
  )
  let request = await seal(
    'service-request',
    {
      person: who.person!,
      app: source.app.eid,
      service,
      operations,
      ...who.customer ? { customer: true as const } : {},
      ...await own(env, dir, source, back) ? { back: back as string } : {},
      exp: Math.floor(Date.now() / 1000) + HOUR,
    } satisfies Ask,
    env.SESSION_SECRET!,
  )
  return {
    ...connection,
    url: url(env, `${DOOR}?request=${encodeURIComponent(request)}`),
  }
}

let backTo = (env: Env, source: { space: Space; app: App }) =>
  `https://${spaceHost(env, source.space.slug)}/${source.app.slug}/`

/** Whether `back` is a page of the app's own: on its space's host, or on a
 * domain attached to the app or its space. */
let own = async (
  env: Env,
  dir: Directory,
  source: { space: Space; app: App },
  back: unknown,
) => {
  if (typeof back != 'string') return false
  let at = URL.parse(back)
  if (at?.protocol != 'https:') return false
  if (at.host == spaceHost(env, source.space.slug)) return true
  let host = await dir.hostname(at.hostname)
  return !!host && !host.trashed && host.stage == 'active' &&
    [source.app.eid, source.space.eid].includes(host.serves ?? '')
}

/** Browser sessions alone reach this door; request and consent have separate seals. */
export let serviceConsent = async (req: Request, env: Env) => {
  if (req.method != 'GET' && req.method != 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let who = await whoIs(req, env, () => Promise.resolve(null))
  if (!who.person) return Response.redirect(signInAt(req.url, env), 303)
  try {
    let form = req.method == 'POST' ? await req.formData() : null
    let request = String(
      form?.get('request') ?? new URL(req.url).searchParams.get('request') ??
        '',
    )
    let ask = await opened<Ask>(
      'service-request',
      request,
      env.SESSION_SECRET!,
    )
    if (!ask || ask.person != who.person || ask.exp * 1000 <= Date.now()) {
      throw new CallError(
        'access',
        'This service request expired. Connect again from the app.',
      )
    }
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
    let source = await dir.appAt(ask.app)
    if (!source || source.app.trashed || source.space.trashed) {
      throw new CallError('missing', 'The app is unavailable')
    }
    let caller = serviceUser(source.app, {
      ...who,
      role: await serviceRole(env, dir, source, who.person),
      ...ask.customer ? { customer: true as const } : {},
    })
    let { target, tools } = await offeredService(
      env,
      dir,
      caller,
      ask.service,
      ask.operations,
    )
    if (form) {
      let consent = await opened<Consent>(
        'service-consent',
        String(form.get('consent') ?? ''),
        env.SESSION_SECRET!,
      )
      if (
        !consent || consent.person != who.person ||
        consent.request != request || consent.exp * 1000 <= Date.now()
      ) {
        throw new CallError(
          'access',
          'Open the service consent page and choose Allow.',
        )
      }
      await connectService(
        env,
        dir,
        source,
        caller,
        ask.service,
        ask.operations,
      )
      return Response.redirect(ask.back ?? backTo(env, source), 303)
    }
    let consent = await seal(
      'service-consent',
      {
        person: who.person,
        request,
        exp: ask.exp,
      } satisfies Consent,
      env.SESSION_SECRET!,
    )
    return page(
      env,
      {
        title: `Connect ${target.app.title}`,
        lead: `${source.app.title} wants to use these operations as you.`,
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "frame-ancestors 'none'",
        },
      },
      h('p', null, 'App: ', backTo(env, source)),
      h('p', null, 'Service: ', backTo(env, target)),
      listCard(ask.operations.map((name) =>
        detailRow(name, [
          tools[name].description,
          h(Rows.Meta, { key: 'pricing' }, tools[name].service!.pricing),
        ])
      )),
      h(
        Form,
        { method: 'post', action: DOOR },
        held('request', request),
        held('consent', consent),
        send('Allow'),
      ),
      h('a', { href: ask.back ?? backTo(env, source) }, 'Cancel'),
      h('p', { className: 'Note' }, `${source.app.title}, on yaks.app`),
    )
  } catch (error) {
    if (error instanceof CallError) return refused(error)
    throw error
  }
}
