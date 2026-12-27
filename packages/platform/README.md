# @yaks/platform

What a hosting platform keeps about the apps it serves: spaces, apps, deploys,
hostnames, plans and meters. The package declares those as graph components, and
holds what every package of the host shares: the rules a platform and its
clients read, and what each store composes. A package per feature holds that
feature's pages and tools ([what stays here](#what-stays-here-and-why)).
[`yak release serve`](../release/README.md#local-release-server) serves one
app's release on this machine.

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

`@yaks/platform/aim` describes the `space` and `app` arguments once, for every
declaration that names them.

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

## Shared rules

The kernel and `yak admin` (@yaks/admin) both import these, so neither restates
the other's names. Each is pure. Each name below is `@yaks/platform/<name>`.

### Addresses and requests

- `names`: `PLATFORM`, the platform's own host; `SLUG`, a space's or an app's
  slug; `PLATFORM_STORE`, the store the directory lives in; `LINK` and `INVITE`,
  the sign-in link's and an invitation's paths
- `cookie`: `COOKIE`, the cookie a platform session rides in, and
  `cookieValue(header, name?)`, one cookie out of a `Cookie` header
- `backup`: `fileEntries(host)`, every file of the platform a backup keeps, as
  [@yaks/backup](../backup/README.md) entries: the blob bucket, current
  workbenches and private inference receipts. `leftOut(key)` says what it leaves
  out: source maps, the platform's modules, one-day replies, uploads under way
  and replaced workbench archives. Take them after the stores' entries.
  [Restoring the files](#restoring-the-files) says what a restore leaves out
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

### Versions and installs

- `versions`: an app's kept versions: `Version`, a `deploy` row, and `Switch`, a
  `switched` one; `Files`, a version's paths to the shas of their bytes, pinned
  at `addressed(sha)` (`SHA`, `pins`), and `own`, those among an app's keys that
  somebody wrote (`BUILT`); `releaseId` and `assetPath`, the release a source or
  an asset's address names; `nextVersion`, the number a deploy takes; `changed`,
  `whatChanged` and `same`, one version against another; `deployedOver` and
  `backTo`, what a rollback puts back; `noted`, `recent`, `releases`, `crossed`
  and `indented`, the messages an agent reads (`KEEP`, `RECENT`)
- `installs`: what every door knows of an installed copy: whether anyone may
  have a published app's release files (`offered`), where a copy lands
  (`landing`), the sandbox it can be put in (`sandboxed`, `sandboxing`), its
  wall (`SANDBOX`, `walled`), its page token's places (`tokenOf`, `bearerOf`)
  and its page's storage (`stored`). Publishing, the gallery and the copies
  themselves are [@yaks/gallery](../gallery/README.md), which this package does
  not import

### Plans and what a space is told

- `plans`: what each plan gives a space: `Tier`, `paid` and `tierOf`; its
  ceilings and allowances (`FREE`, `PLUS`, `PRO`, `ceilings`, `allowance`); its
  model and voice `BUDGET` and `STARTER`; and what it costs (`PRICE`, `YEARLY`)
- `plan-words`: what a space is told where its plan stops it (`plans`,
  `connectionsRefused`, `domainsFull`, `sandboxBusy`)
- `space-row`: a space's row made into the space its plan is asked about
  (`meteredOf`)
- `trial-state`: where a trial stands (`trialOf`, `tally`)

What a space has used, and where that leaves it, is @yaks/billing's.

```ts
import { allowance, ceilings, paid, tierOf } from '@yaks/platform/plans'
import { equal } from '@yaks/testing'

equal(paid(tierOf('team', 'plus')), true)
equal(ceilings(null)?.apps, 5)
equal(ceilings('plus')?.apps, null)
equal(allowance('emails', 'plus') > allowance('emails', null), true)
```

## Sealed values

`seal` signs a value for one named use, and `opened` reads it back for that use
alone. A person's session is one such use
([@yaks/identity](../identity/README.md)). A connection's credential is kept by
`@yaks/connections/vault`
([@yaks/connections](../connections/README.md#a-spaces-connections-page)).

```ts
import { opened, seal } from '@yaks/platform/seal'
import { equal } from '@yaks/testing'

let ticket = await seal('invite', { to: 'ada' }, 'secret')
equal(await opened('invite', ticket, 'secret'), { to: 'ada' })
equal(await opened('session', ticket, 'secret'), null)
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
`classificationDoc` (app-vocab.ts) is @yaks/archetype's word kept off the wire.

- `app-vocab`: a hosted store's own words. `./vocab` offers them as `named`, so
  a config takes them by listing them in `words`; one that lists @yaks/platform
  whole does not get them
- `effects`: `notice_post`, where the host lends what notices are sent with
  ([@yaks/mail](../mail/README.md)'s `notices`, `Noticing`)
- `app-letters`: an app store's mail and phone plugins, the `letters` worker
  that can send its letters, texts, chat messages, notices and sign-up letters,
  and what the store says of itself as it rings (`AppAbout`). What the worker is
  lent is [@yaks/store](../store/README.md)'s `app-letters-handed`
- `app-steps`: the builders and stored steps of an app's store, and the `steps`
  worker that has its host run them
- `app-upkeep`: what an app's store owes outside itself that nobody waits on,
  the `upkeep` worker that does it, and the work it asks its host for
  (`AppUpkeep`)
- `directory-row`, `directory-space`, `directory-decisions`: the directory's
  read model, space projection, and seat and landing decisions. `inside(tx)`
  uses the write's transaction and stays synchronous with synchronous storage.
- `access`: `Level`, `Mode`, `MODES`, `writes` and `Personal`, the access words
  a file here reads without [@yaks/member](../member/README.md), which sits
  above this package and re-exports them
- `hosted-children`: the hosted stack configuration for STORE and BUILDER
  namespaces, including the directory object name and the store location hint
- `config`: `appConfig`, what an app's store composes, and `appVersionsConfig`
  with `versions`, the journal a store that keeps versions adds; `THROUGH` and
  the parts every platform store's config shares (`spine`, `provenance`,
  `machine`, `behind`, …)
- `journal-move`: `journalPage`, a page of a store's recorded values become
  versions, which the directory's mover rule takes
- [@yaks/directory](../directory/README.md) owns the directory configuration,
  local adapter and write fences.
- `facets`: `facets`, where each `yak/*` plugin a store config names keeps its
  facets, the one table every host resolves those names through; `beside(own)`,
  that table with a host's own facets added; and `resolved(load)`, a host's
  loader resolving them through it
- `listing`: what a listing carries: `STAMPS`, `KERNEL`, `PLATFORM`, `asking`,
  `listed`, `named`, `listing`; `Id` and `idOf`, a reference as a read hands it
  back and the eid it holds
- `instrument`: `instrumentEid` and `instrumentActor`, a credential's one graph
  identity; `agentEid` and `agentRow`, an agent writing for a person;
  `agentCalled`, what an agent is called
- `seal`: `seal(use, value, secret)` and `opened`, a signed value for one named
  use; `noticeSeals(secret)`, what an app's notice links are sealed with
- `directory-types`: a space and an app as the directory reads them: `Space`,
  `App`, `AppInfo`, `Role`, `Reach`, `Plan`, `Seller`, `Offer`, `Pin`,
  `Gallery`, `Preview`, `Trashed`, `Sowed`, `MailDomain`, `Panes`, `Access`; a
  package that takes a space or an app from its host names it in these

## What stays here, and why

A file stays when several packages of the host read it and none of them can
import another for it. Words, names, addresses, row types and the store
compositions above are the bulk. The rest:

- **A release's files.** @yaks/release writes them; serving, the Store and the
  directory read them, and release depends on all three: `release-index`,
  `release-objects`, `versions`, `fingerprint`, `file-rules`, `css-urls`,
  `bucket`, `asset-bytes`, `answers`, `installs`, `draft-row`.
- **A space as the directory reads it.** Billing, identity, serving and others
  take a space or a directory client from their host, below @yaks/directory:
  `directory-client`, `directory-decisions`, `directory-names`, `directory-row`,
  `directory-space`, `platform-row`, `platform-helpers`, `transfer-types`,
  `eid-filter-types`, `listing`.
- **A space's plan.** `plans`, `comp`, `plan-words`, `space-row` and
  `trial-state` answer what a space may do wherever a limit applies.
- **A caller and their reach.** `caller`, `cookie`, `seal`, `instrument`,
  `bots`, `tool-reach`, `visit-types`, `aim`, `access`, `app-answer`.
- **What a page or a link says of the host.** `link-preview` and `site-assets`,
  read by the signed-in, sign-in, public and served pages.
- **What this host lends a package below it.** `domain-host`, what
  [@yaks/domains](../domains/README.md#a-spaces-domains) is told of plans and
  page addresses.
- `mod` is the package's own entry, `platformDoc`, and `token_legacy` reads the
  signed values `seal` issued before uses were named.

## Limits

This package is yaks.app's platform code, not a deployment server or a billing
system for another host. `@yaks/platform/vocab` is a JSON document with no
runtime calls. The routes and graph facets act through what a host lends them,
and the Store's kernel side is [@yaks/store](../store/README.md)'s.

## Restoring the files

`./backup` leaves out of a restore what was erased after the backup's cut (see
[Erasures](../backup/README.md#erasures)). Four kinds of address name files:

| kind     | id                                                      | leaves out                                                                    |
| -------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `app`    | the app's eid                                           | its files, uploads, releases, declarations, model calls and visitors' uploads |
| `space`  | the space's eid                                         | everything else under the space's handle, and its workbenches                 |
| `upload` | `erasedUpload(app, sha)` from `@yaks/blob/upload-erase` | one upload in one app, with its sizes and posters                             |
| `person` | the person's eid                                        | the uploads of visits no app took over                                        |

A space's erasure also names every app erased with it. An app with no address of
its own had moved to another space, and its files come back. An address that
names nothing in the backup is harmless.

1. `platformFileFilter(directory, exclusions)`: make it from the staged
   directory before its erased rows are purged, since those rows say whose each
   file was.
2. `restoredFiles(entry, filter)`: the files to put back from each entry. Read
   every entry through it. `restoreWorkbench` takes `filter.workbench`.
3. Purge the staged directory (`scrubDirectory`, `@yaks/directory/scrub`) and
   clean its Git histories (below). Ask `erasedSecrets` for the vault's rows
   before this, since it reads the rows this removes.
4. `filter.content(held)`: the keys under `sha/` that only erased apps named.
   These files are shared by content, so which ones go is known only after every
   release's index was read. Delete them from the staged bucket before anyone
   can reach it. `held` answers which ones a Git history still needs.

What no filter leaves out:

- **Git histories.** A space's packs (`<handle>/.git/`) and the objects under
  `git/` mix its apps' history, so an app erased from a space that stands is
  still in them. Remove it with `@yaks/git/app-source` and
  `@yaks/git/app-collect`, as erasing it live does.

An app's hosted model calls are in the `model-receipts` bucket under
`inference/apps/<app eid>/` (`callsPrefix`, `@yaks/model/inference-keys`), each
with the artifacts it made. The key alone says whose a call is.

A backup made after an erasure needs no filter. It copies what the bucket holds,
and a pack that lost a file is made again without it. Shared files an erased app
named are copied until the daily sweep deletes them, and the restored
directory's own sweep deletes them again.

## Staging a platform backup

`stagePlatform(copy, target)` (`@yaks/platform/restore`) consumes a verified
backup in inventory order. Obtain `copy` through `recover` (`@yaks/backup`),
which rechecks the exclusion witness and expiry after staging and discards
failed attempts before trying the next night. `stagePlatform` verifies store
addresses against the directory cut, requires both vault entries and both bucket
settlements, filters erased material, and asks the target to scrub rows and
shared files. It answers what the night is missing: stores it lists as not
copied, and named files already gone. A store absent without a listed reason, or
a missing directory or Git store, is refused. It does not publish data, arm
alarms or start effects.

The SQLite-backed target and private namespace importer are documented under
[Platform backup recovery](../directory/README.md#platform-backup-recovery).
