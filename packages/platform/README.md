# @yaks/platform

What a hosting platform keeps about the apps it serves: spaces, apps, deploys,
hostnames, plans and meters. The package declares those as graph components, and
holds the code yaks.app serves them with: rules the platform and its clients
share, plugins for an app's store, and the site's pages. `yak release serve`
serves one app's release on this machine.

## Terms

[Entity, component, bundle, plugin and tool](../graph/README.md#data-model),
[vocabulary](../vocab/README.md#vocabulary),
[facet and role](../host/README.md), [command](../tools/README.md) and
[Store](../store/README.md) (an app's graph) keep the meanings those packages
give them. A **word** is a name a vocabulary declares in its `$defs`, such as
`app`.

- A **space** is one customer's area of the platform, at its own slug.
- An **app** is one application in a space: its slug, the version served and who
  may open it.
- A **draft** is a set of edits to an app's files that no release has taken.
- A **release** is an app's files, vocabulary and Worker put live together. It
  is kept as a `deploy` with a version number, and the **live version** is the
  one `app.version` names.
- The **directory** is the store that keeps spaces, apps and what else the
  platform knows about all of them (`PLATFORM_STORE`, `yak/platform`).
- The **kernel** is yaks.app's Worker, `workers/yak`, which serves every space
  and app. It is not [@yaks/kernel](../kernel/README.md), which holds shared
  components.
- A space's **Operator** is the agent that answers that space's people.
  `operator{name}` on the space is a copy of that name, for what reads the space
  without the Operator's store.
- A **plan** is what a space pays for, and its **meter** is what the space used
  in one month.

## Declaring spaces, apps and deploys

The root import exports `platformDoc`, `reloadLevel` and `status`.
`@yaks/platform/vocab` exports `platformDoc` and `docs: [platformDoc]` for
plugin loaders. Load the declarations into a graph and use its storage adapter
to keep the rows:

```ts
import { platformDoc } from '@yaks/platform'
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let vocab = loadVocab([platformDoc])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'team' }, space: { slug: 'team' } },
  {
    entity: { eid: 'notes' },
    app: { space: 'team', slug: 'notes', version: 1, access: 'private' },
  },
  {
    entity: { eid: 'first' },
    deploy: { app: 'notes', version: 1, files: '{}', worker: '' },
  },
])

let [notes] = await g.read('.app.space=team')
equal(notes.app, {
  space: 'team',
  slug: 'notes',
  version: 1,
  access: 'private',
})
```

Each component in the root vocabulary records one thing:

| component                 | records                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `space`, `app`            | what a customer owns, and each application in it                                       |
| `deploy`, `switched`      | one release of an app, and one move of its live version                                |
| `published`               | the name and version something was shared under                                        |
| `installed`, `install`    | the source and version of a copy, and that a space took one                            |
| `upstream`                | where something written outside the platform came from, and its licence                |
| `hostname`, `mail_domain` | a domain pointed at a space or an app, and where its mail is and which provider has it |
| `plan`, `meter`           | a mirror of one Stripe subscription, and a month's usage                               |
| `signin`, `report`        | a sign-in in progress, and where somebody stood when they reported a problem           |

Application slugs are unique within a space, and deploy versions are unique
within an app. `plan` and `signin` properties are stamped, so trusted
application code supplies them and ordinary client writes do not. `deploy.files`
and `deploy.worker` are strings the application supplies: the vocabulary uploads
no files, configures no DNS, sends no sign-in email, charges nobody and enforces
no access rule. Code that does those is a separate export here or another
package: @yaks/domains for DNS, @yaks/mail for email, @yaks/stripe for payments.

## Cited documents

A store indexes an upload as one
`document_page{document, blob, page, location, text}` per cited page and records
completion in `document_text{blob, pages}`. Extraction resumes after the pages
it already saved. An upload it can't read keeps its bytes and carries
`failed{reason}`.

The host lends a `converter` (`@yaks/platform/lent`), and a store whose host
lends none extracts nothing.

| converter                                                      | what it reads                                                                                 |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `converted(lending, file)` (`@yaks/platform/document-convert`) | what the host's rasterizer, vision model and file converter read, scans and pictures included |
| `local` (`@yaks/platform/document-local`)                      | text, CSV, web pages and the text a PDF already holds; `yak serve` lends this one             |

`@yaks/platform/document-search` combines the store's text and semantic results
and cites each page from the current attachment. `@yaks/platform/document-door`
answers `/documents/search`, `/documents/ask` and `/pdf` with the store, models
and rasterizer its host lends.

The `library_*` tools (plugin `yak/library`) add, list, read and remove those
documents. They skip what a site's robots.txt or `noarchive` forbids.

## Tools across a person's spaces

A tool that works in one store is that store's plugin's. One that finds its
space or app from the call takes a `Reach` (`@yaks/platform/tool-reach`) as its
`reach` option. The host makes one for each caller:

| `Reach`                      | what it answers                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `app(args, write)`           | the app `space` and `app` name, admitted, with its store read as the caller                     |
| `app(…).uploads()`           | how to keep a file among that app's uploads, refused below its upload floor                     |
| `space(args, write)`         | the space `space` names, admitted                                                               |
| `apps(space)`                | every app of an admitted space                                                                  |
| `address(space, app)`        | where people open an app                                                                        |
| `uptake(of, maker)`          | how many other spaces installed it, and their rating                                            |
| `visits`                     | who visited an app, as the host counts them                                                     |
| `rows(args, write)`          | an app as `app` answers it, open to its guests too                                              |
| `uploadLink(ticket)`         | a signed link one file is sent to                                                               |
| `directory`                  | rows every space shares, written as the platform                                                |
| `retained(args)`             | an app as `app` answers it, one in the trash included                                           |
| `admin()`                    | whether the caller is the platform's admin, whom `over` on `app` and `retained` admits as owner |
| `appIn(space, slug)`         | the app a slug names in a space already admitted                                                |
| `directoryAs(who)`           | the directory, written as an admitted caller                                                    |
| `attachment(space, id, who)` | the bytes of a file `who` attached in a conversation there                                      |

The app role tools (plugin `yak/app-roles`: `app_roles`, `role_set`,
`role_remove` and `member_roles`) take `reach.roles` (`RoleReach`), one app's
roles as its owner reads and changes them.

An app also answers its `store`, `vocab()`, `kept()` (where its uploads' bytes
are) and `outside()` (its mail address and connections), for a tool that works
on a whole store. The `yak/stores` plugin's `store_attach` and `store_merge` do.

That plugin's `store_inspect`, `store_writes`, `store_retry` and
`store_effect_retry` let a space's owner see a store's size and the writes it
kept, and retry a write or a failed effect. `store_trace` and
`admin_store_inspect` are the platform admin's. They ask the store through
`@yaks/platform/store-inspect` and `@yaks/platform/write-log`.

`@yaks/platform/aim` describes the `space` and `app` arguments once, for every
declaration that names them.

`platform_connection_import` (plugin `yak/credentials`) moves a provider key the
host itself spends from into the connection that serves it. Its `reach` is
`platform()`, which admits only the platform's admin.

## Rows from a CSV

`sheet(file, text, {as, props, map})` (`@yaks/platform/csv`) reads a CSV as one
bundle per row. A header names a property of `as`, `title` and `body` land in
`doc`, and an `id` column names the row, so loading the file again patches it.

```ts
import { sheet } from '@yaks/platform/csv'
import { equal } from '@yaks/testing'

let rows = sheet('cities.csv', 'name,pop\nOslo,709037\n', {
  as: 'city',
  props: { name: 'text', pop: 'number' },
})
equal(rows[0].bundle.city, { name: 'Oslo', pop: 709037 })
```

## Live versions

`app{version, source, script, declaration}` selects a kept deploy's serving
bytes. `deploy{app, version, files, worker, script, source, reload}` is the
immutable release record. Rollback moves the live pointer, creates no deploy,
and leaves existing deploy rows unchanged. A subsequent deploy allocates above
the highest kept version, not above the live pointer.

`switched{app, from, to, source, at, by, via}` records every pointer move, with
references to the kept deploys and server-stamped provenance. `from` is absent
on the first deploy; `via` is null when no session can be identified. Its source
keeps the serving bytes of a legacy source-less deploy reachable without
rewriting that deploy. Reload comparison works in either direction.

`versions` compares one kept version with another:

```ts
import { nextVersion, whatChanged } from '@yaks/platform/versions'
import { equal } from '@yaks/testing'

let was = { 'index.html': 'a', 'worker.js': 'b' }
let now = { 'index.html': 'c', 'worker.js': 'b', 'notes.js': 'd' }
equal(whatChanged(was, now), 'added notes.js, changed index.html')
equal(whatChanged(null, was), '2 files')
equal(nextVersion([{ version: 3 }, { version: 2 }]), 4)
```

## Reload levels

`reloadLevel(was, next, crossed)` compares two releases (`files` and `vocab`)
and intervening deploy marks. Identical files produce no notice, even for a
rollback. Otherwise a dropped or retyped definition/property, or any crossed
`reload: 'required'` mark, requires reload; all other changes are optional.
`deploy.reload` can raise the reload level, never lower it. `source` keeps the
source release of an installed copy. Neither this rule nor a required notice
reloads pages automatically.

`status(kept, was, now)` is what an open page built with version `was` is told
while `now` serves (yaks.app's `/api/release`): the version now, and the reload
it owes, read from the versions a host keeps (`Kept`). It reads no version where
the two are one, no manifest where their files are the same, and is null where
either is not kept.

```ts
import { reloadLevel } from '@yaks/platform/release'
import { equal } from '@yaks/testing'

let text = { properties: { text: { type: 'string' } } } as const
let was = { files: 'a', vocab: { $defs: { note: text } } }

equal(reloadLevel(was, was), undefined)
equal(reloadLevel(was, { ...was, files: 'b' }), 'optional')
equal(reloadLevel(was, { files: 'b', vocab: {} }), 'required')
```

## Shared rules

The kernel and `yak admin` (@yaks/admin) both import these, so neither restates
the other's names. Each is pure. Each name below is `@yaks/platform/<name>`.

### Addresses and requests

- `names`: `PLATFORM`, the platform's own host; `SLUG`, a space's or an app's
  slug; `PLATFORM_STORE`, the store the directory lives in; `LINK` and `INVITE`,
  the sign-in link's and an invitation's paths
- `cookie`: `COOKIE`, the cookie a platform session rides in, and
  `cookieValue(header, name?)`, one cookie out of a `Cookie` header
- `bots`: which accounts and visitors are nobody's: `BOT`, the domain of the
  platform's own bot accounts, `ADMIN` and `DEMO`, its two addresses that are
  not throwaways, `isTestAddress` and `testIs`
- `host`: `Host`, a deployment's addresses read from its bindings; `apex`,
  `spaceHost` and `url`, its hostnames and pages; `hosted`, the platform's text
  said at them
- `routes`: where a request goes: `route(host, path)`, its space, app and path;
  `hostOf`, `foreign`, `platform`; `previews`, a path under an app's preview
  links (`PREVIEW`, or a stored link's `/<app>/~<code>/`); `admitted`, space
  isolation by `Origin`, and `cors`; the dashboard's and sign-in's addresses, a
  published app's page (`pageAt`) and a publisher's (`publisherAt`), and
  `MANIFEST`, the name a web manifest answers at

```ts
import { cookieValue } from '@yaks/platform/cookie'
import { spaceHost, url } from '@yaks/platform/host'
import { route } from '@yaks/platform/routes'
import { equal } from '@yaks/testing'

equal(route('team.yaks.app', '/notes/a.html'), {
  space: 'team',
  app: 'notes',
  path: '/a.html',
})
equal(spaceHost({}, 'team'), 'team.yaks.app')
equal(url({ APEX: 'example.com' }, '/docs'), 'https://example.com/docs')
equal(cookieValue('a=1; b=2', 'b'), '2')
```

### Serving an app's files

`@yaks/platform/asset-url` resolves a release's static references under its
mount. `assetUrl` and `assetMaps` produce versioned addresses for assets and
imports, `apiOut` redirects module requests back to the app's API, and `unfound`
follows page and module references using a supplied file reader.

- `files`: which of an app's files answers a request:
  `resolve(path, load, notFound)` (a folder's index.html, `/about` as
  about.html, Cloudflare's `assets.not_found_handling`, `nearest`), `rootOf` and
  `servedAt` for the folder `assets.directory` serves, `inside` and `seedy`, the
  app's inside no address answers, `decoded`, a request path read safely, and
  `serving`, what serving honors of a wrangler config
- `page-wire`: the `/api/*` wire an app's pages speak and its translation to the
  store's: `lineOf`, the line a page's `query` route was asked; `lined`, a
  page's filter line in the store's grammar; `batched`, a page's batch either
  way it was sent; `receipt`, the batch as applied in the wire it was sent in;
  `minted`, a batch's aliases; `resend`, a write's resend identity
- `woven`: what a host weaves into an app's page as it serves it: `based`, its
  `<base href>` at its own folder (`baseOf`); `pinned`, the home-screen tags it
  did not write, in its colours, and `manifesting`, the manifest they link;
  `inline` and `tagged`, the platform's scripts inline, and `admitted`, a page's
  own policy given their hashes; `badgeOf` and `badged`, what the badge on a
  free space's page opens
- `refused`: what an app's routes answer when they refuse: `SAYS`, the sentence
  each code says to a stranger, `MEMBER` to someone signed in, `WAITING` to
  someone whose invitation waits, and `json`, a refusal as a route answers it
- `kept`: what a shared cache may keep of a hosted app, under which address and
  for how long: an app's bytes at Files (`fileAt`, `blobAt`, `keptAt`,
  `servableAt`, `packageAt`, `immutable`, `browserImmutable`), the gateway's
  answer as it leaves (`sealed`) and a deploy's public pages (`publicPage`); an
  app's pages at Site (`keepable`, `keep`, `kept`, `passed`, `pageAt`,
  `visitor`, `personal`, `shareable`, `fixed`, `opens`, `SHORT`, `KEPT`,
  `UNKEPT`, the headers between them and their purge tags `appTag`, `spaceTag`,
  `hostTag`, `cardTag`, `SITE_TAG`); the apex's listings (`listingAt`,
  `stranger`, `FRESH`)

```ts
import { resolve } from '@yaks/platform/files'
import { lined } from '@yaks/platform/page-wire'
import { equal } from '@yaks/testing'

let held = new Set(['/docs/index.html'])
let load = (path: string) =>
  Promise.resolve(held.has(path) ? { body: null, headers: {} } : null)
equal(await resolve('/docs', load), { to: 'docs/' })

// a page's query string as the store's query line
equal(lined('.doc.title~=two%20words'), '.doc.title~="two words"')
```

### Versions, previews and installs

- `versions`: an app's kept versions: `Version`, a `deploy` row, and `Switch`, a
  `switched` one; `Files`, a version's paths to the shas of their bytes, pinned
  at `addressed(sha)` (`SHA`, `pins`), and `own`, those among an app's keys that
  somebody wrote (`BUILT`); `releaseId` and `assetPath`, the release a source or
  an asset's address names; `nextVersion`, the number a deploy takes; `changed`,
  `whatChanged` and `same`, one version against another; `deployedOver` and
  `backTo`, what a rollback puts back; `noted`, `recent`, `releases`, `crossed`
  and `indented`, the messages an agent reads (`KEEP`, `RECENT`)
- `preview`: a draft's private preview link at `/<app>/~<code>/`: `codeOf`,
  `linkMount` and `aimed`, its address, and `within`, a page under it; `Ticket`,
  `admits`, `reading` and `viewer`, whom it still opens for and as whom; `shows`
  and `linkFor`, the draft and link it shows; `door` (`DOORS`), where a request
  inside it goes; `PRIVATE`, the headers it wears; `stateOf`, `scriptOf` and
  `RECORD`, where a state of the draft is kept and runs; `starting`, `resets`,
  `seeding` and `outside`, what building a state carries over, sets up again or
  refuses; `SETTLE`, how long a write's build waits for the next write; `undone`
  and `entered`, the states a draft passed through and the page entries a file
  is in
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
- `purchases`: a space's purchase of a priced app,
  `purchase{of, space, buyer, checkout, subscription, until, version}`: which
  spaces still have to buy it (`owing`), the checkout on the maker's account
  (`buyCopy`), the row a paid one leaves (`boughtCopy`), kept to its
  subscription's paid term (`renew`), and what a buyer coming back is given
  (`returned`), the release they bought where the offer is withdrawn
  (`soldOffer`); what the maker is told of a second payment that bought nothing
  (`paidTwice`)
- `installs`: a published app installed as a copy: whether anyone may have its
  release files (`offered`), what it takes (`taken`, `copying`), where it lands
  (`landing`), its pin (`pinned`) and whether an update reloads it (`reloads`);
  the sandbox a copy can be put in (`sandboxed`, `sandboxing`), its wall
  (`SANDBOX`, `walled`), its page token's places (`tokenOf`, `bearerOf`) and its
  page's storage (`stored`). A copy's release takes the packages its publication
  was compiled with (`./hashed` `Hashed.pinned`), so an install starts as
  published whatever the @yaks packages have changed since; a publication with
  no import map of its own is compiled by today's
- `upstream`: `Upstream`, where something shared came from when someone outside
  the platform wrote it; `hostable(licence)`, whether its licence allows a
  hosted copy; `linked`, a listing that is only a link to its source

```ts
import { hostable } from '@yaks/platform/upstream'
import { equal } from '@yaks/testing'

equal(hostable('MIT'), true)
equal(hostable('All rights reserved'), false)
```

### Plans and spending

- `plans`: what each plan gives a space: `Tier`, `paid` and `tierOf`; its
  ceilings and allowances (`FREE`, `PLUS`, `PRO`, `ceilings`, `allowance`); its
  model and voice `BUDGET` and `STARTER`; and what it costs (`PRICE`, `YEARLY`)
- `meter`: a space's month as its plan and meter read it (`Metered`,
  `meteredOf`, `Meter`, `spent`): its budget, credit and visitors' share
  (`budget`, `limitOf`, `credited`, `visiting`, `left`), and the patches a spend
  makes (`added`, `trended`)
- `standing`: where a space stands against its plan, said aloud: the plan by
  name and what it allows (`planName`, `planned`), what the Pro plan gives
  beyond the Plus plan (`beyond`), its gauges (`gauges`, `level`, `gauged`,
  `standingOf`) and every refusal there (`atCeiling`, `unaffordable`,
  `refusedSpend`, `atStored`, `tooManySpaces`)
- `limit-notices`: telling a space's owners once that it reached a limit of its
  plan, from the hourly reading or a refused write (`owed`, `tellLimits`)
- `budget`: `SpaceBudget`, a space's monthly model and voice budget, and
  `budgetLines`, the lines a person reads it in
- `numbers`: what a space pays over a phone provider's charges (`MARKUP`): for a
  number (`numberPrice`) and for each minute and text (`usage`), what a number's
  line approves it for (`uses`), and whether it is a public line (`many`)

```ts
import { allowance, ceilings, paid, tierOf } from '@yaks/platform/plans'
import { equal } from '@yaks/testing'

equal(paid(tierOf('team', 'plus')), true)
equal(ceilings(null)?.apps, 5)
equal(ceilings('plus')?.apps, null)
equal(allowance('emails', 'plus') > allowance('emails', null), true)
```

### Letters, counts and administration

- `letters`: what a space's Operator writes a person by email, in its own voice:
  `envelope`, its name and the space's own address; `signed` and `signedFor`,
  its sign-off; `invitation`, `confirmation`, `contactCode` and `alerted`, the
  letters' words
- `funnel`: `Funnel`, yaks.app's own funnel as its admin route answers it,
  `funnelLines`, the lines a person reads it in, and `doorSays`, the way in
  apart from a home page opened earlier
- `funnel-step`: `step` counts one step of it where it happens; `clicked` and
  `loaded` answer what a page's own script posts, given who is signed in
- `funnel-read`: `funnel` reads the counts back over a window
- `admin-funnel`: `funnelOf`, those counts with the directory's badge referrals
  and verified sources, and `funnelDoor`, which answers them as data to an owner
  of the platform's space
- `firsts`: `firstApps`, when each outside person made their first app, from the
  directory's rows and the Operator sessions `asking` names, `cameFrom`, where
  each came from, and `weekly` and `firstsLines`, that count by week with its
  sources
- `graves`: `graves`, a page of the directory's tombstones laid in a window,
  each with what still tells of it: its death's transaction and last journaled
  components (`heldBefore`) and its retained trash copy; `Grave`, `Graves` and
  `Reads`, what its admin route answers and reads
- `mover`: what the store mover answers: `Swept`, a store a sweep asks; `Mark`,
  a rule's name; `Stamp`, `Standing` and `Rehearsal`, where a rule stands in a
  store and what a rehearsal found
- `launcher`: the `yak` a sandbox runs: `LAUNCHER` and its `LAUNCHER_PATH`;
  `INSTALL`, the one command that installs it as a container starts; `WARM`,
  what fetches the CLI ahead of the first command

A letter is sent from the space's own address under its Operator's name, and the
funnel says which way in a person took:

```ts
import { envelope, signed } from '@yaks/platform/letters'
import { doorSays } from '@yaks/platform/funnel'
import { equal } from '@yaks/testing'

let space = { slug: 'ada', title: 'Garden', operator: 'Nova' }
equal(envelope(space), { from: 'ada@yaks.app', name: 'Nova' })
equal(signed(space), 'Nova\nGarden’s Operator')
equal(doorSays('login', 'ask'), 'login, had opened home page variant ask')
```

## Sessions and sealed values

`token` signs a person's session and seals other values for one named use each.
`vault` keeps a connection's credential (below).

```ts
import { sign, verify } from '@yaks/platform/token'
import { equal } from '@yaks/testing'

let exp = 2_000_000_000
let session = await sign({ person: 'p1', space: null, exp }, 'secret')
equal((await verify(session, 'secret'))?.person, 'p1')
equal(await verify(session, 'another'), null)
equal(await verify(session, 'secret', (exp + 1) * 1000), null)
```

## Attribution and sign-up referrals

`@yaks/platform/platform-arrival` reads campaign and referral information from
URLs and cookies. `./arrivals` records the first arrival and marks sign-up once
the person has an email address or phone number and a space. The host supplies
the directory and delivers the funnel event, ad conversion and owner
notification. `./ads` tells the ad network whose click brought a visit about a
page seen or a sign-up, using the settings the host passes it. `./conversions`
sends to any list of networks, and `./meta-ads` is Meta's. `./attribution` and
`./attribution-effects` record and reconcile browser guest writes after sign-in.
The host verifies the browser and supplies the directory and app stores.

`@yaks/platform/referral` issues personal invite and public share codes and
records who brought each new account in. `./referral-link` carries the most
recent referral from a link to sign-up. Member share links can open any platform
page. Links from apps and space pages identify their source, so a sole owner
receives credit. Badges also retain the app and reward its space, including
shared spaces. `./referral-reward` gives the month of the Plus plan when the new
member builds their first original app.

```ts
import { referredBy, shareLink } from '@yaks/platform/referral-link'
import { equal } from '@yaks/testing'

let link = shareLink('https://yaks.app/docs', 'abcde')
equal(link, 'https://yaks.app/docs?ref=abcde')
equal(referredBy(new URL(link)), { ref: 'abcde' })
```

## App tests

`@yaks/platform/app-tests` runs an app's `*_test.ts` and `*_test.js` files
through functions its host supplies: `runSuite(suite, doors)` compiles every
file once through one generated entry (`testEntry`), runs each in its own Worker
on its own branch of the app's store, all at once, and counts the SQL statements
each test ran in the store. `ratcheted(best, each)` holds each test's count to
its best with @yaks/benchmark's `past`. `onFail` reads an app's `tests` setting:
`report`, `gate` or `rollback`. yaks.app's `app_test` and `app_deploy` tools run
the same suite.

```ts
import { ratcheted } from '@yaks/platform/app-tests'
import { equal } from '@yaks/testing'

let { slower, best } = ratcheted({ adds: 4 }, { adds: 30, reads: 2 })
equal(slower.map((s) => s.test), ['adds'])
equal(best.reads, 2)
```

## Setup blockers

A **blocker** is one thing a person must do before something in a space works,
asked for by whoever needs it and shown to the space's owners in a card
(`@yaks/platform/blockers`, `blockers-view`, `blockers-browser`). Nothing keeps
the list: it is computed from the requests, a needed or broken connection an app
uses and each `need{space, app, of}` in the directory, and from each domain
serving the space that is not live yet.

The test for where one blocker ends is: can this be completed in isolation?

- If it can, it is a blocker of its own, a `need` (or a needed connection).
  Setting up Stripe, turning on ACH Direct Debit, granting another space
  donation access and applying for nonprofit pricing are four blockers, never
  one blocker with a numbered list.
- A blocker that can only be done after another names it in `need.requires`. It
  shows as waiting, saying what it waits on, until that blocker is done.
- `why{does, who, skipped}` (@yaks/connections) says what the blocker is for,
  who should do it and what happens if they skip it. Write all three on every
  need; a `marked` blocker has no reason of its own to fall back on.
- `directions{body}` carries only what has no completion of its own: open a
  page, sign in, which value goes in which box. It never points at a control
  ("choose Set up payments below"): the blocker's own button, inside its pane,
  does its action and says what it does with a verb.

A blocker's done state is computed from where the truth lives, never a stored
flag: `payments` from the seller's account status (`seller.ready`), `bank_debit`
from its bank debit capability (`seller.bankDebit`), `donation_loan` from the
`donation_loan` row granting `borrower`, `domain` from the custom hostname as it
stands live: done once its ownership is verified and its certificate active.
Where nothing can tell, as with a provider's application reviewed by email, the
need is `of: 'marked'` with a `title` and the page it is done on as its `link`,
which the blocker opens beside its Mark done, and the person marks it done from
its pane; that `done{at, by}` mark is the record.

Each blocker has an address of its own, the space's Dashboard with the Setup
pane open on it: `https://yaks.app/<space slug>?blocker=<eid>` (`blockersPath`),
the eid of its need, connection or hostname. The blocker's name is that link, so
a long press copies or shares it; send it to point a person at the blocker.

A `payments` blocker begun and not done opens to what the provider is still
waiting for (`seller.due`, in plain words, one item each), before the asker's
directions, so the person knows what to have at hand. The provider's word on the
account arrives as a webhook, which rewrites the seller row, and the card on an
open page redraws from it: the blocker turns done seconds after the provider
says the account can take payments.

Filing one, write each blocker as its own `need` row in the directory, with
`requires` on every blocker that must wait, and directions only where a blocker
leaves yaks.app:

```json
[
  {
    "entity": { "eid": "$pay" },
    "need": { "space": "<space>", "app": "<app>", "of": "payments" }
  },
  {
    "entity": { "eid": "$ach" },
    "need": {
      "space": "<space>",
      "app": "<app>",
      "of": "bank_debit",
      "requires": "$pay"
    }
  },
  {
    "entity": { "eid": "$apply" },
    "need": {
      "space": "<space>",
      "of": "marked",
      "title": "Apply for nonprofit pricing",
      "link": "https://support.stripe.com/questions/nonprofit-pricing-program",
      "requires": "$pay"
    },
    "why": {
      "does": "Lowers the fee Stripe takes from each donation.",
      "who": "Someone who can sign in to the Stripe account.",
      "skipped": "Donations still arrive, at Stripe's standard fee."
    },
    "directions": {
      "body": "Sign in to the Stripe account first."
    }
  }
]
```

A `domain` blocker is filed by nobody: every `hostname` serving the space or one
of its apps is one until its stage is `active`, a domain's bare name and its
`www` together where they open one place. A name bought here, or under one, is
none, since the platform holds its DNS, nor is a name on the platform's own
zone. While it is not live it says where it stands in one plain line and leads
to the space's Operator, with no reasons beside it. While a bare name waits, its
step says the line its row on the Domains page says. The records a person adds
for a domain are on that page, under Set it up myself. Reading the blocker asks
Cloudflare, so it turns done on its own.

Done blockers stay in the card, checked, so a person sees how far they are; the
next blocker that can be done opens by itself, and the card goes once every
blocker is done.

`blockersOf` computes the list from what a host has read, and `blockersPath`
gives each its address:

```ts
import { blockersOf, blockersPath } from '@yaks/platform/blockers'
import { equal } from '@yaks/testing'

let asked = blockersOf({
  space: { slug: 'grove' },
  seller: null,
  apps: [{ eid: 'give', title: 'Give' }],
  connections: [],
  uses: [],
  needs: [
    { eid: 'pay', of: 'payments', app: 'give' },
    { eid: 'ach', of: 'bank_debit', app: 'give', requires: 'pay' },
  ],
  lent: [],
  spaces: new Map(),
  integrations: new Map(),
  provider: { title: 'Stripe', bankDebit: 'ACH Direct Debit' },
})
equal(asked.map((b) => [b.title, b.state]), [
  ['Set up Stripe', 'unstarted'],
  ['Turn on ACH Direct Debit', 'waiting'],
])
equal(blockersPath('grove', 'pay'), '/grove?blocker=pay')
```

## Directory write fences

The directory has a serving copy that answers reads from copied answers. A
**fence** is raised on that copy before a directory write commits, so it stops
answering from before the write, unless nothing the write holds is read by an
authorization. Each word says which where it is declared, with the `fence`
component keyword (`@yaks/platform/fence`): `"none"` raises no fence, `"own"`
marks a row only the directory's own work reads (its stamps raise none either),
and `"hold"` is what a hold on a space's budget commits. A word without it
fences. `fences(vocab)` reads a write's class from a vocabulary loaded with
`fenceKeywords`.

While the directory is paused under a fence, the copy answers from before it
only when the write can withdraw nobody's access. `"keep"` marks such a word: a
cost, a letter, a title. Under the fence of any other write the copy drops its
earlier answers, so a seat, grant, session or app visibility whose withdrawal
committed but was never confirmed admits nobody.

A committed write whose fence stood longer than an answer waits for it (4 s) is
kept in the directory once the copy confirms it, as
`serving_fence{revision, words, raised, committed, confirmed}`. To ask whether a
withdrawal overlapped an unconfirmed fence, read
`.serving_fence.confirmed>=<time>&.serving_fence.raised<=<time>`. An app's
visibility changes are dated by the directory's journal:
`._change.target=<app>&._change.component=app`.

```ts
import { fenceKeywords, fences } from '@yaks/platform/fence'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let text = { type: 'string' } as const
let vocab = loadVocab([{
  $defs: {
    tally: { component: true, fence: 'none', properties: { text } },
    seat: { component: true, properties: { text } },
  },
}], [fenceKeywords])

let { unfenced } = fences(vocab)
equal(unfenced([{ entity: { eid: 'a' }, tally: { text: 'x' } }]), true)
equal(unfenced([{ entity: { eid: 'b' }, seat: { text: 'x' } }]), false)
```

## App store plugins

yaks.app composes these, beside other packages' words, into its stores, so any
host can serve an app's graph the same way. Each export is pure: a vocabulary, a
graph plugin, or a handler over a graph and the host functions it is given.

Every word is declared in JSON: each document a facet or a page loads is a
`<name>.vocab.json` in ./vocab/ (`kernel`, `apps`, `directory`, `operator`,
`people`, …), and a `*-vocab.ts` or `*-rows.ts` module imports it under the name
its callers use. Three documents only point at another package's words:
`exception.vocab.json` makes @yaks/tools' `exception` a kind, and
`classificationDoc` (app-vocab.ts) and the providers in models-vocab.ts are
@yaks/archetype's and @yaks/model's words kept off the wire.

- `app-vocab`, `directory-vocab`, `trash-vocab`, `meter-vocab`, `models-vocab`,
  `attribution-vocab`, `refusals-vocab`: the `docs` of the `yak/app`,
  `yak/directory`, `yak/trash`, `yak/meter`, `yak/models`, `yak/attribution` and
  `yak/refusals` plugins' vocab facets; `pages-vocab`, the `yak/pages` plugin's
  owed edge purge (`page_purge`, `purge_pages`)
- `directory-row`, `directory-space`, `directory-decisions`: the directory's
  read model, space projection, and seat and landing decisions. `inside(tx)`
  uses the write's transaction and stays synchronous with synchronous storage.
- `directory-graph`, `signin-graph`: the `yak/directory` and `yak/signin` graph
  facets. The host lends post-commit delivery for directory changes; it supplies
  payment, support, and sweep effects separately.
- `model-routes`, `model-effects`: the `yak/models` facets serve `/api/ai/run`
  and `/api/ai/recover` and run app model turns through `@yaks/session`. A host
  supplies authenticated app requests, providers, egress and the space ledger.
  Visitor turns retain the app's access and budget rules. `model-recovery`
  delivers retained media without regenerating it; `model-inputs` reads only the
  app's own model-facing attachments.
- `app-words`: an app store's refusal of a word its app does not declare, in the
  app's own words, and where the platform keeps a word callers guess (`.timing`,
  `._tx`)
- `config`: `appConfig`, what an app's store composes, and `appVersionsConfig`
  with `versions`, the journal a store that keeps versions adds; `THROUGH` and
  the parts every platform store's config shares (`spine`, `provenance`,
  `machine`, `behind`, …)
