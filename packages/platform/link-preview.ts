// A route describes its preview as data. The same tags serve the site's
// files, drawn pages, sign-in cards and hosted apps.
import type { El } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import { esc } from '@yaks/html/escape'
import { type Host, url } from '@yaks/platform/host'
import {
  ATTACHMENT,
  managed,
  onZone,
  route,
  spaced,
} from '@yaks/platform/routes'
import { BLOCKER, BLOCKERS } from './routes.ts'
import { PITCH } from '@yaks/platform/names'

export type Preview = {
  title: string
  description?: string
  image?: string
  at?: string
}

export let DEFAULT: Preview = {
  title: 'yaks.app',
  description: PITCH,
}

export let fields = (
  env: Host,
  of: Preview,
): {
  'og:title': string
  'og:description': string
  'og:image': string
  'twitter:card': string
  'twitter:title': string
  'twitter:description': string
  'twitter:image': string
  'og:url'?: string | undefined
  description: string
  'og:type': string
  'og:site_name': string
} => {
  let title = of.title
  let description = of.description || DEFAULT.description!
  let image = of.image || url(env, '/og.png')
  return {
    description,
    'og:type': 'website',
    'og:site_name': 'yaks.app',
    ...(of.at ? { 'og:url': of.at } : {}),
    'og:title': title,
    'og:description': description,
    'og:image': image,
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': description,
    'twitter:image': image,
  }
}

export let meta = (name: string, content: string): El =>
  h('meta', { [name.startsWith('og:') ? 'property' : 'name']: name, content })

export let tag = (name: string, content: string) =>
  `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${
    esc(name)
  }" content="${esc(content)}">`

export let tags = (env: Host, of: Preview): string =>
  Object.entries(fields(env, of)).map(([k, v]) => tag(k, v))
    .join('\n')

let suffixed = (title: string) =>
  title.endsWith('yaks.app') ? title : `${title} · yaks.app`

/** What a link says before anyone signs in: its preview from the address
 * alone, and where the address is in a space, the space's slug and the app's
 * (`null` for the space's front page) and the title and description that name
 * them (`{space}`, `{app}`), for `naming` to fill with what any stranger may
 * already read. */
export type Destination = Preview & {
  publication?: string
  space?: string
  app?: string | null
  named?: [title: string, description: string]
}

let kind = (
  title: string,
  description: string,
  named?: [string, string],
): Destination => ({
  title: suffixed(title),
  description,
  ...named ? { named } : {},
})

// No names, ids, query strings or directory reads: knowing an address does
// not grant access to anything kept there. A page of a space says, in
// `named`, how it reads once the space's public name is known.
let VIEWS: Record<string, Destination> = {
  operator: kind(
    'A conversation with an Operator',
    'Talk with an Operator on yaks.app.',
    [
      'A conversation in {space}',
      'Talk with the Operator of {space} on yaks.app.',
    ],
  ),
  dashboard: kind("A space's Dashboard", "A space's Dashboard on yaks.app.", [
    '{space}',
    'The Dashboard of {space} on yaks.app.',
  ]),
  todo: kind('A to-do', 'A to-do on a space on yaks.app.', [
    'A to-do for {space}',
    'A to-do on the Dashboard of {space} on yaks.app.',
  ]),
  todos: kind('To-dos', 'To-dos for a space on yaks.app.', [
    'To-dos for {space}',
    'What is left to do for {space} on yaks.app.',
  ]),
  file: kind(
    'A file from a conversation',
    'A file from a conversation with an Operator on yaks.app.',
    [
      'A file from a conversation in {space}',
      'A file from a conversation with the Operator of {space} on yaks.app.',
    ],
  ),
  tasks: kind('Tasks', "An Operator's tasks on yaks.app.", [
    'Tasks in {space}',
    'What the Operator of {space} is working on, on yaks.app.',
  ]),
  matches: kind('Matches', 'Pick between drafts on yaks.app.', [
    'Matches in {space}',
    'Pick between drafts for {space} on yaks.app.',
  ]),
  apps: kind('Apps', 'Apps in a space on yaks.app.', [
    'Apps in {space}',
    'Apps in {space} on yaks.app.',
  ]),
  new: kind('Make an app', 'Make an app with an Operator on yaks.app.', [
    'Make an app in {space}',
    'Make an app with the Operator of {space} on yaks.app.',
  ]),
  updates: kind('Updates', 'Updates from an Operator on yaks.app.', [
    'Updates from {space}',
    'Updates from the Operator of {space} on yaks.app.',
  ]),
  people: kind('People', 'Manage who can use a space on yaks.app.', [
    'People in {space}',
    'Manage who can use {space} on yaks.app.',
  ]),
  connections: kind('Connections', 'Connect services to a space on yaks.app.', [
    'Connections for {space}',
    'Connect services to {space} on yaks.app.',
  ]),
  visits: kind('Visits', 'See visits to apps on yaks.app.', [
    'Visits to {space}',
    'See visits to the apps of {space} on yaks.app.',
  ]),
  selling: kind('Selling', 'Manage sales on yaks.app.', [
    'Selling in {space}',
    'Manage sales for {space} on yaks.app.',
  ]),
  billing: kind('Billing', 'Manage a plan and spending on yaks.app.', [
    'Billing for {space}',
    'Manage the plan and spending of {space} on yaks.app.',
  ]),
  domains: kind('Domains', 'Manage the domains of a space on yaks.app.', [
    'Domains for {space}',
    'Manage the domains of {space} on yaks.app.',
  ]),
  settings: kind('Space settings', 'Manage a space on yaks.app.', [
    'Settings for {space}',
    'Manage {space} on yaks.app.',
  ]),
  trash: kind('Trash', 'Manage deleted apps on yaks.app.', [
    'Trash in {space}',
    'Manage the deleted apps of {space} on yaks.app.',
  ]),
  versions: kind('A version of an app', 'What changed in an app on yaks.app.', [
    'A version of an app in {space}',
    'What changed in an app in {space} on yaks.app.',
  ]),
  profile: kind('Your profile', 'Manage your account on yaks.app.'),
  friends: kind('Friends', 'Your friends on yaks.app.'),
  invite: kind('An invitation', 'An invitation to join yaks.app.'),
  agents: kind('Connect an assistant', 'Connect your assistant to yaks.app.'),
  shared: kind('Shared with you', 'Apps shared with you on yaks.app.'),
  space: kind('Make a space', 'Make a space on yaks.app.'),
}

