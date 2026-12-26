// The files an Operator page loads beside its document's
// (@yaks/site/page-assets), said as data for whoever builds or serves them.
import { SHARED } from '@yaks/site/page-imports'
import type { Asset } from '@yaks/web/assets'

let here = (path: string) => new URL(path, import.meta.url)
let of = (specifier: string) => new URL(import.meta.resolve(specifier))

let external = Object.keys(SHARED)
let paged = { external }
// Made together, so what they share is one chunk the page runs once
// (@yaks/web/assets `split`). A script more in the group cuts what they share
// into more pieces, and a phone on a slow network waits on each one.
let operator = { external, split: 'operator' }

export let chatAssets: Asset[] = [
  {
    name: '_talk.js',
    bundle: of('@yaks/operator/operator-rows'),
    ...operator,
    named: true,
  },
  {
    name: '_operator-opening.js',
    bundle: of('@yaks/operator/operator-opening-browser'),
    ...paged,
    named: true,
  },
  {
    name: 'voice.js',
    bundle: here('./operator-voice-browser.ts'),
    ...paged,
    named: true,
  },
  {
    name: '_operator-mic.js',
    bundle: here('./operator-mic.ts'),
    named: true,
  },
  {
    name: '_operator-voice.css',
    file: here('./operator-voice.css'),
    named: true,
  },
  {
    name: '_operator-panel.js',
    bundle: of('@yaks/operator/operator-panel-browser'),
    ...operator,
    named: true,
  },
  {
    name: '_alerts.js',
    bundle: of('@yaks/operator/alerts-browser'),
    named: true,
  },
  {
    name: '_inbox-actions.js',
    bundle: of('@yaks/operator/updates-browser'),
    ...operator,
    named: true,
  },
  // A space's Updates cards kept current
  // (@yaks/operator/updates-list-browser).
  {
    name: '_updates.js',
    bundle: of('@yaks/operator/updates-list-browser'),
    ...operator,
    named: true,
  },
  // An Operator page's views shown in place (@yaks/operator/talk-views).
  {
    name: '_talk-views.js',
    bundle: of('@yaks/operator/talk-views-browser'),
    ...operator,
    named: true,
  },
  // A space's Matches kept current (@yaks/operator/operator-matches-browser).
  {
    name: '_matches.js',
    bundle: of('@yaks/operator/operator-matches-browser'),
    ...operator,
    named: true,
  },
  // A space's Operator settings kept current
  // (@yaks/operator/operator-settings-browser).
  {
    name: '_operator-settings.js',
    bundle: of('@yaks/operator/operator-settings-browser'),
    ...operator,
    named: true,
  },
  // A space's Dashboard kept current (@yaks/dashboard/dashboard-browser).
  {
    name: '_dashboard.js',
    bundle: of('@yaks/dashboard/dashboard-browser'),
    ...operator,
    named: true,
  },
  // What an owner must still set up in the space a page is of
  // (@yaks/connections/blockers-browser).
  {
    name: '_blockers.js',
    bundle: of('@yaks/connections/blockers-browser'),
    ...operator,
    named: true,
  },
  // Friends over every signed-in page (@yaks/platform/friends-dock-browser).
  {
    name: '_dock.js',
    bundle: of('@yaks/friends/friends-dock-browser'),
    ...operator,
    named: true,
  },
  // The friends dock framed in an app's side-car, its half of their talk
  // (@yaks/platform/friends-pane-browser).
  {
    name: '_friends-pane.js',
    bundle: of('@yaks/friends/friends-pane-browser'),
    ...operator,
    named: true,
  },
  // Drawn (`drawn`), and named by its bytes here once it is written.
  { name: '_words.js', named: true },
  { name: 'follow.js', file: here('./follow.js'), named: true },
  { name: 'frames.js', file: here('./frames.js'), named: true },
]