- `directory-config`: `directoryConfig` composes the directory graph;
  `directoryConfigWith(audit)` also includes the hosted audit vocabulary.
- `directory-local`: `openDirectory({ db, person })` opens a local directory and
  resolves the configured person from an existing person row. Read their spaces
  with `directory.sitting(person)` and their apps with
  `directory.reachable(person)`. Close `host` when finished. The local adapter
  does not handle browser sign-in or serve directory reads over HTTP.
- `facets`: `facets`, where each `yak/*` plugin a store config names keeps its
  facets in this package, the one table every host resolves those names through;
  `beside(own)`, that table with a host's own facets added; and
  `resolved(load)`, a host's loader resolving them through it
- `manifest`: `manifest(source, file)`, an app's `vocab.json` (or `vocab.yml`,
  `VOCABS`) read as one document by the rules every host loads it by, refused in
  a sentence where it is wrong (`EXAMPLE`, `KINDS`, `joinErrors`, `kindErrors`);
  `OPENS`, the words that open a spend to an app's visitors; `owns(doc)` and
  `owned(vocab, file)`, its permission and owner names refused where they do not
  resolve in the words its store composes, which a deploy and
  `yak release serve` both ask before a store opens; and `appDocs(doc)`, what an
  app's store speaks beside its plugins' words
