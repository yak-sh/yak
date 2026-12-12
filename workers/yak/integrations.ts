// The integration directory (T-132636, D-132633): the outside services a yaks
// app can call, at https://yaks.app/integrations, in the sitemap, and
// answerable to an agent over `integration_list`, signed in or out.
//
// Jeff, 2026-10-25: "define a Connection along with instructions on how to
// obtain a key. so i can share it with a non-technical person and they and
// their agent can work out how to get their own key. this connection could
// come with apps that depend on it, but could also be shared with others or
// published to our connection directory independently of the app."
//
// What is listed is an integration, never a connection, which holds somebody's
// credential: every built integration, and every custom one its owner listed
// (@yaks/connections `listing`). Nothing is reviewed before it is listed, as
// a gallery listing is: an entry is a few lines of text and the hosts its key
// may go to, and what its owner wrote is drawn as theirs, its links marked
// rel="nofollow ugc" (theirs.ts). Each entry adds it to a space of the
// reader's own: the connections page opened with `#<name>`, which offers
// it ready to paste a key or sign in (connections.ts `connectionsOf`).
import type { Listed } from '@yaks/connections'
import { keyed } from '@yaks/connections'
import { createElement as h, type ReactNode } from 'react'
import { Button, Card, More } from '@yaks/ui/parts'
import { raw } from './html.ts'
import { type Host, url } from '@yaks/platform/host'
import { managePath } from '@yaks/platform/routes'
import { drawn, head } from './shell.ts'
import { logo } from './pages.ts'
import { drawn as theirs } from './theirs.ts'
import { type Directory, NO_UPTAKE } from './directory.ts'
import { type Reputation, reputationOf, reputed } from './gallery-row.ts'

/** The page's own words, read by seo.ts for the sitemap and llms.txt. */
export let INTEGRATIONS = {
  path: '/integrations',
  title: 'Integrations: services your yaks apps can call',
  description:
    'Outside services a yaks app can call, with how to access each one. ' +
    'yaks.app keeps connection credentials and sends them only to the service.',
}

/** An entry with what yaks.app says of it (gallery-row.ts): how many other
 * spaces connected it and whether we feature it. Nothing in the directory is
 * reviewed, so none says a review. */
export type Rated = Listed & { reputation: Reputation }

/** Each entry, rated, its installs counted in one read. */
export let rating = async (
  dir: Pick<Directory, 'integrationUptakes'>,
  all: Listed[],
): Promise<Rated[]> => {
  let n = await dir.integrationUptakes(all)
  return all.map((i) => ({
    ...i,
    reputation: {
      reviewed: null,
      ...n.get(i.name) ?? NO_UPTAKE,
      featured: !!i.featured,
    },
  }))
}

// Who stands behind an entry: yaks.app for a built one, its owner for a
// custom one, which nobody reviews before it is listed.
let behind = (i: Listed) =>
  i.built
    ? 'Built by yaks.app'
    : 'Listed by its owner, not reviewed by yaks.app'

/** What an agent is told of an entry, the phrases a card shows. */
let rated = (i: Rated) => [behind(i), ...reputed(i.reputation)]

/** Where a person adds an integration to a space of their own: their
 * connections page, offering it. */
export let addAt = (env: Host, name: string) =>
  url(env, `${managePath('connections')}#${encodeURIComponent(name)}`)

