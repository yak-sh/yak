# @yaks/serving

Answers a request for a hosted app: which of its files answers, what is woven
into its page, what a cache may keep of the answer, and the scripts every hosted
page carries. A host lends it the bytes, the directory's reading of an address
and the cache; yaks.app is one host, and `yak release serve` another. The words,
names and addresses it reads are [@yaks/platform](../platform/README.md)'s,
which does not import it.

It also keeps the files of a space's Operator in the space's bucket
(`space-attachments`), answers one to a page (`space-file`) and an app's page as
an agent asked for it (`agent-page`), and names yaks.app's pages and controls in
the timings it takes (`interaction`, `interaction-browser`).

## Which stack answers

- `gateway`: what every request to a meta-stack passes: the address it is routed
  by, space isolation, one catch that reports a failure and lets a deliberate
  refusal through, and the session and transport headers its answer leaves with.
  Its host lends its pages, its sessions and what a look may read (`Gate`)
- `hostnames`: what the hostname a request arrived at means: the addresses the
  platform owns, a sign-in handed to a person's own domain, and that domain
  carried to the space or app it opens. Its host lends the directory's read of a
  domain and the provider's word on one still being set up (`Hostnames`)
- `routes`: the routes facet: a meta-stack's apps at `/<app>/` on its own host.
  It finds the `app` entity by its slug and asks the children loan
  ([@yaks/host](../host/README.md#child-stacks)) for its door, telling the child
  its mount and who is asking, never the credential. The person the config names
  is the apps' owner; anyone else is a stranger, and a path no app is at passes
  to the next route. In a child stack lent a release it answers that app's files
  and worker (`worker-routes`), and names its callers as the parent vouched
  them. A config with neither gets no route
- `join`: offering Join to somebody an app's own data lists, and writing their
  grant when they press it. Its host lends the app's store, its declaration and
  how the space's Operator is told (`JoinHost`)
- `answers`: `moved`, a permanent redirect, and `carrying`, the headers an
  error's answer tells its page
- `web-page`: the @yaks/web page mounted over one store, an app's or an
  Operator's: `webPage` draws it, `webAsset` and `dataAsset` serve its files,
  and it takes the built files and the deploy's version from its host.

## Which file answers

- `ladder`: what an address under a space answers, decided rung by rung, the
  first rung that answers winning
- `files`: which of an app's files answers a request:
  `resolve(path, load, notFound)` (a folder's index.html, `/about` as
  about.html, Cloudflare's `assets.not_found_handling`, `nearest`), `rootOf` and
  `servedAt` for the folder `assets.directory` serves, `inside` and `seedy`, the
  app's inside no address answers, `decoded`, a request path read safely, and
  `serving`, what serving honors of a wrangler config
- `file-redirects`: an app's `_redirects` file
- `home-globs`, `home-router`: which paths a space's home app sees first
- `app-file`, `release-file`, `release-asset`, `asset-response`: one release
  file, read and answered
- `file-reads`: an app's files, uploads and kept objects read by address through
  the host's cache, or from its bucket: `fileBytes`, `fileText`, `blobBytes`,
  `keptBytes`, and `warm`, which fills the cache for a new release
- `app-uploads`: an app's uploads kept and answered, `./api/blob` included, over
  @yaks/blob's write half; its host lends what a release declares and what room
  the space has
- `page-token`: the token a sandboxed app's page asks with in place of a cookie
- `app-warm`: an app's store and worker started before a person opens it
- `upload-permission`: whether an app's rows still name an upload's bytes, asked
  of its store through the children loan, and `fetch`, the files door whole
- `release-reads`: what an isolate keeps of the releases it served
- `app-pages`: an app's pages and files answered from its release or its worker,
  over a host that lends the page for an empty address, the packer, and the
  stale check and remake.
- `app-release`, `app-icons` and `page-corner`: what a release holds, an app's
  icon and manifest, and what a page wears for the person it is served to.
- `app-access`: which app an address opens and who may open it, over a host that
  lends its directory, its sessions and the grants its workers and agents hold.
- `provider-names` and `app-providers`: the model providers a host's configs
  name, and their calls on the platform's keys or an app's own connections
- `store-models` and `app-inference`: the models an app's store runs, and those
  calls handed to a hosted executor, charged to the app's space
- `app-serving`: an app served at its address, over a host that lends its own
  pages, its apps' workers and the doors under `/api/`.
- `app-doors`: every door under an app's `/api/` before its store's, and who may
  ask each, over a host that lends the features behind them.
- `release-doors`: the doors under `/api/` that answer from an app's release:
  its files by address, splash images, which release is live, and a member's
  files drafted or published.
- `app-forms`: an app's form door, `./api/form/`, answered in its store, and
  which files a form takes.
- `app-line`: an app's `./api/line`, the number it texts from.
- `app-rtc`: an app's voice rooms door, `./api/rtc/`: who may open a call, what
  it costs the space, and the close of a call whose lease lapsed, over a host
  that lends its directory, stores and spend ledger. The calls to Cloudflare
  Realtime are @yaks/rtc's.
- `speech-account`: what a host hears and speaks through: which providers' keys
  it holds, a space's own key where it has one, the balance below which speech
  pauses, and each space charged, over a host that lends its keys, spend ledger,
  directory, stores and connections (`SpeechHost`). An Operator's calls speak
  through it too. The providers are @yaks/speech's
- `app-speech`: an app's `./api/speech/` doors: speak, hear, voices, design and
  voice
- `app-listen`: `./api/speech/listen`, a page's microphone heard as it is spoken
- `app-hearing`: a recording the app keeps, heard whole in its store
- `api-answers`: what the doors under an app's `/api/` are asked, and their
  refusals.
- `page-speaks`: the words a page of an older release speaks, from its deploy.
- `store-api`: an app's rows read and written, who is asking, its page reports
  and its trash, over a host that lends the store and the other doors.
- `public-files`: the files an app publishes to anyone at its own address, and
  the `/api/public` door that publishes them; its host says what room is left
- `public-site`, `public-site-choice`: a signed-out visitor's page, answered
  without the kernel
- `files-routes`: in an app's child stack, the release's files at its own
  addresses by `./files`' rules, read through the `file` its host lends
  (`Lent.file`), its pages dressed by `./woven` with their base and the
  tracker's page reporter, whose `./api/report` it answers, and, where the host
  lends `modules` (`Lent.modules`), with the import map and preloads of the
  release's modules, each script beside its own path as `.js` with `?v=` and
  each package module at `/__m/`; a host that lends no `file` gets no route
- `worker-routes`: in an app's child stack, a release's files with its own
  worker asked ahead of them

`@yaks/serving/asset-url` resolves a release's static references under its
mount. `assetUrl` and `assetMaps` produce versioned addresses for assets and
imports, `apiOut` redirects module requests back to the app's API, and `unfound`
follows page and module references using a supplied file reader.

```ts
import { resolve } from '@yaks/serving/files'
import { equal } from '@yaks/testing'

let held = new Set(['/docs/index.html'])
let load = (path: string) =>
  Promise.resolve(held.has(path) ? { body: null, headers: {} } : null)
equal(await resolve('/docs', load), { to: 'docs/' })
```

## What is woven into a page

- `woven`: what a host weaves into an app's page as it serves it: `based`, its
  `<base href>` at its own folder (`baseOf`); `pinned`, the home-screen tags it
  did not write, in its colours, and `manifesting`, the manifest they link;
  `inline` and `tagged`, yaks.app's scripts inline, and `admitted`, a page's own
  policy given their hashes; `badgeOf` and `badged`, what the badge on a free
  space's page opens
- `hosted-page`: `weavePage`, an app's page as it is served
- `page-script`: the scripts an app's page carries
- `page-copy`, `partials`, `page-links`, `preview-html`: an app's copy, shared
  HTML, links and link preview filled into its pages
- `install-icons`, `install-browser`, `splash`, `hold`: the home-screen icons
  and splash of an installed app, and what holds a page's first paint
- `page-storage`: what a sandboxed page keeps for its person
- `page-report`: the doors a platform page posts its breaks and interactions to
- `artwork-effects`: the effects that draw a released app's missing icon and its
  splash images
- `installed-icons`: an installed app's manifest and icons answered, drawn from
  its release's artwork by the host's picture codec
- `page-packs`: the packs of a built state's pages, made beside its files
- `edit-mode`, `edit-note`, `screen-answer`, `framed-draft`: what a page runs
  for a member editing it, and for the Operator's screen calls
- `app-style-guide`, `still`, `drawing`: an app's style guide, a page as one
  self-contained document, and which drawing of a page a file holds

## What a cache may keep

- `kept`: what a shared cache may keep of a hosted app, under which address and
  for how long: an app's bytes at Files (`fileAt`, `blobAt`, `keptAt`,
  `servableAt`, `packageAt`, `immutable`, `browserImmutable`), the gateway's
  answer as it leaves (`sealed`) and a deploy's public pages (`publicPage`); an
  app's pages at Site (`keepable`, `keep`, `kept`, `passed`, `pageAt`,
  `visitor`, `personal`, `shareable`, `fixed`, `opens`, `SHORT`, `KEPT`,
  `UNKEPT`, the headers between them and their purge tags `appTag`, `spaceTag`,
  `hostTag`, `cardTag`, `SITE_TAG`); the apex's listings (`listingAt`,
  `stranger`, `FRESH`)