- `notices-vocab`: `noticesDoc`, an app's notice subscriptions and letters, and
  `noticeEffects`, the effects an app that keeps them runs
- `offer`: whether a published app is on offer: `offerBlock`, the one rule the
  offer listing and the gallery verbs' refusals read; and `offerRefusal`, the
  words a refusal gives for an app that is not on offer: the state it is off the
  offer by, and the calls that clear it, each with whose call it is
- `schema`: the scalar and ownership property shapes a retired declaration is
  written with (workers/yak seller-move.ts)
- `lent`, `admit-graph`, `describe-graph`, `embed-graph`, `weigh-graph`,
  `log-graph`, `lexicon-graph`, `rouse-graph`: `Lent`, what a host lends an app
  store's own graph facets (its name, `weigh`, `rouse`, `embed`, `tell`, the
  write log, the app's `manifest`, the `graph` its own effects write through,
  and in the store that keeps the platform's schedules the `job` a rule's row
  asks for); `maintenance(run)`, which marks a handler as the store's upkeep and
  not anyone's use; `bare(name, manifest)`, what a host that keeps no ledger
  beside the store lends; `lends(store)`, the options that give the store's own
  plugins their store; and the `yak/admit`, `yak/describe`, `yak/embed`,
  `yak/weigh`, `yak/log`, `yak/lexicon` and `yak/rouse` graph facets