// A site is linked only at https; a custom one is its owner's word, not ours.
let site = (i: Listed) =>
  i.site && /^https:\/\/\S+$/.test(i.site)
    ? h(
      'a',
      { href: i.site, rel: i.built ? undefined : 'nofollow ugc' },
      i.site.replace(/^https:\/\//, '').replace(/\/$/, ''),
    )
    : null

let small = (...said: ReactNode[]) =>
  h('p', { className: 'Note Note-small' }, ...said)

let documentation = (i: Listed, title: string, href?: string) =>
  href && /^https:\/\/\S+$/.test(href)
    ? small(h('a', { href, rel: i.built ? undefined : 'nofollow ugc' }, title))
    : null

// Its hosts, each as code, a comma between.
let hostsOf = (i: Listed) =>
  i.hosts.flatMap((at, n) => [n ? ', ' : null, h('code', null, at)])

// One service, as a card: its head the service and the way to add it, then
// what it is, where its key goes, and how to get one. How to get its key is
// its owner's Markdown, drawn as theirs (theirs.ts).
let card = async (i: Rated, env: Host) => {
  let title = i.title || i.name
  let how = await theirs(i.instructions)
  let where = site(i)
  return h(
    Card,
    { as: 'li', id: encodeURIComponent(i.name) },
    h(
      Card.Head,
      null,
      logo(i, env),
      h(Card.Title, null, title),
      h(
        Card.Actions,
        null,
        h(Button, { mod: 'go', href: addAt(env, i.name) }, 'Add to a space'),
      ),
    ),
    i.tagline ? h(Card.Sub, null, i.tagline) : null,
    reputationOf(i.reputation, [behind(i)]),
    i.description ? small(i.description) : null,
    i.details || i.docs || i.api?.docs
      ? h(
        More,
        null,
        h(More.Summary, null, 'Access and documentation'),
        h(
          More.Body,
          null,
          i.details ? small(i.details) : null,
          documentation(i, 'Service documentation', i.docs),
          documentation(i, 'API reference', i.api?.docs),
        ),
      )
      : null,
    small(
      where,
      where && i.hosts.length ? ' · ' : null,
      i.hosts.length
        ? ['Its key is only ever sent to ', hostsOf(i), '.']
        : null,
    ),
    i.service
      ? small(
        'Connect selected service operations. Purchases require a separate checkout or explicit purchase authority.',
      )
      : keyed(i)
      ? how
        ? h(
          More,
          null,
          h(More.Summary, null, 'How to get the key'),
          h(More.Body, null, raw(how)),
        )
        : small('Connected with a key you paste.')
      : small(`Connected by signing in to ${title}: there is no key to copy.`),
  )
}

/** The integration directory's page: every entry, then how to add your own. */
export let page = async (all: Rated[], env: Host = {}) =>
  drawn(
    head(
      env,
      INTEGRATIONS.title,
      INTEGRATIONS.description,
      url(env, INTEGRATIONS.path),
    ),
    h(
      'main',
      { className: 'Page' },
      h(
        'section',
        { className: 'Services', 'aria-labelledby': 'integrations' },
        h(
          'div',
          { className: 'Services_Intro' },
          h('h1', { id: 'integrations', className: 'Title' }, 'Integrations'),
          h(
            'p',
            { className: 'Note' },
            "Outside services a yaks app can call. Add a service to a space so apps in the space can use the service. yaks.app keeps the key, sends it only to the service's own address, and never hands it to an app.",
          ),
        ),
        all.length
          ? h(
            'ul',
            { className: 'Services_List' },
            await Promise.all(all.map((i) => card(i, env))),
          )
          : h('p', { className: 'Note' }, 'Nothing is listed yet.'),
      ),
      h(
        Card,
        { className: 'Join', 'aria-labelledby': 'yours' },
        h(
          'h2',
          { id: 'yours', className: 'Title' },
          'Share a service of your own',
        ),
        h(
          'p',
          { className: 'Note' },
          "On your space's Connections page, add a service key and write instructions for getting a key. List the service in the integrations catalog so others can connect the service to their own spaces with their own keys.",
        ),
        h(
          'p',
          { className: 'Join_Doors' },
          h(
            Button,
            { mod: 'go', href: url(env, managePath('connections')) },
            'Your connections',
          ),
        ),
      ),
    ),
  )

/** What `integration_list` answers: each entry found, with how to get its key
 * and how to add it. */
export let said = (all: Rated[], words: string, env: Host = {}) =>
  all.length
    ? all.map((i) =>
      [
        `${i.title || i.name} (integration: '${i.name}')${
          i.tagline ? `: ${i.tagline}` : ''
        }`,
        `  ${rated(i).join('; ')}`,
        i.description ? `  service: ${i.description}` : '',
        i.details ? `  integration: ${i.details}` : '',
        i.site ? `  site: ${i.site}` : '',
        i.docs ? `  docs: ${i.docs}` : '',
        i.api?.docs ? `  API reference: ${i.api.docs}` : '',
        i.categories?.length ? `  categories: ${i.categories.join(', ')}` : '',
        i.connects ? `  connects: ${i.connects}` : '',
        i.broker ? `  through: ${i.broker.name}` : '',
        i.unchecked
          ? '  unchecked: this catalog entry has not been verified'
          : '',
        i.service
          ? `  app: ${i.service.app}; selected operations only, no store membership`
          : `  its key is only ever sent to ${i.hosts.join(', ') || 'no host'}`,
        i.service
          ? '  connect selected operations; purchases require checkout or explicit purchase authority'
          : keyed(i)
          ? i.instructions
            ? `  how to get the key:\n${
              i.instructions.split('\n').map((l) => `    ${l}`).join('\n')
            }`
            : '  connected with a key the person pastes'
          : `  connected by signing in to ${i.title || i.name}`,
        `  add it: store_connection_need(app, integration: '${i.name}') in ` +
        `a space of theirs, or ${addAt(env, i.name)}`,
      ].filter(Boolean).join('\n')
    ).join('\n\n') +
      `\n\nThe whole directory is at ${url(env, INTEGRATIONS.path)}.`
    : words
    ? `No integration in the directory matches "${words}". A service nobody ` +
      'listed is still usable: store_connection_need with its name and the ' +
      'hosts its key may be sent to makes one.'
    : 'Nothing is listed in the integration directory yet.'