export let APP: Preview = {
  title: 'An app on yaks.app',
  description: 'Open an app on yaks.app.',
}

// An app of `space` (`app` null for its front page).
let appIn = (space: string, app: string | null): Destination => ({
  ...APP,
  space,
  app,
  named: ['{app} in {space}', 'An app in {space} on yaks.app.'],
})

let ROUTES: [RegExp, Destination, string?][] = [
  [/^\/connect(?:\/|$)|^\/oauth\//, VIEWS.agents],
  [/^\/invite(?:\/|$)/, VIEWS.invite],
  [
    /^\/install(?:\/|$)/,
    kind('Make your own copy', 'Install an app in your own space on yaks.app.'),
    'name',
  ],
  [
    /^\/admin(?:\/|$)/,
    kind('Platform administration', 'Manage the yaks.app platform.'),
  ],
  [
    /^\/tv(?:\/|$)/,
    kind('A screen on yaks.app', 'Open or pair a screen on yaks.app.'),
  ],
  [/^\/space\//, VIEWS.settings],
]

// What a page of a space shows at `at`: a file of a conversation, a to-do or
// the to-dos opened over it, or the page itself.
let shows = (view: string, at: URL) =>
  at.searchParams.has(ATTACHMENT)
    ? 'file'
    : at.searchParams.get(BLOCKER)
    ? 'todo'
    : at.searchParams.has(BLOCKERS)
    ? 'todos'
    : view

/** What a sign-in link points to, without learning anything about its owner.
 *
 * ```ts
 * import { destination } from '@yaks/platform/link-preview'
 * import { assertEquals } from '@std/assert'
 * let to = destination('https://yaks.app/grove?blocker=c1')
 * assertEquals([to?.title, to?.space], ['A to-do · yaks.app', 'grove'])
 * ```
 */
export let destination = (
  back: string | null | undefined,
  env: Host = {},
): Destination | undefined => {
  if (!back || !onZone(back, env)) return undefined
  let at = new URL(back, url(env, '/'))
  let r = route(at.hostname, at.pathname, env)
  if (r.space) return appIn(r.space, r.app)
  let page = (path: string) => managed(path) ?? spaced(path)
  let view = page(r.path)
  if (view && 'moved' in view) view = page(view.moved)
  if (view && !('moved' in view)) {
    if ('window' in view) {
      return appIn(view.window.space, view.window.path.split('/')[0] || null)
    }
    let space = 'space' in view
      ? view.space
      : 'legacy' in view
      ? at.searchParams.get('space') ?? undefined
      : undefined
    let name = 'account' in view
      ? view.account
      : 'updates' in view
      ? 'updates'
      : 'legacy' in view
      ? view.legacy
      : 'view' in view
      ? shows(view.view, at)
      : 'operator'
    let of = VIEWS[name]
    return of && (space ? { ...of, space } : of)
  }
  let found = ROUTES.find(([path]) => path.test(r.path))
  return found && {
    ...found[1],
    publication: found[2]
      ? at.searchParams.get(found[2]) ?? undefined
      : undefined,
  }
}

/** The preview of `to`, naming its space by `space` (the title a stranger
 * reads on the space's front page) and its app by `app` (a title strangers
 * may read), where they are known; the address's own preview otherwise.
 *
 * ```ts
 * import { destination, naming } from '@yaks/platform/link-preview'
 * import { assertEquals } from '@std/assert'
 * let to = destination('/grove?blocker=c1')!
 * assertEquals(naming(to, 'Grove Church').title, 'A to-do for Grove Church · yaks.app')
 * assertEquals(naming(to).title, 'A to-do · yaks.app')
 * ```
 */
export let naming = (
  to: Destination,
  space?: string,
  app?: string,
): Preview => {
  let { publication: _, space: __, app: ___, named, ...plain } = to
  if (!space || !named) return plain
  let fill = (s: string) =>
    s.replaceAll('{space}', () => space).replaceAll(
      '{app}',
      () => app ?? 'An app',
    )
  return {
    ...plain,
    title: suffixed(fill(named[0])),
    description: fill(named[1]),
  }
}
