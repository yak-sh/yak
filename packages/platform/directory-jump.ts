/** Search destinations drawn from the directory as the person sees it. @module */
import type { Destination } from '@yaks/ux/jump'
import { FRIENDS_TAB, paneAddress } from './sidecar-address.ts'
import { appActions } from './app-actions.ts'
import {
  type Connections,
  integrationsOf,
  mcpKey,
  openedOn,
  serviceKey,
} from './connections-page.ts'
import type { App, Role, Space } from './directory-types.ts'
import { type Host, spaceHost } from './host.ts'
import { type Holder, memberId } from './people-rows.ts'
import {
  admits,
  managePath,
  talkPath,
  versionPath,
  viewTitles,
} from './routes.ts'
import { aboutPath } from './space-switch.ts'

type Named = Pick<Space, 'eid' | 'slug' | 'title'>
type Person = Pick<Holder, 'on' | 'person' | 'held' | 'name' | 'email'>
type Friend = { standing: string; person: string; name: string }
type Visible = {
  space: Named
  role: Role | 'guest'
  apps: Pick<App, 'eid' | 'slug' | 'title' | 'version' | 'publishing'>[]
}

let name = (item: Named) => item.title || item.slug
let location = (space: Named) => ({ slug: space.slug, title: name(space) })

let appLinks = ({ space, role, apps }: Visible, host: Host): Destination[] => {
  let at = `https://${spaceHost(host, space.slug)}`
  let can = (view: 'visits' | 'operator' | 'versions') =>
    role != 'guest' &&
    admits(view, role, { trashed: false, reading: true }) == 'page'
  return apps.flatMap((app) => {
    let actions = appActions(app.slug, {
      at,
      editor: true,
      manage: can('operator') ? `${aboutPath(space.slug, app.slug)}#app` : null,
      visits: can('visits')
        ? `${managePath('visits', space.slug)}#visits-${app.slug}`
        : null,
    })
    if (app.version && can('versions')) {
      actions.version = {
        label: `Version ${app.version}`,
        href: versionPath(space.slug, app.slug, app.version),
      }
    }
    let first = app.version || app.publishing?.length
      ? 'open'
      : actions.edit
      ? 'edit'
      : 'data'
    let subtitle = first == 'open' ? name(space) : `Draft in ${name(space)}`
    return Object.entries(actions).flatMap(([key, action]) =>
      !action?.href || key == 'open' && first != 'open' ? [] : [{
        title: key == first ? name(app) : `${action.label} · ${name(app)}`,
        subtitle,
        action: key == first ? undefined : key,
        href: action.href,
        group: 'App',
        space: location(space),
        keywords: `${action.label} ${space.slug} ${app.slug} ${at}/${app.slug}`,
      }]
    )
  })
}

/** Links to the same dialogs as the Connections page's cards. */
export let connectionLinks = (
  space: Named,
  page: Connections,
): Destination[] => {
  let path = managePath('connections', space.slug)
  let link = (key: string, title: string, ...tags: string[]) => ({
    title,
    href: openedOn(path, key),
    group: 'Connection',
    space: location(space),
    subtitle: name(space),
    keywords: [space.slug, ...tags].join(' '),
  })
  return [
    ...integrationsOf(page).map((one) =>
      link(
        one.eid,
        [one.face.title, one.title || one.account].filter(Boolean).join(' · '),
        one.integration,
        ...one.apps.map((a) => a.title),
      )
    ),
    ...page.borrowed.map((b) =>
      link(b.eid, b.face.title, b.integration, b.lender, b.app.title)
    ),
    ...page.services.map((s) => link(serviceKey(s.name), s.name)),
    ...(page.mcp?.servers ?? []).map((s) =>
      link(mcpKey(s), s.name, 'MCP server')
    ),
  ]
}

/** A guest can open the apps shared with them. Only owners see a space's
 * roster, including invitations. */
export let directoryDestinations = (
  host: Host,
  places: Visible[],
  people: Person[],
  friends: Friend[],
): Destination[] => {
  let roster = Map.groupBy(people, (p) => p.on)
  return [
    ...friends.filter((p) => p.standing == 'friend').map((p) => ({
      title: p.name,
      group: 'Friend',
      keywords: 'chat message conversation',
      href: managePath('friends') + paneAddress(FRIENDS_TAB, p.person),
    })),
    ...places.flatMap((place) => {
      let links = appLinks(place, host)
      let { space, apps } = place
      // Read-only members don't have a space selector. Their Tasks page
      // still opens from its own address.
      if (place.role == 'viewer') {
        let href = talkPath('tasks', space.slug)
        links.push({
          title: viewTitles.tasks,
          group: 'Page',
          href,
          subtitle: name(space),
          family: 'tasks',
          space: location(space),
          keywords: space.slug,
        })
      }
      if (place.role != 'owner') return links
      let members = [space, ...apps].flatMap((on) => {
        let rows = roster.get(on.eid) ?? []
        return [...Map.groupBy(rows, memberId)].map(([id, [p]]) => ({
          title: p.name || p.email || 'Someone',
          href: `${managePath('people', space.slug)}#${id}`,
          group: 'People',
          space: location(space),
          subtitle: name(on),
          keywords: [p.email, p.held, space.slug, space.title].join(' '),
        }))
      })
      return [...links, ...members]
    }),
  ]
}

type Seat = { space: Space; role: Role }
type Grant = { space: Space; app: App; access: Role }

/** Read the directory once. The same shelf that supplies app menus decides
 * which apps the caller can open, including grants outside their spaces. */
export let directoryLinks = async <S extends Seat>(
  host: Host,
  seats: S[],
  source: {
    listing: (seats: S[]) => Promise<{
      apps: App[]
      people: Person[]
    }>
    grants: () => Promise<Grant[]>
    friends: () => Promise<Friend[]>
    visible: (apps: App[], role: Role) => App[]
  },
): Promise<Destination[]> => {
  let active = seats.filter((s) => !s.space.trashed)
  let [listing, grants, friends] = await Promise.all([
    source.listing(active),
    source.grants(),
    source.friends(),
  ])
  let apps = Map.groupBy(listing.apps, (a) => a.space)
  let seated = new Set(active.map((s) => s.space.eid))
  return directoryDestinations(
    host,
    [
      ...active.map(({ space, role }) => ({
        space,
        role,
        apps: source.visible(apps.get(space.eid) ?? [], role),
      })),
      ...grants.filter(({ space }) => !space.trashed && !seated.has(space.eid))
        .map(({ space, app, access }) => ({
          space,
          role: 'guest' as const,
          apps: source.visible([app], access),
        })),
    ],
    listing.people,
    friends,
  )
}
