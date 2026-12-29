// A publisher's public page on yaks.app (D-160631, T-160644), at
// https://yaks.app/spaces/<slug>: everything the space has shared, each with
// what yaks.app says of it, the installs across all of it, and the space's own
// web address.
//
// It shows what is already public: the apps the gallery listed (@yaks/gallery/gallery-listings),
// the skills yaks.app reviewed and listed (skill-page.ts), and the
// integrations the space listed in the integration directory
// (integrations-page.ts). A space that shares none of these has no page, so the
// address of a space that keeps to itself answers as nothing published.
//
// Its web address is a domain the space attached and verified for itself
// (domains.ts), or else its own subdomain. The installs are counted when the
// page is read, never stored, the way each listing counts its own
// (@yaks/gallery/gallery-reputation `reputation`).
import { type Listed, listingIn } from '@yaks/connections/integrations'
import {
  type Directory,
  NO_UPTAKE,
  type SkillOffer,
} from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import { card } from './gallery-page.ts'
import { listed, openable, type Shown } from './gallery-listings.ts'
import {
  integrationLogo,
  PUBLISHER,
  publisherAt,
  skillPageAt,
} from '@yaks/platform/routes'
import { type Reputation, reputation } from './gallery-reputation.ts'
import { reputationOf } from './reputation-view.ts'
import { INTEGRATIONS } from '@yaks/site/listed-pages'
import { type Rated, rating } from './integrations-page.ts'
import {
  type CatalogEnv,
  integrationDirectory,
} from '@yaks/connections/connection-catalog'
import { listingResults, publishedPages } from '@yaks/dashboard/jump-listings'
import { paged } from './skill-page.ts'
import { createElement as h, type ReactNode } from 'react'
import { Card, Logo, Rows } from '@yaks/ui/parts'
import { type Host, spaceHost, url as siteUrl } from '@yaks/platform/host'
import { spaceReferralLink } from '@yaks/member/app-referral'
import { lost } from '@yaks/site/status-pages'
import { type Drawn, head } from '@yaks/site/shell'

/** A skill as its publisher's page lists it. */
export type SharedSkill = { skill: SkillOffer; reputation: Reputation }

/** Everything one space has shared in public, each with its reputation. */
export type Published = {
  space: Space
  apps: Shown[]
  skills: SharedSkill[]
  integrations: Rated[]
  /** the domains it attached and verified for itself, oldest first */
  domains: string[]
}

/** Whether a space has anything shared in public, and so a page. */
export let shares = (p: Published): boolean =>
  p.apps.length + p.skills.length + p.integrations.length > 0

let everything = (p: Published) => [...p.apps, ...p.skills, ...p.integrations]

/** How many other spaces installed anything the space shared. */
export let installed = (p: Published): number =>
  everything(p).reduce((n, s) => n + (s.reputation?.installs ?? 0), 0)

/** How everything the space shared is rated (T-160643), as a line: the mean
 * of every counted rating, each thing's weighted by how many spaces rated it,
 * or null when nothing is rated. */
export let ratedAcross = (p: Published): string | null => {
  let all = everything(p).flatMap((s) => s.reputation?.rated ?? [])
  let count = all.reduce((n, r) => n + r.count, 0)
  if (!count) return null
  let stars = all.reduce((n, r) => n + r.stars * r.count, 0) / count
  return `Rated ${Number(stars.toFixed(1))} of 5 in ${times(count, 'rating')}`
}

/** The space's own web address: a domain it attached, or its subdomain. */
export let addressOf = (p: Published, env: Host = {}): string =>
  p.domains[0] ?? spaceHost(env, p.space.slug)

/** What `space` has shared in public, read from the directory. */
export let publishedBy = async (
  dir: Directory,
  space: Space,
  env: Host = {},
): Promise<Published> => {
  let [apps, skills, integrations, hosts] = await Promise.all([
    listed(dir, env).then((all) => all.filter((a) => a.space.eid == space.eid)),
    paged(dir).then((all) => all.filter((s) => s.space.eid == space.eid)),
    listingIn(dir).then((all) =>
      rating(dir, all.filter((i) => i.owner == space.eid))
    ),
    dir.hosts(space),
  ])
  let counted = await dir.uptakes(
    skills.map((s) => ({ of: s.skill.eid, maker: space.eid })),
  )
  return {
    space,
    apps,
    skills: skills.map(({ skill }) => ({
      skill,
      reputation: reputation(
        skill,
        counted.get(skill.eid) ?? NO_UPTAKE,
        space,
      ),
    })),
    integrations,
    domains: hosts
      .filter((d) => d.serves == space.eid && d.verified && d.stage == 'active')
      .map((d) => d.name),
  }
}

// Site search and the sitemap use the same published pages. Each reads the
// directory beside the public integrations, some with a publisher of their own.
let publications = async (
  dir: Directory,
  env: Host,
  services: Promise<Listed[]>,
) => {
  let [apps, skills, integrations] = await Promise.all([
    listed(dir, env),
    paged(dir),
    services,
  ])
  let owners = new Set(integrations.flatMap((i) => i.owner ?? []))
  let spaces = new Map([
    ...apps.map((a) => [a.space.eid, a.space] as const),
    ...skills.map((s) => [s.space.eid, s.space] as const),
  ])
  let missing = [...owners].filter((eid) => !spaces.has(eid))
  for (let space of await Promise.all(missing.map((eid) => dir.at(eid)))) {
    if (space && !space.trashed) spaces.set(space.eid, space)
  }
  let pages = publishedPages(
    env,
    { apps, skills, spaces: [...spaces.values()] },
    openable,
    skillPageAt,
  )
  return { pages, integrations }
}

