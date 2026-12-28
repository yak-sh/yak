# Hosted apps and platform pages

For a task changing a hosted yaks app, use its space's Operator:

```sh
yak operator_chat --space <space> --as <tunnel-owner> --provider machine-only --say @<task-brief>
```

On the shared box, the tunnel is on Jeff's personal space and its saved
account is `jeff`. The default agent account is for checks. The selected account
needs access to the app's space as well as ownership of the tunnel. Name the app
and give the task's words and feedback. Follow the returned task with
`operator_read` in the same space and under the same account. Keep
`--provider machine-only` when sending follow-ups. The tunnel does not serve the
`checks` account, so for a fixture in `checks` use `--space checks --as checks`
with no `--provider`; its Operator answers on the hosted model.

To start a run on a task a space already holds, no chat is needed:

```sh
yak --host yaks.app --as <tunnel-owner> session spawn <task> --space <space>
```

It runs on the tunnel owner's machine, on the subscription its router picks for
`--tier` (or any `--model` that machine serves), and waits for weekly pace as a
local spawn does. Each request's `using{account}` says which account answered.
Its report goes on the task. `session_spawn` here with
the old id of a task that moved is refused with this command filled in.

- **Serving an app**: `apps.ts` serves its files and `./api/*`; `door.ts` hands
  the store the caller's standing, including its access mode (`x-yak-access`).
  Every HTML page leaving for a browser is woven the platform's inline scripts
  (`page-script.ts`): the reporter, the release listener, and on the free plan
  the "Made with yaks.app" badge (`public/badge.js`). Each is filled with its
  app's copy first (`page-copy.ts`): an element marked `data-copy` shows its
  snippet from the copy.json of the release it came from, or a preview's draft,
  and an app with none is served as written. A platform page's parts are
  `ui-building`'s. Every file a page loads, a file page's or a worker's page's
  and stylesheet's, is pointed at its release (`/api/assets/<release>/…`,
  `immutable`, apps.ts `released`/`kept`); only the page revalidates, and an
  asset loaded at an address it can be asked again at is reported (`mutable`).
- **yaks.app's own pages**: the home page, its variants, pricing, help and the
  legal pages are the `home` app in the `yak` space (apps/home), drawn from
  `site/*.tsx` by `deno task content` and released with `yak admin push`. Site
  asks that app for each page as a custom domain's root is asked (site.ts
  `HOME`, `aim` with the mount `/`), keeps it tagged with the app so a release
  purges it, and answers the Worker's own copy in `public/` where the app has
  none to give. The variant split, the funnel and the front run before Site and
  are unchanged by it. Everyone is served the same kept page; its
  sign-in check (`/login/who?pencil`, site.ts `pencil`) answers the pencil's
  tag for a person who may write the app. Only the app's own page asks for it,
  so a page answered from the Worker's copy has no pencil. The app's page is
  served where its drawing matches the deploy's, a hash of markup and copy keys
  that leaves out the words (@yaks/site `site().page`), so read no word outside a
  draw. The pencil's doors and every open tab's release check are
  the app's own `api/` at the apex's `/home/api/` (site.ts `HOME_API`, the tags'
  `data-yak-api`), since `/api/` there is the apex's. A release check sets no
  cookie (apps.ts `checking`), so it leaves a stranger a stranger at `/login`.
- **A tab's page graph socket**: held by its person's `PageGraph` object
  (@yaks/operator/page-graph-door `pageGraph`), to which the kernel hands the upgrade once it
  has signed the tab in. Cloudflare sheds a stateless invocation held for
  minutes (outcome `loadShed`: 161 of 217 reach sockets in an hour, T-4523),
  so a socket that lives as long as a tab never ends in the kernel. An object
  holding one is billed for its wall time, so it is one per person and deploy,
  not per tab. The deploy is in its name (`holderOf`) because an object holding
  sockets is busy and keeps old code for up to 30 minutes, which refused lines
  a new page watched (T-6182). An object on older code than the kernel's
  declines the socket and the kernel holds it.

- **Drafts**: a change to a live app, a makeover included, is a draft of that
  app, never a new app beside it; a new app is made, not drafted: its first
  version is released at its own address. A draft (a change to a live app, or
  one of Several directions) is handed as its link, `/<app>/~<code>/`: a random code naming a
  directory `preview_link{code, app, space, person, draft, version, screen}`
  row, opened with no sign-in (a TV, another device). It never expires: it ends
  when its row is deleted, by `app_preview` with `revoke: true` or when its
  draft is discarded (preview.ts `issued`, written.ts `discarded`).
- **Previews**: yak-browser (`browser/`), the Worker behind BROWSER, renders a
  draft for app_preview with puppeteer and checks it with axe-core (@yaks/browser/render
  asks it; `capture` in @yaks/browser/visit renders). Its own Worker
  for the same reason as yak-raster. Only a lab session draws WebGL, on the
  CPU: a preview takes one once its page is refused a context, and `yak admin
  browse` always does.

- **The Operator sees everything its person can, never more** (T-3006). The
  owner, verbatim: "the operator should feel closer to omniscient than blind. he
  should be able to see everything possible." Anything a page shows a person (an
  app's files, rows, errors and visits, their Updates, friends, plan, budget,
  domains, connections, selling, what they published and installed, the page
  they're on) the Operator reads through a tool or its turn's context. A new
  page or a new fact on one comes with its way in: a line in a tool that already
  reads that area (app_list, whereabouts_show, `self` reads of its own store),
  never a tool per page. What it can reach is said in tool descriptions; only
  what is current goes in a turn's context.
