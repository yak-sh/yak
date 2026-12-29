// The apps whose files this repository keeps, and where each is released:
// the deploy catch-up (service.ts) pushes each from main's committed files,
// and a manual `yak admin push` of one of these directories goes to the same
// space unless --space names another, so a push that leaves the space out
// never makes a stray app in the account's own space.
import type { Target } from './push.ts'

/** The source and destination of an app release. */
export type Release = {
  dir: string
  app: string
  space: string
  as?: string
  links?: string[]
  keep?: string[]
  /** who may use the app when the release makes it; an app keeps its own */
  access?: Target['access']
}

let repoApps = (space: string, apps: string[], as?: string): Release[] =>
  apps.map((app) => ({ dir: `apps/${app}`, app, space, as }))

/** The apps whose files are maintained in this repo. */
export let RELEASED: Release[] = [
  { dir: 'apps/home', app: 'home', space: 'yak' },
  ...repoApps('yak', ['home-preview']),
  { dir: 'apps/back-office', app: 'back-office', space: 'yak' },
  {
    dir: 'apps/yak-sh',
    app: 'yak-sh',
    space: 'jeff',
    as: 'jeff@yak.sh',
    links: [
      'packages/ui/gouache.css',
      'packages/ui/derived.css',
      'packages/ui/paper/base.css',
      ...['Icon', 'Button', 'Copy', 'Tabs'].map((p) => `packages/ui/${p}.css`),
    ],
  },
  ...repoApps('jeff', [
    'bot',
    'yak-sh-v2',
    'housebook',
    'hypermerge',
    'ladders',
    'middleware-engines',
    'orbits',
    'settlement',
    'sound',
    'voiced-video',
  ], 'jeff@yak.sh'),
  {
    dir: 'apps/stream-desk',
    app: 'stream-desk',
    space: 'jeff',
    as: 'jeff@yak.sh',
    access: 'private',
  },
  ...repoApps('yourname', [
    'church-website',
    'guestbook',
    'handouts',
    'holdfast',
    'housebook',
    'packing',
    'practice',
    'signbook',
    'vale',
    'village-tasks',
  ]),
  // `blog` is a reserved address (@yaks/platform/names `RESERVED`).
  {
    dir: 'apps/blog',
    app: 'posts',
    space: 'yourname',
    access: 'private',
  },
  {
    dir: 'apps/recipes',
    app: 'recipes',
    space: 'yourname',
    keep: ['seed.json'],
  },
  {
    dir: 'apps/messages',
    app: 'messages',
    space: 'locustgrove',
    as: 'jeff@yak.sh',
    links: ['packages/phone/recipients.js'],
  },
  {
    dir: 'apps/allfornothing',
    app: 'site',
    space: 'allfornothing',
    as: 'jeff@yak.sh',
  },
  ...repoApps('crayonbloom', ['crayonbloom'], 'jeff@yak.sh'),
  ...repoApps('printbound', ['printbound']),
]

/// registered('apps/printbound')?.space -> 'printbound'
/// registered('apps/printbound', 'printbound')?.space -> 'printbound'
/// registered('apps/printbound', 'other') -> undefined
/// registered('apps/nowhere') -> undefined
/// registered('apps/allfornothing')?.app -> 'site'
/** The release of the app kept at `dir` (from the repository's root), when
 * `app` is unnamed or is that release's app. */
export let registered = (dir: string, app?: string): Release | undefined =>
  RELEASED.find((r) => r.dir == dir && (app == null || r.app == app))
