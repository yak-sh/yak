# @yaks/visits

Who came to a site: visitors and bots, where a visit came from, the funnel,
visit counts and telling ad networks of conversions. It reads the directory,
addresses and words of a hosting platform from
[@yaks/platform](../platform/README.md), which does not import it. The host
supplies the storage, the directory and each network's settings.

## Terms

- A **visit** is one page view, told apart by what asked for it (`./visitor`): a
  person, a verified bot, an AI assistant or a likely bot.
- An **arrival** is how a browser first came: the page it landed on, the site
  that linked it and its link's campaign tags and ad click ids (`./arrival`).
- The **funnel** is the steps a stranger takes from a page to their own app.
- A **conversion** is what an ad's click went on to do, told to its network.

```ts
import { arrivalOf, sourceOf } from '@yaks/visits/arrival'
import { classed } from '@yaks/visits/visitor'
import { equal } from '@yaks/testing'

let came = arrivalOf(
  { path: '/', from: null, search: '?utm_source=news' },
  'yaks.app',
  '2026-01-01T00:00:00Z',
)
equal(sourceOf(came), 'news')
equal(classed(new Request('https://yaks.app/')), 'bot')
```

## Visitors and arrivals

- `visitor`: `classed`, what kind of client asked for a page; `isPerson`; and
  `split`, the counted kinds as people, bots, verified bots and unknown
- `arrival`: `arrivalOf`, `sourceOf`, and the cookie and header an arrival at a
  yaks app rides in
- `visitor-location`: a visitor's coarse location, on the page they asked for
- `view-point`: one page view as the host's analytics keeps it
- `page-views`: `viewed` and `pageRan` count a page's view in the host's
  Analytics Engine dataset; `statsOf`, `statsFor`, `tallied`, `trail` and
  `visited` read the counts back; `stats` is an app's `/api/stats` door; and
  `counted` is the answer a cached entrypoint keeps

## A stranger's store

- `visits`: a stranger at a private published app: its `Sample` (`sampling`,
  `opens`, `seedOf`, and `resampled`, what a republish does with it);
  `visiting`, which store and level a stranger is served (`Visit`, `Visiting`),
  `revisited` for its worker coming back, `visitorRole` for a socket, `births`
  and `unborn` for the write that gives them a store of their own, and `barOf`,
  the bar that keeps it; the directory's `visit` edges through a host's `Ledger`
  (`visitOf`, `holding` with the cookies that spare it, `settled`, `claim`,
  `crowded`, `visits`, `lapsed`, `adopt`, `unadopt`, `used`). `visit-birth`
  creates the visitor store using the host’s copy and write operations;
  `visit-serving` handles its cookies and published release.

## The funnel

- `sample-store`: `samples` makes and clears the store a stranger reads a
  private published app from, over the store doors, declarations and bucket its
  host lends.
- `funnel`: `Funnel`, yaks.app's own funnel as its admin route answers it,
  `funnelLines`, the lines a person reads it in, and `doorSays`, the way in
  apart from a home page opened earlier
- `funnel-step`: `step` counts one step of it where it happens; `clicked` and
  `loaded` answer what a page's own script posts, given whose the post is
- `own-network`: `takerOf` says whose a step is: somebody signed in, a
  signed-out browser on a network the platform's owner was signed in on within a
  day, or, with neither, a stranger's
- `funnel-read`: `funnel` reads the counts back over a window
- `admin-funnel`: `funnelOf`, those counts with the directory's badge referrals
  and verified sources, and `funnelDoor`, which answers them as data to an owner
  of the platform's space
- `firsts`: `firstApps`, when each outside person made their first app, from the
  directory's rows and the Operator sessions `asking` names, `cameFrom`, where
  each came from, and `weekly` and `firstsLines`, that count by week with its
  sources

## Attribution and conversions

`platform-arrival` reads campaign and referral information from URLs and
cookies. `./arrivals` records the first arrival and marks sign-up once the
person has an email address or phone number and a space. The host supplies the
directory and delivers the funnel event, ad conversion and owner notification.
`./ads` tells the ad network whose click brought a visit about a page seen or a
sign-up, using the settings the host passes it. `./conversions` sends to any
list of networks, and `./meta-ads` is Meta's.

## Visit counts

The counts' row shapes and query lines are `@yaks/dashboard/visit-counts`. This
package draws them and answers for them:

- `visits-view` and `visits-browser`: a space's Visits page, drawn by the server
  and kept current in the browser
- `admin-visits`, `admin-visits-view` and `admin-visits-page`: every space's
  visits together, for the platform's admin
- `admin-funnel-view`: the admin's Funnel page
- `ad-report`: `AdReport`, what an ad network says of a site's ads, in one shape
  for every network; `x-ads` reads X's through its MCP server. `kept-ads`
  returns the last successful report from the directory and refreshes it in the
  background on demand, at most once every five minutes per source.
- `vocab` and `tools`: the `app_stats` tool, who visited an app. A stack lists
  `@yaks/visits` to offer it, and lends it the caller's reach
  (`@yaks/platform/tool-reach`)

`variant` says which home page a visitor is shown, and `uptake-words` says how
far something shared has spread.

`facebook` (`syncPosts`) reconciles a Facebook Page's news feed into a graph.
`facebook-tool` (`pageTools`) is the tool an app runs it with.

The admin’s acquisition chart counts the first recorded home-page visit per
browser, merging browsers when linked to the same account. Each subsequent bar
requires the preceding milestones. Each comparison counts milestones reached by
the end of its own window. Returns by older visitors are separate. Confirmed
plan payments count once per visitor; tier changes are not payments.

The linked events hold browser and account identifiers for up to 90 days, but no
session token, address or IP. A browser sending Do Not Track or Global Privacy
Control is not linked. Older aggregate events have no identifiers and cannot be
reconstructed as cohorts. The aggregate counts in `yak admin funnel` are
independent of these events.