let homeBlogAddresses = async (dir: Directory, env: Host) => {
  let space = await dir.platform()
  let home = space && await dir.app(space, 'home')
  return (home?.publishing ?? []).filter((path) =>
    /^blog(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(path)
  ).sort().map((path) => siteUrl(env, `/${path}`))
}

/** Every public app, skill and publisher page for the sitemap. */
export let addresses = async (
  dir: Directory,
  env: Host = {},
): Promise<string[]> => [
  ...(await publications(dir, env, listingIn(dir))).pages.map((p) => p.href),
  ...await homeBlogAddresses(dir, env),
]

/** The public directory's matches, including only integrations offered on its page. */
export let listedPages = async (
  dir: Directory,
  env: Host & CatalogEnv,
  q: string,
): Promise<ReturnType<typeof listingResults>> => {
  let { pages, integrations } = await publications(
    dir,
    env,
    integrationDirectory(env, dir, { compact: true }),
  )
  return listingResults(q, pages, integrations, INTEGRATIONS.path)
}

let note = (...said: ReactNode[]) => h('p', { className: 'Note' }, ...said)
let small = (...said: ReactNode[]) =>
  h('p', { className: 'Note Note-small' }, ...said)
let times = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n == 1 ? one : many}`

// The title opens the listing. Its description and reputation stay visible.
let item = (
  title: string,
  href: string,
  about: string,
  said: ReactNode,
  mark: ReactNode = null,
) =>
  h(
    Rows.Item,
    { as: 'li', key: href },
    mark ? h(Rows.Mark, { as: 'span' }, mark) : null,
    h(
      Rows.Main,
      null,
      h(Rows.Name, { as: 'h3' }, h(Rows.Open, { href }, title)),
    ),
    h(Rows.Detail, { mod: 'plain' }, about || null, said),
  )

let section = (id: string, title: string, list: ReactNode) =>
  h(
    'section',
    { className: 'Publisher_Part', 'aria-labelledby': id },
    h('h2', { id }, title),
    list,
  )

/** The publisher's page. */
let page = (drawn: Drawn, p: Published, env: Host = {}): Response => {
  let { space } = p
  let at = addressOf(p, env)
  let made = [
    p.apps.length ? times(p.apps.length, 'app') : '',
    p.skills.length ? times(p.skills.length, 'skill') : '',
    p.integrations.length ? times(p.integrations.length, 'integration') : '',
  ].filter(Boolean)
  let about = `${space.title} shares ${made.join(', ')} on yaks.app.`
  return drawn(
    head(
      env,
      `${space.title} on yaks.app`,
      about,
      publisherAt(space.slug, env),
    ),
    h(
      'main',
      { className: 'Page' },
      h(
        Card,
        {
          as: 'article',
          className: 'Listing',
          'aria-labelledby': 'publisher',
          titleAs: 'h1',
          titleId: 'publisher',
          title: space.title,
          subtitle: about,
        },
        small(h('a', { href: `https://${at}/` }, at)),
        h(
          'ul',
          {
            className: 'Reputation',
            'aria-label': 'What yaks.app says of it',
          },
          space.featured
            ? h(
              'li',
              { className: 'Reputation_Item Reputation_Item-featured' },
              'Featured by yaks.app',
            )
            : null,
          h(
            'li',
            { className: 'Reputation_Item' },
            `Installed ${times(installed(p), 'time')} by other spaces`,
          ),
          ratedAcross(p)
            ? h('li', { className: 'Reputation_Item' }, ratedAcross(p))
            : null,
        ),
        p.apps.length
          ? section(
            'apps',
            'Apps',
            h('ul', { className: 'Make_List' }, p.apps.map(card)),
          )
          : null,
        p.skills.length
          ? section(
            'skills',
            'Skills',
            h(
              Rows,
              { as: 'ul' },
              p.skills.map(({ skill, reputation }) =>
                item(
                  skill.title,
                  skillPageAt(skill.published.name, env),
                  skill.published.about || skill.description,
                  reputationOf(reputation),
                )
              ),
            ),
          )
          : null,
        p.integrations.length
          ? section(
            'integrations',
            'Integrations',
            h(
              Rows,
              { as: 'ul' },
              p.integrations.map((i) =>
                item(
                  i.title || i.name,
                  siteUrl(env, `/integrations#${encodeURIComponent(i.name)}`),
                  i.tagline ?? '',
                  reputationOf(i.reputation, [
                    'Listed by its owner, not reviewed by yaks.app',
                  ]),
                  h(Logo.Mark, { src: integrationLogo(i, env) }),
                )
              ),
            ),
          )
          : null,
      ),
      note(
        'Shared on yaks.app, where you build, host and share web apps. ',
        h(
          'a',
          { href: spaceReferralLink('/', space.eid, siteUrl(env)) },
          'See how it works',
        ),
      ),
    ),
  )
}

/** The page of the space under the slug in `path`, or a 404 where it shares
 * nothing in public. */
export let publisherPage = (drawn: Drawn) =>
async (
  req: Request,
  env: Host,
  path: string,
  dir: Directory,
): Promise<Response> => {
  if (!['GET', 'HEAD'].includes(req.method)) {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }
  // A slug is its own address and needs no decoding.
  let slug = path.slice(PUBLISHER.length)
  let space = slug && !slug.includes('/') ? await dir.space(slug) : null
  if (!space || space.trashed) return lost(env)
  let found = await publishedBy(dir, space, env)
  return shares(found) ? page(drawn, found, env) : lost(env)
}
