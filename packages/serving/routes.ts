// The routes facet: a meta-stack's apps at `/<app>/` on its own host. The app
// is an entity of the stack's graph, and its answer comes from its child stack
// through the children loan (@yaks/host/children), so nothing here knows what
// machine runs it. A request is forwarded at its path below the app, told its
// mount and the address the browser asked. The child is told who is asking and
// never sees the credential.
//
// Only a request by the person the config names, or by this process itself,
// which a request naming nobody is, is vouched as the apps' owner. A caller
// through a link stands in a session of its own, and is a stranger here.
import { type Passing, rebuild } from '@yaks/api'
import type { Actor, Bundle, Eid } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { mode, reads } from '@yaks/member/words'
import { nobody, vouched, type Who } from '@yaks/platform/caller'
import { SLUG, storeName } from '@yaks/platform/names'
import {
  ADDRESS,
  admitted,
  collapsed,
  cors,
  MOUNT,
  unmounted,
} from '@yaks/platform/routes'
import { line } from '@yaks/query'
import { forwarding } from '@yaks/store/door'
import { moved } from './answers.ts'

/** What this facet reads off the host it is composed into. */
export type Hosting = Pick<
  Host,
  'graph' | 'vocab' | 'children' | 'config' | 'me' | 'who'
>

type App = Bundle & {
  app: { slug: string; space?: Eid; access?: string; store?: string | null }
}

export let routes = (host: Hosting): Passing[] => {
  if (!host.config.stacks?.app) return []
  let { graph } = host

  // A read answers only the components it names, so the trash is left out by
  // the query, in a graph that has one.
  let named = async (slug: string): Promise<App[]> =>
    await graph.read(
      host.vocab.comp('trashed')
        ? line`.app.slug=${slug}&!trashed`
        : line`.app.slug=${slug}`,
    ) as App[]

  let asking = async (req: Request): Promise<Who> => {
    let said = host.config.person
    let actor: Actor | null = await host.who(req)
    if (!said || !actor) return nobody
    let person = (await graph.address([said])).get(said) ?? said
    let own = actor.by ? actor.by == person : actor.via == host.me
    return own ? { person, role: 'owner' } : nobody
  }

  let handle = async (asked: Request): Promise<Response | null> => {
    let url = new URL(collapsed(asked).url)
    let [, slug, ...rest] = url.pathname.split('/')
    if (!SLUG.test(slug)) return null
    let apps = await named(slug)
    if (!apps.length) return null
    if (apps.length > 1) {
      return new Response(`More than one space here has an app at /${slug}/.`, {
        status: 409,
      })
    }
    let mount = `/${slug}/`
    if (!rest.length) return moved(asked, mount + url.search)

    // A page elsewhere writes nothing here, and reads as nobody.
    let given = admitted(asked, url.hostname, { APEX: url.hostname })
    if ('answer' in given) return given.answer
    let who = given.anyone ? nobody : await asking(asked)
    let [{ entity, app }] = apps
    let access = mode(app.access)
    if (!reads(access, who.role)) {
      return new Response('This app is private.', { status: 403 })
    }

    let [space] = app.space ? await graph.get([app.space]) : []
    let at = (space?.space as { slug?: string } | undefined)?.slug ?? ''
    let name = storeName({ slug: at }, app)
    let below = new URL(url)
    below.pathname = '/' + rest.join('/')
    let headers = new Headers(unmounted(given.req).headers)
    for (let h of ['cookie', 'authorization']) headers.delete(h)
    let req = rebuild(asked, { headers }, below)
    forwarding(req, name, {
      eid: entity.eid,
      space: app.space,
      access,
      at: `${at}/${slug}`,
    })
    for (let [k, v] of Object.entries(vouched(who))) req.headers.set(k, v)
    req.headers.set(MOUNT, mount)
    req.headers.set(ADDRESS, url.href)

    let [children] = Object.values(host.children ?? {})
    if (!children) throw new Error('no plugin here runs child stacks')
    let answer = await children.child('app', name).fetch(req, {
      signal: asked.signal,
    })
    return given.anyone ? cors(answer) : answer
  }

  // Patterns are asked ahead of every plugin's prefixes (@yaks/api/routes), so
  // an app answers at its slug wherever this plugin is listed, and a path no
  // app is at passes to the rest.
  return ['/:app', '/:app/*'].map((path) => ({
    method: '*',
    path,
    pattern: new URLPattern({ pathname: path }),
    handle,
  }))
}