- `lower-graph`: the `yak/lower` graph facet: named references lowered to the
  eid the vocabulary stores
- `lenses`, `lenses-graph`: an app's lenses as pure functions of its
  declarations (`lensDocAt`, `ownSpeaks`, `latestSpeaks`, `retainedLenses`,
  `contractedLenses`) and the hosted session lens (`sessionLens`,
  `sessionBridge`); and the `yak/lenses` graph facet, which reads every row
  through them
- `trash-graph`, `kills-graph`, `plan-trial-graph`, `wrap-graph`,
  `remake-graph`: the `yak/trash` graph facet (a fresh trash mark stamped) and
  the directory's sweeps: each fired wake row asks the host for the job its kind
  names (`Lent.job`)
- `hashed`: a release's scripts as modules of their own, whichever host makes
  it: `hashedModules(modules, files, read, previous)`, each script compiled
  alone and each package version once, and what its pages' import map names
  (`Hashed`), with each module worker its scripts start linked
  (`Hashed.linking`, @yaks/esbuild/link), `serverModules`, a server source's
  modules for a Worker's upload, `hashedAssets`, the same as a page's map reads
  it, and `ownAddress`, what a script's address with no `?v=` loads;
  `packFor(modules, roots, assets)` packs a page's modules, its own and the
  package modules its map names, after its release is live (@yaks/esbuild/pack),
  kept under `packKey` and read with `keptPack` (`./packs`, with `pagePacks`, a
  host's memory of them), which the page loads in place of its modules once kept
  (./asset-url `withPack`); `Modules` is how a host compiles and keeps them
  (yaks.app's compiler Worker and bucket, `./app-compiler` `compiling`; this
  machine's sucrase, native esbuild and a folder, `./released` `modulesOf`)
- `files-routes`: the `yak/files` routes facet: the release's files at its own
  addresses by `./files`' rules, read through the `file` its host lends
  (`Lent.file`), its pages dressed by `./woven` with their base and the
  tracker's page reporter, whose `./api/report` it answers, and, where the host
  lends `modules` (`Lent.modules`), with the import map and preloads of the
  release's modules, each script beside its own path as `.js` with `?v=` and
  each package module at `/__m/`; a host that lends no `file` gets no route
- `publishing-graph`: the `yak/publishing` graph facet: the paths an app
  published files at, kept on its row as `publishing{paths}` in the transaction
  that writes its `public_file` rows (`pathsOf`)
- `operator-vocab`, `operator-owner`, `operator-graph`: the Operator store's own
  words (`operatorDoc`), with the `owner{person}` a person's reads are screened
  by; whose each entity is by the components that name its person (`OWNED`,
  `ON`, `MADE`, `owners`, `owner`, `reckon`, and `OWNERS`, where a store says
  every owner is written); and the `yak/operator` graph facet, the rule
  (`owning`) that keeps each owner in the commit that changes what it is read
  from
- `admin-vocab`, `admin-tools`: the `yak/admin` vocab and tools facets, the
  platform admin's reads of a space's budget and fee over the `directory` its
  host lends; `operator-own` `administering` offers them to an admin's turn
- `operator-root`, `operator-access`, `oracle-move`: where a person's
  conversation with a space's Operator is (`rootOf`, `rootAt`) and the space a
  store is for (`spaceOf`, `spacedAt`); whose an Operator's session, request or
  wake is and what a person may read and write of it (`ownerOf`, `owns`,
  `seenBy`, `mayWrite`, `conversant` for @yaks/harness's conversation tools);
  and the passes that quarantine legacy oracle projections and restore their
  projects (`oracleBackfill`, `projectRepair`)
- `operator-item-move`: the pass that gives a letter or chat message an
  Operator's door kept but could not take in to the person who wrote it
  (`itemBackfill`), or to nobody where its writer is unknown
- `operator-model`: the model an Operator answers with, as data: `namedBy` reads
  the `using{provider, model}` a persona names (the directory's `BASE`, or a
  space's own), `listingOf` what a model's own row says of it as a provider
  lists a model (its `price`, window and longest reply), and `choosing` the rows
  that make a model, whole with its price, the one `BASE` names
- `operator-store`, `operator-view`, `operator-files`, `attachment-key`,
  `operator-metadata`, `operator-remove`, `channel-move`, `phone-move`,
  `operator-updates`: the Operator's store as a graph whatever keeps its rows
  (`operatorGraph`, bound to what a host lends it, `OperatorStore`); the frames
  its page is sent as a conversation moves (`frame`, `helperFrame`, `talk`); the
  files a conversation was sent and where a space keeps them (`drawnFiles`,
  `attachmentKey`); a turn's checkpoints and spend for an administrator
  (`metadata`, `spent`); removing what a person asks (`remove`); and the passes
  that move each line's channel and a text's source to one shape (`channeled`,
  `phoneTexts`); a person's Updates read and answered in the store (`updatesOf`,
  `updating`, `notification`)
- `outreach`, `outreach-trial`: what every space's Operator would email its
  people between visits, tried with sending off: `stageOf`, `prefix`, `brief`,
  `asked`, `letters` (pure), and `write` and `collect`, which send a trial's
  batch on the Operator's own model and keep its letters with what each Operator
  was told
- `operator-event`: what happened in a space, told to its Operator as input,
  never an Update (`happened`): a line that waits in the conversation of whoever
  it concerns, or, where it may need them (`needs`), a turn that decides whether
  they hear of it
- `platform-news`: what yaks.app changed that bears on one space's apps, told to
  that space: `newsBrief` for its Operator on the `platform` channel,
  `newsBlock` for the next write of its connected agent, and `newsDoor`, the
  platform admin's `POST /api/platform-news` (`yak admin news`)
- `member-letters`, `letters-vocab`: yaks.app's own occasional letter to its
  members, from hello@yaks.app: a `member_letter{}` row's `doc{title, body}`
  sent as a proof to one address (`member_letter_proof{to, at}`) or to every
  member who has not unsubscribed (`member_letter_sent{at}`), each copy the
  reader's own (`{name}`, their invite card at `{invite}`), drawn in yaks.app's
  look (`drawn`) with a one-click unsubscribe (`unsubscribeDoor` at
  `/unsubscribe`, marking `unsubscribed{at}`)
- `client-routes`: the `yak/client` routes facet: the store client at
  `./api/client.js`, bundled where it is served, and its `query`, `apply` and
  `vocab.json` routes in the page's wire (`page-wire`), each asked again of the
  store's own; yaks.app serves the client from its built assets and answers
  those routes itself
- `client`: the app binding of `@yaks/client` (`watch`, `readOnce`, `apply`),
  with app services and compatibility exports
- `qr`: `qr(text, label)`: a QR code as inline SVG, which the client re-exports
  for app pages
- `friends-at`: the signed-in person's yaks.app friends at an app and inviting
  one (`friendsAt`, `friendsOver`, `ranked`), which the client offers app pages
  as `friends`
- `escape`: `esc(s)`: text escaped for HTML and quoted attributes, on server and
  browser
- `meter-graph`: the `yak/meter` graph facet: a spend added to its space's month
  in the write's own transaction, refused where it is held past what is left,
  and the hourly meter and each held number's month asked of the host
  (`Lent.job`)
- `documents`, `document-graph`, `app-graph`: which files a store reads as
  documents (`DOCUMENTS`, `supported`, `isPdf`, `plain`); `documentPages`, which
  keeps a document's pages with it; and the `yak/app` graph facet that adds it
  where a store's words have pages
- `app-authority`: `Vouch` and `vouchOf`, who the kernel vouches a request for;
  `authenticating`; `FLOORS` and `floorsOf`, the level each write needs;
  `appGuard`
- `app-writes`: `lowering` and `vouching`, the graph plugins a write passes
  through; `grantEid` and `staleGrant`
- `app-read`: `appRead`, an app's query route: listings, aggregates and ranked
  answers
- `app-subs`: `kinded` and `naming`, a page's subscriptions in the same rows as
  its query route
- `app-storage`: `weighing`, a committed write's measured size, and `eraseStore`
- `listing`: what a listing carries: `STAMPS`, `KERNEL`, `PLATFORM`, `asking`,
  `listed`, `named`, `listing`; `Id` and `idOf`, a reference as a read hands it
  back and the eid it holds
- `app-commands`: an app's commands as its release declares them: `commandsOf`,
  its manifest's own (and `readTools` for a store's kept ones, each read through
  @yaks/vocab's older documents) with the two each kind is worth (`withKinds`,
  `kindsOf`, `generated`), and `index`, each kind in a line
- `app-command`: running one for a caller through the acts its host lends
  (`Acts`): `commandReply`, its floor checked and its answer said; `listed`, the
  commands a caller can discover; `workerReply`, the app worker's answer as a
  command's
- `customers`: the people an app serves who hold nothing in it: `isCustomer`,
  `remember`, which keeps one as `app_customer{app, person}` through a host's
  `Ledger`, and `customerCaller` with `offeredTo`, the commands the app opens to
  them
- `instrument`: `instrumentEid` and `instrumentActor`, a credential's one graph
  identity; `agentEid` and `agentRow`, an agent writing for a person
- `running`: which deploy an isolate runs and whether a caller's is newer:
  `stamp`, `learn`, `behind`, `skewed`, `settled`, `refuses`, `WORKER_VERSION`
- `query-line`: `confirmedRefusal`, a store's refusal of a query line checked
  against the caller's own vocabulary while a deploy is half out
- `trash-wire`: the retained-trash request and answer a Store's clients share:
  `trashSearch`, `Restored`
- `vault`: where yaks.app keeps a connection's credential: `vaultOf(env)`, the
  `VAULT` D1 database with every value sealed under `VAULT_KEY` (@yaks/d1
  `d1Vault`), each wait timed, or a shut vault where either is missing;
  `vaulted(env)` says which
- `token`: the platform session token and the seals under it:
  `seal(use, value, secret)` and `opened`, a signed value for one named use;
  `sign` and `verify`, a session's `{person, space, exp}`; `cookie`, the header
  that sets one
- `door`: the kernel's requests to one store:
  `storeOf(ns, name, app?, wait?, vocab?, clock?)` builds every request to an
  object, resent across a reset; `vocab` is what the store speaks, handed by its
  host (the directory's is composed from the Worker's config), which a refusal
  an older store gave mid-deploy is checked against
- `meta`: `metaOf(door)` adapts one store's HTTP endpoints to `query`, `apply`
  and trash operations. `meta(env, vocab?)` adapts the directory store and
  coalesces reads. This is the transport for one store;
  [`@yaks/reach`](../reach/README.md) composes reads and writes across stores
  and takes each member's transport as input.
- `directory-types`: a space and an app as the directory reads them: `Space`,
  `App`, `AppInfo`, `Role`, `Reach`, `Plan`, `Seller`, `Offer`, `Pin`,
  `Gallery`, `Preview`, `Trashed`, `Sowed`, `MailDomain`, `Panes`, `Access`; a
  package that takes a space or an app from its host names it in these

An app's manifest is checked before a store opens on it:

```ts
import { commandsOf } from '@yaks/platform/app-commands'
import { manifest } from '@yaks/platform/manifest'
import { equal, throws } from '@yaks/testing'

let source = {
  $defs: { recipe: { properties: { serves: { type: 'number' } } } },
}
let doc = manifest(source)
equal(Object.keys(doc.$defs ?? {}), ['recipe'])
throws(() => manifest('[]'), 'vocab.json is an object')

// each component is a kind, and a kind is worth two commands
equal(Object.keys(commandsOf(source, doc, 'recipes', [])), [
  'add_recipe',
  'find_recipe',
])
```

## Edge gateway, drawing and browser rendering

Each runs in a small Worker of its own, whose entry in workers/yak only hands it
the runtime's bindings and compiled WebAssembly.

- `./front`: `serve(req, env, ctx)` answers what Site's cache holds and forwards
  everything else to the kernel. It opens no graph and holds no secret, so what
  it imports must stay small. `./kept-page` asks Site for a kept page or
  listing, `./view-point` writes the page view as an analytics point, and
  `./site-data` clears an origin's storage when its address changes spaces.
- `./raster-draw`: `draw(req)` turns a posted SVG into a PNG, or answers 422
  with the reason it cannot. `./raster-pdf`: `pdf(req, library)` reads a PDF
  page's text and draws a scanned one; `split(req)` cuts a tall scan. `./raster`
  is the caller's side, over the `RASTER` binding.
- `./outbound`: `outbounds(host)` makes an app's calls to outside services over
  the directory and connections its host lends: the two ways in (a Worker's own
  fetch, a page's `./api/fetch`) and the one way out, through @yaks/egress.
- `./app-compiler`: what a deploy compiles, over the `ESBUILD` binding:
  `hashedRelease` makes an app's scripts modules of their own, and
  `compiled(count)` and `compileEntry(count)` bundle, handing `count` the
  seconds to put on the space. `./compiler-toolkit` says which toolkit a release
  was compiled with and whether it is behind. `./package-files` serves the
  modules compiles share, kept by `./shared-files`.
- `./workbench`: `workbenches(host)` runs each person's sandbox in a space, and
  each app store's, over the directory and spend counter its host lends: the
  hold on a place, the grant its commands wear, the seconds it is billed.
- `./workbench-object`: the sandbox container's Durable Object class, over the
  SDK class its Worker lends. `./cli-assets` writes the CLI workspace the
  gateway serves at `/_cli/`, and `launch.ts` is what a sandbox runs from it.
- `./compiler-worker`: the compiler Worker's object, shelf and door, over the
  runtime classes its entry lends.
- `./compiler-shelf`: `shelf(sql)` keeps what the compiler's container fetched
  and built in a Durable Object's SQLite, and `shelving(keeper)` is the door the
  container reaches it by.
- `./browser-render`: `render`, `seen` and `browseStream` ask the browser Worker
  behind the `BROWSER` binding for a page (`./browser-visit` is that Worker's
  side). `./browser-testing` has the page actions a test's fake browser needs.

## Local release server

```sh
yak release serve path/to/app --port 8000
```

`yak release serve <dir>` (the `./cli` facet) opens a release directory as the
store yaks.app keeps for its app and serves it through @yaks/api. A **release
directory** holds an app's files and its **manifest**, the directory's
`vocab.json` (or `vocab.yml`), which declares the graph's own words. The words
are read by `manifest`, over `appConfig`'s plugins with the `yak/*` ones
resolved through `facets` and lent the store by `bare`. The commands its
manifest declares, and the two each of its kinds is worth (`app-commands`
`commandsOf`), are the store's own [tools](../graph/README.md#data-model),
called through its runner like any host's. Its commands run through @yaks/tools
and its effects through @yaks/effects, and its own files answer at their
addresses through the `yak/files` routes facet, read from the directory as it
stands, by the rules yaks.app serves them by (`@yaks/platform/files`): its
inside (vocab.json, worker.js, seeds) and `.yak/` answer nothing. Each page is
given its base and the tracker's page reporter (`@yaks/platform/woven`), told it
is release 0, as yaks.app gives an app's pages theirs, and what the reporter
posts to `./api/report` reaches the host's telemetry. Its pages import
`@yaks/client` from `./api/client.js`, which the `yak/client` routes facet
bundles as the host warms. The same facet answers the client's `query`, `apply`
and `vocab.json` in the page's wire (`@yaks/platform/page-wire`), asking each of
the store's own route, and the store's own routes answer beside it under `/api`
as well as at the root (@yaks/api `under`), so `ws` and `who` are the store's
own and a page's `query`, `apply` and `subscribe` reach this store. The forms
its pages link answer at `./api/form/<name>` through @yaks/forms/routes, as on
yaks.app, though nobody here is known as one of the app's own people and a
form's file question takes no upload (no `./api/blob`). The store is kept in
`.yak/store.db` in the directory unless `--db` names another file or `:memory:`;
`--port` and `--hostname` say where it listens.

`@yaks/platform/released` is the same in code: `release(dir)`, the directory's
app name and manifest; `releaseConfig`, what its store composes; `reader(dir)`,
the directory's files as `Lent.file` reads them; `opened(dir, roles)`, its store
composed by @yaks/cli's host; and `serve`. Of the effects yak/app declares, a
release served here runs the ones `@yaks/platform/app-effects` holds (its
builders kept with their provenance); the rest (letters, models, the trash
sweep, attribution, an upload's bytes) are the Worker's Cloudflare work, which
its own facets run beside these, and here they owe no run. A command's `floor`
is not asked: this machine's store has no members.

The app's own server code runs only with `--worker` (`worker: true` in code).
Without it, a command whose template calls the worker answers that the worker is
unavailable. With it, the `yak/worker` routes facet asks the worker ahead of the
files, by the config's `run_worker_first`, and a 404 from it passes the request
to them. `@yaks/platform/released-worker` builds the source and its imports into
one module inside the platform's wrapper, again when a file it read changes, and
`@yaks/native/app-runner` runs each request in a Deno Worker with no
permissions. `@yaks/platform/local-worker` seals the grants behind `env.STORE`
(the visitor, who is nobody here), `env.FILES` and `env.APP` (the app), and
calls carrying one are answered in this process. Every other call goes out
through @yaks/egress, which lends no connection here and refuses a call carrying
a connection's sentinel. `env` also holds the config's `vars`; a release whose
config asks for D1, R2, Vectorize, Durable Objects, a tunnel or models is
refused, naming them.

Turn it on only for code you trust. A call is limited in wall time and in how
many requests it makes, but not in CPU or memory, and it can call any address
this machine reaches, private ones included.

Its scripts are modules of their own, as yaks.app releases them
(`@yaks/platform/hashed`): `modulesOf(dir, kept, catalog)` compiles each script
alone with sucrase and each package its lock pins with native esbuild
(@yaks/esbuild/compile `compilePackage`), keeps them in the folder `kept`
(`folder`; `.yak/modules` in the directory unless `--modules` names one that
releases share), and reads the directory's scripts again on each page
(`sourcesIn`), compiling only what changed. Each page gets the same import map
and preloads a page on yaks.app gets, its module scripts load beside their own
paths, as `.js` with `?v=` naming the compiled module, and package modules
answer at `/__m/`, here on the page's own origin. A release whose lock does not
pin every package it names loads its scripts as written, as does one naming a
@yaks package without `--catalog`, the toolkit catalog bin/compiler-packages.ts
writes. An npm package's own files (its home under `__packages/`) are not served
here. A page's own modules are packed (`packFor`) the first time the page is
asked for, which it waits for, and it loads the pack from then on; on yaks.app
the page loads its modules until the pack made behind it is kept.

```ts
import { release } from '@yaks/platform/released'
import { equal } from '@yaks/testing'

let dir = new URL('./fixtures/recipes', import.meta.url).pathname
let { name, vocab } = await release(dir)
equal(name, 'recipes')
equal('recipe' in (vocab.$defs ?? {}), true)
```

## Operator screen tools

A message from the Operator's chat or its panel beside an app carries up to 240
characters of [screen headings](../ux/README.md#screen-descriptions). The
Operator can call `screen_read` for the current structure and displayed data or
pass `ref` to read one section. `screen_screenshot` asks that page to draw the
viewport using the [feedback camera](../feedback/README.md). `screen_highlight`
takes the same `ref` and an optional `note`. It scrolls to the target and
returns a link such as `/checks/operator#highlight=watching`. A link carrying a
private ticket stays on the page.

The chat opens its socket to the Operator's store on the first send or call. The
app panel uses its existing socket and forwards calls to its parent. The socket
answers for one screen and one signed-in person. If that screen closes, the call
fails without switching to another tab.

`@yaks/platform/operator-browser` declares the three tools (`screenTools`), and
`browsers` sends a call down the socket of the page that sent the message. Here
that page is a stand-in that answers as soon as it is asked:

```ts
import {
  browsers,
  screenTools,
  type Socket,
} from '@yaks/platform/operator-browser'
import { answer, callOf } from '@yaks/extension/wire'
import { equal } from '@yaks/testing'

equal(screenTools.map((t) => t.name), [
  'screen_read',
  'screen_screenshot',
  'screen_highlight',
])

let page: Socket = {
  send: (data) => {
    let { id, tool } = callOf(data)!
    lent.heard(page, answer({ id, text: `${tool}: Recipes` }))
  },
}
let lent = browsers(
  () => [page],
  () => ({ person: 'p1', space: 's1', screen: 'tab-1' }),
  () => Promise.resolve(true),
)
let said = await lent.ask('p1', 'screen_read', {}, 'tab-1')
equal(said.text, 'screen_read: Recipes')
```

## MCP conversation metadata

An authenticated MCP client with a durable conversation reference can put its
opaque identifier in `tools/call` metadata at
`params._meta["app.yaks/conversation"]`. Use 1–160 ASCII letters, digits,
underscores or hyphens. Send the same reference for each call in that
conversation. yaks.app scopes it to the person and the connection and keeps only
the derived grouping key. A client without a reference can keep its connector
session by returning the `Mcp-Session-Id` header from initialization. Clients
can send a machine name in `params._meta["app.yaks/machine"]` to label their
calls in the account's private feed. Use up to 48 ASCII letters, digits, periods
or hyphens, beginning with a letter or digit.

`listings` holds the MCP addresses: `/mcp`, which any MCP client connects to,
and one for each directory listing whose rules limit what its calls may do.
`connectorPath(path)` says whether the connector answers there, and
`withholdsOf(path)` which outputs calls to it may start no model for:

```ts
import { connectorPath, withholdsOf } from '@yaks/platform/listings'
import { equal } from '@yaks/testing'

equal(connectorPath('/mcp/claude'), true)
equal(connectorPath('/mcp/other'), false)
equal(withholdsOf('/mcp'), undefined)
equal(withholdsOf('/mcp/claude')?.outputs, ['image', 'video', 'audio'])
```

## Site pages and serving

These exports draw and serve yaks.app's own pages, or do the work of one part of
its Worker. Each name is `@yaks/platform/<name>`. A page is split by what runs
where: a module for the rows it is drawn from (such as `people-rows`), a `-view`
module that draws them and a `-browser` module that runs it in the browser.

- Space pages: `dashboard`, `dashboard-view`, `dashboard-browser`, `space-apps`,
  `space-apps-view`, `space-apps-browser`, `people-rows`, `people-view`,
  `people-browser`, `visit-counts`, `visits-view`, `visits-browser`,
  `connections-page`, `connections-view`, `connections-browser`,
  `connections-rows`, `connection-settling`, `connection-signin`,
  `connection-acts`, `connection-doors`, `connection-install`, `connected-mcp`,
  `connection-reads`, `connection-apps`, `connection-catalog`,
  `connection-icons`, `credential-trash`, `attempts`, `confirm-kind`, `theirs`,
  `connect-parts`, `integration-icons`, `operator-settings`,
  `operator-settings-view`, `operator-settings-browser`, `operator-matches`,
  `operator-matches-answer`, `operator-trials`, `space-file`,
  `operator-matches-view`, `operator-matches-browser`, `space-pages`,
  `space-pages-view`, `space-pages-browser`, `domain-pages`, `domain-settings`,
  `domain-transfer`, `space-logo`, `space-pick`, `space-switch`, `app-made`,
  `version-view`.
- Selling, billing and giving: `payments`, `billing`, `billing-host`,
  `plan-billing`, `domain-billing`, `domain-renewal`, `payment-doors`,
  `payment-rows`, `payment-view`, `payment-browser`, `embedded-payment`,
  `plan-details`, `plan-invoice`, `plan-given`, `plan-payment`, `trial`, `comp`,
  `fee`, `sales`, `sale-routes`, `sale-recovery`, `donation-loans`,
  `fundraising`, `fundraising-orders`, `giving`, `giving-view`, `giving-pages`,
  `giving-browser`.
- Account pages: `account-rows`, `account-browser`, `person-lines`,
  `profile-view`, `profile-browser`, `account-view`, `customer-view`,
  `shared-view`, `shared-browser`, `friends-view`, `friends-browser`, `agents`,
  `agent-guide`, `agents-view`, `agents-browser`, `invite-view`,
  `invite-binding`, `invite-browser`, `settings-drafts`,
  `settings-drafts-browser`, `credential-drafts`, `credential-draft-move`,
  `passkeys`, `passkey-browser`, `consent`.
- Administration: `admin-nav`, `admin-directory-view`, `admin-funnel-view`,
  `admin-letters-view`, `admin-replays-view`, `admin-visits`,
  `admin-visits-view`, `admin-visits-page`, `admin-spending`, `directory-row`,
  `census`, `directory-view`, `stamps`, `operator-name`.
- Updates and tasks: `update-cards` (yaks.app's own cards and where cards lead,
  over `@yaks/dashboard/updates-view`), `updates-across` (a person's Updates
  read and answered across their spaces, through a `Desk` the host hands in),
  `updates-day`, `update-rows`, `update-waiting`, `updates-browser`,
  `updates-list-browser`, `tasks-view`, `task-rows`, `talk-views`,
  `talk-views-browser`, `work-standing`.
- Sidebar and the panes beside an app: `side-rows`, `side-parts`, `side-tree`,
  `side-browser`, `sidecar-view`, `app-sidecar`, `app-sidecar-view`,
  `app-canvas`, `app-canvas-view`, `app-canvas-browser`, `app-window-view`,
  `edit-mode`, `feedback-corner`, `presence`, `friends-corner`,
  `friends-dock-view`, `friends-dock-browser`, `friends-pane`,
  `friends-pane-view`, `friends-pane-browser`.
- Operator chat: `operator-talk`, `operator-talk-browser`, `operator-chat`,
  `operator-corner`, `operator-conversation`, `operator-conversation-browser`,
  `operator-conversation-picture`, `operator-opening-browser`, `operator-box`,
  `operator-box-browser`, `operator-box-lift`, `operator-draw`, `operator-step`,
  `operator-render`, `operator-rows`, `operator-aside`,
  `operator-aside-browser`, `operator-lists`, `operator-lists-view`,
  `operator-lists-browser`, `operator-early-draft`, `operator-drafts`,
  `operator-drafts-browser`, `operator-panel`, `operator-panel-view`,
  `operator-panel-browser`, `operator-voice`, `operator-voice-view`,
  `operator-voice-feedback`, `operator-timing`, `operator-timing-view`,
  `operator-timing-browser`, `operator-activity`, `operator-activity-view`,
  `operator-reply-view`, `operator-approval-card`, `operator-contact-card`,
  `operator-copy-browser`, `entry-actions`, `entry-actions-browser`.
- Operator tools and turns: `operator-api-page`, `operator-door`,
  `operator-browser`, `operator-lend-browser`, `operator-page-image`,
  `operator-go`, `operator-go-tool`, `operator-go-step`, `operator-go-browser`,
  `operator-images`, `operator-picture`, `operator-record`, `operator-recall`,
  `operator-selection`, `operator-reach`, `operator-beyond`, `operator-own`,
  `operator-docs`, `operator-notes`, `operator-words`, `operator-source`,
  `operator-start`, `operator-brief`, `operator-handoff`, `operator-memory`,
  `operator-replies`, `operator-safety`, `operator-odd`, `operator-route`,
  `operator-rooms`, `operator-escalate`, `operator-sent`, `operator-settle`,
  `operator-wait`, `operator-watches`, `operator-given`, `operator-tasks`,
  `operator-work`, `operator-task-text`, `operator-update-title`,
  `operator-file-marks`, `operator-machine`, `operator-machine-helper`,
  `operator-answering`, `operator-listening`, `operator-models`,
  `operator-offering`, `operator-reads`, `operator-telling`, `operator-receive`,
  `operator-trust`, `operator-acting`, `operator-chat-fork`,
  `operator-chat-close`, `operator-chat-move`, `operator-helpers`,
  `operator-skills`, `operator-skill-copy`, `operator-decisions`,
  `operator-alerts`, `operator-push`, `operator-schedule-move`,
  `operator-escalation-move`, `build-queue`.
- Conversations from elsewhere: `connected-activity`, `connected-activity-wire`,
  `connected-activity-view`, `connected-activity-browser`, `connected-work`,
  `person-said`, `visitor-chat`, `visitor-stream`, `wire`.
- Site search: `jump`, `jump-browser`, `jump-docs`, `jump-listings`,
  `jump-pages`, `jump-updates`, `directory-jump`, `operator-jump`.
- Public site and page frame: `home/sky`, `home/assets`, `home/demos`,
  `home-router`, `hosted-page`, `link-preview`, `public-site`,
  `public-site-choice`, `site-assets`, `site-header`, `site-nav`,
  `site-validation`, `home`, `still`, `hold`, `ui`, `skins`, `skin-assets`,
  `icons`, `mascot`, `monogram`, `app-icon`, `install-icons`, `opening`,
  `splash`, `dates`, `dates-browser`, `page-parts`, `page-copy`, `page-script`,
  `page-graph`, `page-links`, `partials`, `open-script`, `early-report`.
- Releases, drafts and routing: `app-file`, `file-redirects`, `file-root`,
  `bucket`, `release-asset`, `release-file`, `release-files`, `release-record`,
  `written`, `git-objects`, `app-bindings`, `app-birth`, `app-copies`, `ship`,
  `raster`, `release-index`, `release-seed`, `release-reads`, `asset-bytes`,
  `asset-response`, `fingerprint`, `preview-html`, `preview-audit`,
  `preview-fit`, `draft-choice`, `app-release`, `draft-files`, `draft-merge`,
  `copy-files`, `declaration`, `manifest-words`, `store-words`, `kit-advice`,
  `draft-frame`, `framed-draft`, `ladder`, `directory-copy`, `regional-route`,
  `route-memory`, `reseed`, `store-merge`, `parts`, `object-hosts`,
  `directory-route`.
- Files and media: `blob-routes`, `blob-images`, `blob-posters`,
  `poster-backfill`, `stream-posters`, `face-input`, `uploads`, `upload-erase`,
  `connector-upload`, `file-operation`, `drawing`, `reference-files`,
  `reference-probe`, `document-ocr`, `git-history`.
- Apps and agents: `app-mcp`, `app-agent`, `agent-page`, `agent-token`,
  `agent-consent`, `app-guide`, `guide-door`, `app-patch`, `app-worker`,
  `app-outbound`, `app-models`, `app-roles`, `app-role-tools`, `app-role-vocab`,
  `app-proposal`, `app-decision`, `app-recovery`, `app-referral`,
  `app-transfer`, `app-tile`, `app-link`, `app-friends`, `app-starter`,
  `app-style-guide`, `passes`, `toolkit`, `platform-credentials`,
  `provider-credits`, `mcp-repl`, `mcp-repl-browser` (the page at `/repl` for
  calling the MCP tools by hand).
- Managed browser: `managed-browser`, `managed-browser-wire`,
  `managed-browser-pilot`, `managed-browser-sites`, `browser-visit`,
  `browser-viewer`, `browser-mockup`, `browser-wire`.
- Requests and visitors: `arrival`, `signed-in`, `place`, `local-time`,
  `located`, `visitor-location`, `report-audience`, `interaction`,
  `interaction-browser`, `interaction-report`, `install-browser`,
  `socket-bearer`, `query-refusal`, `refusal-loop`, `write-owner`, `eid-keeper`.
- Directory reads and upkeep: `directory-index`, `directory-index-move`,
  `directory-derived`, `directory-eid-filter`, `directory-pages`, `store-wake`,
  `store-listing`, `newcomer-builds`, `sweep-vocab`, `outreach-vocab`,
  `authorship-graph`, `toolkit-graph`.
- Email, feeds and support: `facebook`, `mail-request`, `mail-senders`,
  `gmail-mailbox`, `gmail-outbox`, `owner-news`, `support-contract`,
  `support-contract-service`, `support-contract-view`.

### Space pages

A space page watches a query line, and its host answers with rows built from
what it read. `space-apps` does this for the Apps page, `people-rows` for People
and `visit-counts` for Visits:

```ts
import { listedOf, listedRows, spaceApps } from '@yaks/platform/space-apps'
import { recipient } from '@yaks/platform/people-rows'
import { countRows, countsOf, visitCounts } from '@yaks/platform/visit-counts'
import { equal } from '@yaks/testing'

equal(spaceApps('s1'), '.spaceApp.space=s1')
let apps = [{ eid: 'a1', slug: 'recipes', title: 'Recipes', source: null }]
let rows = listedRows('p1', 's1', apps)
equal(listedOf(rows, 's1'), apps)

// what was typed in the invitation box
equal(recipient('(269) 555-0142'), { phone: '2695550142' })
equal(recipient('bo@example.com'), { email: 'bo@example.com' })

equal(visitCounts('s1'), '.visitCount.space=s1&.visitCount.bots=false')
// null: the platform cannot count this space's visits
equal(countsOf(countRows('s1', null), 's1'), null)
```

### Selling, billing and giving

`@yaks/platform/sale-routes` serves customer receipts, subscriptions, private
artifacts, merchant quote and refund requests, and donation settings. The app
host supplies the authenticated caller, the seller's app store, payment and blob
operations, image resizing, and the page renderer. The routes check the caller's
authority before returning seller or buyer data.

The arithmetic a checkout, a page and a letter share is pure, so no payment
provider is called here. `fee` is the platform's share of a sale, `giving` is
what a donor is charged, and `trial` is a space's 30-day trial of the Plus plan,
whose clock pauses once its owners have been away for a week:

```ts
import { kept, rate } from '@yaks/platform/fee'
import { charge } from '@yaks/platform/giving'
import { begun, trialOf } from '@yaks/platform/trial'
import { equal } from '@yaks/testing'

let card = { bps: 290, cents: 30 }
equal(rate(100), '1%')
equal(kept(2000, 100, card), { provider: 88, platform: 20, seller: 1892 })
equal(charge({ cents: 10000, cover: true }, card, 50), {
  asked: { cents: 10000, monthly: false, cover: true },
  charge: { cents: 10000, covered: 330, total: 10330 },
})

let day = 86_400_000
let at = Date.parse('2026-01-01')
let trial = begun(at)
equal(trialOf(trial, at + day).state, 'running')
equal(trialOf(trial, at + 40 * day, at + 2 * day).state, 'paused')
equal(trialOf(trial, at + 31 * day, at + 30 * day).state, 'ended')
```

### Operator chat

`OperatorChat` (`./operator-chat`) is the React component an app embeds for a
visitor's conversation with the space's Operator. Rendered without a browser, it
is the loading card:

```ts
import { OperatorChat } from '@yaks/platform/operator-chat'
import { ok } from '@yaks/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let html = renderToStaticMarkup(createElement(OperatorChat, {}))
ok(html.includes('Loading conversation'))
```

A member's chat page watches the line `operatorTalk` makes (`./operator-talk`),
and the Operator offers places to go on its reply (`./operator-go`):

```ts
import { operatorTalk, talkAsked } from '@yaks/platform/operator-talk'
import { destination, goPath } from '@yaks/platform/operator-go'
import { equal } from '@yaks/testing'

let line = operatorTalk('s1', 't1')
equal(talkAsked(line), { space: 's1', task: 't1' })

let billing = destination({ kind: 'manage', tab: 'billing' })!
equal(goPath(billing, 'ada'), '/manage/ada/billing')
equal(destination({ kind: 'manage', tab: 'nowhere' }), undefined)
```

### Site search

`jump-pages` lists the pages a person can jump to, from the spaces their sidebar
offers. `jump` (`searchResponse`) answers a search request with those pages and
with what its host reads from the directory, listings, connections, Operators
and updates.

```ts
import { pageDestinations } from '@yaks/platform/jump-pages'
import { searchResponse } from '@yaks/platform/jump'
import { equal, ok } from '@yaks/testing'

let ada = {
  slug: 'ada',
  title: 'Garden',
  owner: true,
  own: true,
  operator: 'Ash',
}
let pages = () =>
  pageDestinations({
    signedIn: true,
    admin: false,
    shops: false,
    spaces: [ada],
  })
equal(pages().find((p) => p.title == 'Ash')?.href, '/ada/operator')

// a signed-out visitor: no reader, so only what the host names
let answer = await searchResponse(new URLSearchParams({ source: 'pages' }), {
  pages: () => [{ title: 'Docs', href: '/docs', group: 'Page' }],
  listings: () => Promise.resolve([]),
  report: () => {},
})
ok(answer.ok)
equal((await answer.json())[0].href, '/docs')
```

### Managed browser

`managedBrowser` (`./managed-browser`) runs one hosted browser for an agent's
conversation. Its host lends it the browser, storage, the person's access and
the spend ledger. It reserves spend a minute at a time, closes after five idle
minutes and bills the time used. `./managed-browser-wire` validates what a page
or an agent sends it. Here the browser and the ledger are stand-ins:

```ts
import { managedBrowser } from '@yaks/platform/managed-browser'
import { extensionSite } from '@yaks/platform/managed-browser-sites'
import { command, type Usage } from '@yaks/platform/managed-browser-wire'
import type { Driver } from '@yaks/browser'
import { clock, equal } from '@yaks/testing'

equal(command({ kind: 'click', target: 3 }), { kind: 'click', target: 3 })
equal(command({ kind: 'click', target: 'menu' }), undefined)

let time = clock()
let kept = new Map<string, unknown>()
let spent: Usage[] = []
let done = () => Promise.resolve()
let driver: Driver = {
  act: () =>
    Promise.resolve({ text: 'Ready', targets: [], tabs: [], dialog: false }),
  signIn: () => Promise.resolve('signed-in'),
  verify: () => Promise.resolve('signed-in'),
  restore: () => Promise.resolve(false),
  clean: () => Promise.resolve(undefined),
  input: done,
  watch: () => Promise.resolve(done),
  close: done,
}
let browser = managedBrowser({
  time,
  hold: () => {},
  storage: {
    get: <T>(key: string) => Promise.resolve(kept.get(key) as T | undefined),
    put: (key, value) => {
      kept.set(key, structuredClone(value))
      return done()
    },
    delete: (key) => Promise.resolve(kept.delete(key)),
    setAlarm: done,
    deleteAlarm: done,
  },
  allows: () => Promise.resolve(true),
  credential: () => Promise.resolve(undefined),
  remembered: () => Promise.resolve(undefined),
  remember: () => Promise.resolve(undefined),
  forget: done,
  reserve: done,
  settle: () => Promise.resolve(true),
  finish: (_, usage) => {
    spent.push(usage)
    return done()
  },
  checkpoint: () => Promise.resolve(undefined),
  saveCheckpoint: done,
  open: async (_, { opened }) => {
    await opened?.('remote-1', time.now())
    return driver
  },
  release: done,
  viewer: () => {
    throw new Error('nobody watches this run')
  },
  report: (_, stage, error) => {
    throw new Error(stage, { cause: error })
  },
})

let lease = {
  id: 'run-1',
  connection: 'c1',
  revision: 'r1',
  call: 'call-1',
  person: 'p1',
  space: 's1',
  agent: 'a1',
  conversation: 'talk-1',
}
await browser.start(lease, extensionSite('example.com'), false)
let seen = await browser.act(lease, 'run-1', { kind: 'observe' })
equal(seen.text, 'Ready')
await time.advance(15_000)
await browser.act(lease, 'run-1', { kind: 'close' })
equal(spent[0].browserMs, 15_000)
```

## Limits

This package is yaks.app's platform code, not a deployment server or a billing
system for another host. `@yaks/platform/vocab` is a JSON document with no
runtime calls. The routes and graph facets act through what a host lends them,
and the kernel's own exports (`door`, `meta`, `vault`) need Cloudflare's
bindings. `released` and `cli` read a directory on this machine.

## Space spending

`@yaks/platform/counted-spend` records mail, store bytes, model dollars,
container seconds, realtime and texts through a directory write.
`@yaks/platform/model-spend` reserves and settles a call's cost against the
shared space budget. Its `Ledger` supplies directory reads and transactional
writes. `@yaks/platform/model-accounting` quotes hosted model calls and settles
measured usage. A completed call with no measurement releases its reservation;
its estimate does not count against the budget. A recovered result uses the same
receipt as the original call.

`@yaks/platform/billing` derives plan entitlement and billing terms from
provider subscriptions. `@yaks/platform/plan-billing` opens a plan's checkout,
portal and invoice, applies what a subscription changing does to the plan, and
bills use past it. `@yaks/platform/domain-billing` sells and renews domains.
Both take a `Billing` host (`@yaks/platform/billing-host`): the payment
provider's plans, the directory, the registrar and the signed-in buyer.
`@yaks/platform/payments` chooses the account a gift goes to, keeps live and
test money apart, and opens a sale's checkout. `@yaks/platform/payment-doors`
verifies webhooks through the provider and applies them to billing and selling.
`@yaks/platform/budget-door` reads and updates the space budget using the host's
identity check and directory.

## App Worker configuration

`@yaks/platform/app-worker-config` reads an app's Wrangler configuration,
reports unsupported options, and prepares upload metadata.
`@yaks/platform/app-migrations` computes pending Durable Object migrations and
retains retired classes until their owner confirms deletion.

`@yaks/platform/app-worker-shim` generates and versions the entry module that
provides the scoped `STORE`, `FILES`, and `APP` bindings.

`@yaks/platform/app-worker-grant` issues and verifies the one-minute grants that
scope those bindings to one app store.

`@yaks/platform/app-worker-run` prepares page and command requests, then invokes
the runner supplied by the host. It applies the app-worker deadlines and sends
scoped grants without forwarding the visitor's platform credentials.
