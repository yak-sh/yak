import { Form, Rows } from '@yaks/ui/parts'
import { detailRow, listCard } from '@yaks/dashboard/page-parts'
// A page requests service access; only the platform's consent form grants it.
import { createElement as h } from 'react'
import { CallError, refused } from '@yaks/tools/errors'
import { spaceHost, url } from '@yaks/platform/host'
import { signInAt } from '@yaks/platform/routes'
import type { Directory } from '@yaks/platform/directory-client'
import { opened, seal } from '@yaks/platform/seal'
import { held, send } from '@yaks/dashboard/page-parts'
import type { Who } from '@yaks/platform/caller'
import {
  connectService,
  offeredService,
  requestService,
  serviceRole,
  serviceUser,
} from './service-call.ts'
import type { ServiceHost, Source } from './service-host.ts'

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
  host: ServiceHost,
  dir: Directory,
  source: Source,
  who: Who,
  service: string,
  operations: string[],
  back?: unknown,
): Promise<{ connection: string; at: string; url: string }> => {
  let connection = await requestService(
    host,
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
      ...await own(host, dir, source, back) ? { back: back as string } : {},
      exp: Math.floor(Date.now() / 1000) + HOUR,
    } satisfies Ask,
    host.env.SESSION_SECRET!,
  )
  return {
    ...connection,
    url: url(host.env, `${DOOR}?request=${encodeURIComponent(request)}`),
  }
}

let backTo = ({ env }: ServiceHost, source: Source) =>
  `https://${spaceHost(env, source.space.slug)}/${source.app.slug}/`

/** Whether `back` is a page of the app's own: on its space's host, or on a
 * domain attached to the app or its space. */
let own = async (
  host: ServiceHost,
  dir: Directory,
  source: Source,
  back: unknown,
) => {
  if (typeof back != 'string') return false
  let at = URL.parse(back)
  if (at?.protocol != 'https:') return false
  if (at.host == spaceHost(host.env, source.space.slug)) return true
  let found = await dir.hostname(at.hostname)
  return !!found && !found.trashed && found.stage == 'active' &&
    [source.app.eid, source.space.eid].includes(found.serves ?? '')
}

/** Browser sessions alone reach this door; request and consent have separate seals. */
export let serviceConsent = async (
  req: Request,
  host: ServiceHost,
): Promise<Response> => {
  let { env } = host
  if (req.method != 'GET' && req.method != 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let who = await host.whoIs(req)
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
    let dir = host.directory()
    let source = await dir.appAt(ask.app)
    if (!source || source.app.trashed || source.space.trashed) {
      throw new CallError('missing', 'The app is unavailable')
    }
    let caller = serviceUser(source.app, {
      ...who,
      role: await serviceRole(host, dir, source, who.person),
      ...ask.customer ? { customer: true as const } : {},
    })
    let { target, tools } = await offeredService(
      host,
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
        host,
        dir,
        source,
        caller,
        ask.service,
        ask.operations,
      )
      return Response.redirect(ask.back ?? backTo(host, source), 303)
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
    return await host.page(
      {
        title: `Connect ${target.app.title}`,
        lead: `${source.app.title} wants to use these operations as you.`,
        headers: {
          'cache-control': 'private, no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "frame-ancestors 'none'",
        },
      },
      h('p', null, 'App: ', backTo(host, source)),
      h('p', null, 'Service: ', backTo(host, target)),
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
      h('a', { href: ask.back ?? backTo(host, source) }, 'Cancel'),
      h('p', { className: 'Note' }, `${source.app.title}, on yaks.app`),
    )
  } catch (error) {
    if (error instanceof CallError) return refused(error)
    throw error
  }
}
