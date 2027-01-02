# @yaks/browser

`@yaks/browser` controls an isolated browser through a narrow action interface,
under a policy for one website. The host supplies the browser, the credentials
and a clock. It also visits a page and answers what it showed
([Visits](#visits)) and runs a browser signed in for a space
([Managed browser](#managed-browser)).

## Terms

A **site** is data describing one website the browser may use: its origin, its
pages, its sign-in form and the page that shows it is signed in. A **driver** is
the code that operates a real browser for one site. A **run** is one browser
under control: it serializes work on a driver, and it is in one **mode**:
`agent`, `signing-in`, `challenge` (waiting for a code), `person` or `closed`. A
**viewer** is a person's connection watching a run, who may take control of it.
A **browser session** is one browser a backend has allocated, from `acquire` to
`release`.

## Site policy

`siteOf` from `@yaks/browser/site` reads a site given as JSON, so a person
enrolls a website without code, and throws `SiteRefused` for one that cannot be
enrolled. A site names its pages (`*` stands for one path segment), its login
form's selectors, a challenge step where an emailed or texted code is typed, and
the page and session cookies that show it is signed in (`*` keeps every secure
cookie of its host or a parent domain). `requestAllowed` decides each request
the browser makes.

A site is only read, apart from its sign-in, unless it names more. The policy
holds while a person has control too:

- `writes` are the requests that change something, `METHOD https://host/path`.
- `dependencies` are the other origins its pages load from. A WebSocket is held
  to these hosts alone, by the browser session, and not to `writes`.
- `frames` are the origins it may show in a frame, such as a captcha's.
- `returns` are addresses it sends a person back to, such as an OAuth client's
  callback. The browser doesn't open one; the next observation's `returned` is
  its full address.
- A page ending in `?*` opens with any query.

`credentialHosts` lists the hosts the sign-in sends the credential to, which a
host compares with those the credential may go to.

```ts
import { equal, throws } from '@yaks/testing'
import { listed, requestAllowed, siteOf } from '@yaks/browser/site'

let site = siteOf({
  origin: 'https://shop.example',
  pages: ['/orders', '/orders/*'],
  signedIn: { path: '/orders', marker: 'h1', cookies: ['session'] },
})
equal(listed(site, '/orders/17'), true)
let get = (url: string) => requestAllowed(site, url, 'GET', true, true)
equal(get('https://shop.example/orders/17'), true)
equal(get('https://elsewhere.example/orders'), false)

let cancel = 'https://shop.example/api/orders/17/cancel'
equal(requestAllowed(site, cancel, 'POST', false, false), false)
let acting = siteOf({
  ...site,
  writes: ['POST https://shop.example/api/orders/*/cancel'],
})
equal(requestAllowed(acting, cancel, 'POST', false, false), true)

await throws(() => siteOf({ origin: 'http://shop.example' }))
```

## Runs

`browserRun(driver, options)` pauses agent input and observations while the run
is signing in or a person has control. An action while paused throws
`BrowserPaused`; an operation that fails in a way the driver cannot recover from
closes the run and throws `BrowserActionError`.

```ts
import { equal, ok, throws } from '@yaks/testing'
import { BrowserPaused, browserRun, type Driver } from '@yaks/browser'

let observed = { text: 'Welcome', targets: [], tabs: [], dialog: false }
let driver: Driver = {
  act: async () => observed,
  signIn: async () => 'challenge',
  verify: async (code) => code == '123456' ? 'signed-in' : 'challenge',
  restore: async () => false,
  clean: async () => ({ cookies: [] }),
  input: async () => {},
  watch: async () => async () => {},
  close: async () => {},
}
let run = browserRun(driver, {
  credential: async () => ({ username: 'ada', password: 'secret' }),
  report: () => {},
})

equal((await run.act({ kind: 'observe' })).text, 'Welcome')
equal(await run.signIn(), 'challenge')
let paused = await throws(() => run.act({ kind: 'observe' }))
ok(paused instanceof BrowserPaused)
equal(await run.verify('123456'), 'agent')
await run.close()
equal(run.mode, 'closed')
```

The action `download` returns the file a link on a page targets, fetched by the
page as the signed-in site, or with no link the page itself printed as a PDF.

A viewer joins with `run.join(id, viewer)` and receives the run's status and
frames. `take(id)` gives that viewer control, `input(id, input)` sends a pointer
or key event, and `handBack(id)` returns the run to the agent. After a sign-in
in private, `handBack` succeeds only once the site's signed-in page shows.

## Browser sessions

`openSession(sessions, openBy, clock, options)` from `@yaks/browser/session`
acquires and connects a browser before the deadline `openBy`, replaces a session
that cannot connect once, and releases it on `close`. `withSession` does the
same around one function, for a one-off visit.

```ts
import { equal } from '@yaks/testing'
import { system } from '@yaks/fp'
import { OPEN, withSession } from '@yaks/browser/session'

let calls: string[] = []
let sessions = {
  acquire: async () => 's1',
  connect: async (id: string) => ({ id }),
  release: async (id: string) => {
    calls.push('release ' + id)
  },
}
let got = await withSession(
  sessions,
  system.now() + OPEN,
  system,
  { hold: () => {}, report: () => {} },
  async (browser) => browser.id,
)
equal([got, calls], ['s1', ['release s1']])
```

`@yaks/browser/cloudflare` implements the driver and the sessions with
Cloudflare's Browser Run, using Puppeteer privately. `@yaks/browser/script`
(`scriptBrowser`) wraps that service's `fetch` so a script reaches only the
sessions opened for it. `@yaks/browser/machine` supplies sessions from an
attached machine instead, through the relay in `@yaks/browser/machine-relay` and
the packets in `@yaks/browser/machine-wire`.

## Films

`film` from `@yaks/browser/film` films a page over a DevTools session at an even
frame rate, however slowly the browser draws. It takes over the page's clocks
(film-page.ts): `performance.now`, `Date`, timers, animation frames and CSS
animations move one frame at a time, and each frame is drawn and captured before
the next. An `AudioContext` is rendered offline in the same steps, so its sound
stays in time with the picture. `<audio>` and `<video>` elements and a worker's
own clock are not stepped.

A script is JSON. Times are seconds of the film's time, and keys are
`KeyboardEvent.code`s.

- `ready`: an expression awaited before the film's clock starts.
- `enter`: steps that get into the page, unfilmed.
- `entered`: an expression awaited after them, unfilmed.
- `settle`: seconds that then pass unfilmed; 2 unless named.
- `play`: the filmed steps, each `{"at": 1, "key": "KeyW", "for": 2}` or
  `{"at": 1, "eval": "expression"}`.
- `watch`: an expression `yak admin film --scout` prints beside each frame.

`yak admin film` (@yaks/admin) runs one; packages/admin/films/mossvale.json is
an example.

## Attach a browser machine

The space owner registers the machine with `machine_register`. Generate a
machine-only credential with `openssl rand -hex 32` and keep it in a private
file on the machine. Pass the SHA-256 of the credential text, without the
trailing newline, as `browser_key_hash`. Pass `clis=[]` for a browser-only
machine. Use the full `machine` ID from the tool's structured result. An empty
`browser_key_hash` detaches the browser. Register a fresh hash to rotate the
credential.

The connector needs Deno and a sandboxed Chromium executable. Copy
`machine-connector.ts`, `machine-extension.ts`, `machine-pool.ts` and
`machine-wire.ts` into `/opt/yak-browser` and
`machine-service/yak-browser@.service` into `/etc/systemd/system`.

Register each space separately with a fresh credential. Pick a short instance
name for each registration and create its unprivileged system user and group
(`yak-browser-<instance>`). Keep its credential at
`/etc/yak-browser/<instance>/key` with root-only access. Set
`YAK_BROWSER_ADDRESS` in `/etc/yak-browser/<instance>/machine` to
`wss://yaks.app/api/managed-browser/machine?space=<slug>&machine=<id>`.
Optionally set `YAK_BROWSER_WARM_HOSTS` to the comma-separated hostnames of the
first site's allowlist in that same file. The connector warms the most recently
requested allowlist as capacity permits.

Use a dedicated guest with bounded CPU and memory. The sample nftables
configuration is for a Proxmox guest with IPv4 internet access and a resolver at
`10.10.1.1`. It blocks inbound connections and restricts outbound traffic to
public web addresses and that resolver. Enable nftables, then enable and start
`yak-browser@<instance>.service` for each registration. Each connector dials out
to its space over a separate connection. One that yaks.app refuses waits longer
after each try, up to an hour; restart its service once the registration is
fixed. An idle Chromium starts with a blank profile in that instance's private
runtime directory. Each process and profile is used for one run and discarded
when it closes. Chromium's DevTools protocol travels over a pipe inside the
guest.

A machine run can load an extension. `browser_start` takes `extension`, an https
address of a ZIP of the unpacked build, with `manifest.json` at its root or in
one folder. The address must be reachable from the browser machine, not just
from the caller. The supplied firewall blocks private networks, so a private
file-share URL (such as `shared.yak.sh` on yak.sh's setup) won't work there. The
connector fetches it, unpacks it into the run's profile and starts Chromium with
`--load-extension`. The run's tabs share the extension's context, and
`browser_act` `{kind: 'extension'}` opens its side panel page in a tab (`path`
names another of its pages). Without `connection`, the run signs in to no site:
its web pages are yaks.app's own, the only host it reaches. Pass the full `run`
reference from `browser_start` and the same `space` to `browser_act`. A site
with no `login` opens on its first page, and may leave out `signedIn`.
Cloudflare's browser loads no extensions.

Space Settings lists registered machines and their browser capability. The same
`browser_start` and `browser_act` tools use the registered backend and the same
vault sign-in, site policy and private takeover. Machine runs use the guest's
resources without drawing on the space's browser budget. A machine is used only
while the person who registered it owns the space; otherwise the run opens in
the cloud browser, and `browser_start` says so.

## Visits

A visit is one page opened in a hosted browser, its steps run and what it showed
answered: what `app_preview` renders a draft with and what an agent checks a
live page with.

- `./render`: `render`, `seen` and `browseStream` ask the browser Worker behind
  the `BROWSER` binding for a page. `./visit` is that Worker's side, and what a
  visit and its steps are.
- A draft's link answers 202 with a `Retry-After` while it builds. A preview
  that meets that page, on its first load or when a write reloads the open page,
  starts again from its first step for up to 30 seconds. One still not ready is
  refused, so the holding page is never shown or checked as the app.
- `./visit-wire` frames a visit's answer between the two, `./mockup` serves a
  directory of files as the page under check, and `./testing` has the page
  actions a test's fake browser needs.
- `./preview-audit` checks the page's accessibility with the axe-core bundle the
  Worker lends, and `./preview-fit` whether it fits its window.
- `./checking` tags the address an agent's check opens (`checking`), so what the
  page reports counts apart from a person's visit.
- `./price`: what a browser kept open costs.

## Managed browser

`managedBrowser` (`./managed`) runs one hosted browser for an agent's
conversation. Its host lends it the browser, storage, the person's access and
the spend ledger. It reserves spend a minute at a time, closes after five idle
minutes and bills the time used. `./managed-wire` validates what a page or an
agent sends it.

`managedHost` (`./managed-host`) is that browser on a hosting platform: the
object each connection's browser runs in, the socket a person watches it
through, and the pilot site our own checks sign in to. The host lends it the
directory, sign-ins (@yaks/connections `browser-signins`), sessions and budget
(@yaks/billing `browser-spend`). `./space-machines` picks a space's registered
browser machine and lets a machine attach.

Here the browser and the ledger are stand-ins:

```ts
import { managedBrowser } from '@yaks/browser/managed'
import { extensionSite } from '@yaks/browser/managed-sites'
import { command, type Usage } from '@yaks/browser/managed-wire'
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

`./tools` and `./vocab` are the `browser_*` tools that open and drive a run
signed in for a space. The host lends them one caller's `Browsing`: the space's
enrolled connections and pages, its sign-ins, its browsers and where a download
is kept. `./managed-sites` and `./managed-pilot` say which sites a run may sign
in to, `./managed-identity` the ids a run is kept under, `./saved-sign-in` how a
sign-in is kept between runs, and `./viewer` mounts a person's view of a run.

## Limits

This package does not store credentials or sites: the host's `credential`
function supplies a sign-in, and `remember` keeps the cookies afterwards. It
charges nothing and keeps no budget.