- `kept-page`: asking Site for a kept page or listing, and turning what its
  cache holds into a visitor's answer
- `page-cache`: the gateway's half of a kept page: asking Site first, counting
  the view and use it owes, and saying what is never kept; its host lends the
  count
- `site-validation`: what a cache revalidates a page by (`validateListing`,
  `etagged`, `pictured`), and an answer it may not keep (`unshared`)
- `regional-route`: the directory's route, read near the visitor
- `./front`: `serve(req, env, ctx)` answers what Site's cache holds and forwards
  everything else to the kernel. It opens no graph and holds no secret, so what
  it imports must stay small. `./kept-page` asks Site for a kept page or
  listing, `./view-point` writes the page view as an analytics point, and
  `./site-data` clears an origin's storage when its address changes spaces.

## Calls out

An app's worker and a linked machine reach outside services through the host.

- `./outbound`: `outbounds(host)` makes an app's calls to outside services over
  the directory and connections its host lends: the two ways in (a Worker's own
  fetch, a page's `./api/fetch`) and the one way out, through @yaks/egress.
- `./app-outbound`: the kernel's side of a request an app's worker makes.
- `./machine-link`: the door a machine linked to a space calls out through.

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
import { reloadLevel } from '@yaks/serving/release'
import { equal } from '@yaks/testing'

let text = { properties: { text: { type: 'string' } } } as const
let was = { files: 'a', vocab: { $defs: { note: text } } }

equal(reloadLevel(was, was), undefined)
equal(reloadLevel(was, { ...was, files: 'b' }), 'optional')
equal(reloadLevel(was, { files: 'b', vocab: {} }), 'required')
```
