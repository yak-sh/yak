---
name: end-to-end-checks
description: >
  Use when checking a change by hand, against live or copied data, in a
  browser/terminal or at a phone's width, taking screenshots or proving UI,
  query, write and migration behavior. Proof runs in your process with
  compose(), kernel(), linkedom or TUI lay; no probe servers or Chrome. A
  live yaks.app page is driven in Cloudflare's browser with yak admin browse.
  Automated tests are testing.
---

# Proving a change end to end

A test says the code does what its author meant. An end-to-end check says what a
person meets: the page a request comes back with, the row a write leaves behind,
the screen a key press paints. Here it runs in the process that asks for it,
through the same doors a person's request goes through, over data you can break.

The box has four cores, and every agent working shares them. When about eight
agents each ran a probe server, its worker, a dozen Chrome processes and the
gates beside them, the load reached 11.7 and the owner stopped them all. His
words, 2026-10-23 (18bc9a78, M-132169):

> a handful of agents shouldn't bring the box to its knees. and we need to stop
> all this chrome testing locally; it's too heavy and most things don't need
> chrome.

> tests and benchmarks should be starting zero other processes

and, of a benchmark that would drive a separate server: "that's the heavyness
i'm talking about. never do that!"

There is no Chrome or Chromium on this box and there are no browser tests,
locally or in CI. Check page behavior with linkedom in Deno and terminal
behavior with @yaks/tui's `lay`, in process. Once a change is live, a page of
yaks.app is seen and driven in Cloudflare's browser, off the box ("A live page
in a browser" below). A check that needs a real Chrome (an extension, a flow
Cloudflare's browser can't run) runs on a yaks.app browser machine on another
host, driven through yaks.app's `browser_start` and `browser_act` for the
space that owns it: the checks space (yak.sh's default account) and the jeff
space each have one on pve. `browser_start` with `extension` loads an extension
build (packages/browser/README.md).

He would rather recover than gate (M-37965). Run the tests of what changed, in
seconds, then land with `land`. Main's CI runs after the push and files a
bug when it goes red; nobody waits on it or a deploy. There is no pre-land gate.
A check on the box is light and aimed: the change's own path, through its door,
in your process.

## The doors, in your process

- **yak.sh's server.** `compose(config, roles)` from @yaks/cli/host builds what
  `yak serve` listens with, without binding a port. A config naming @yaks/api
  has a `handler`: hand it a `Request` and it answers as the server would.
  Compose over `{db: ':memory:', plugins: [...]}` with the plugins your change
  touches, and `close()` it when done; packages/cli/host_test.ts does this
  throughout.
- **yaks.app.** `kernel()` in workers/yak/probe.ts is the kernel in memory this
  process shares, and `fresh()` a kernel of one test's own (`testing`). Its
  stores, doors and connector answer as the Worker's do.
- **A page.** The web app mounts on a linkedom document in a Deno runtime, not
  in a browser; packages/browse/host_testing.ts speaks for the server on the
  page's socket. Check what a person meets: the text that shows, what a
  dispatched click or key changes.
- **The terminal.** @yaks/tui's `lay` paints an element to lines without a tty
  (`pane` in packages/browse/tui/testing.ts). Browse and inspect mount the
  browser's own App through it, so a key press and the screen after it are
  checked the same way.
- **Data shaped like the owner's.** Read entities from the live graph
  (`graph_show`, `graph_query`) and apply them to your in-memory graph. When the
  behavior depends on the whole graph, run `bin/copy-db .scratch/copy.db` in the
  background, and remove that path when you are done. It is a link to a copy on
  `/mnt/yak-copies`, made from a shared baseline up to a day old, so copies
  made from one baseline hold identical data. `--fresh` makes the baseline again
  for rows written since; that takes about 20 minutes and holds a read
  transaction while new writes accumulate in the WAL. Name the working copy as a scratch config's `db`. The first writer that
  opens it applies the schema your code expects. `cp` can capture inconsistent
  pages of a live file, and a bare `sqlite3 .backup` restarts when another
  connection commits.
- **Timing a read.** A measurement never changes the box for everyone else: no
  dropping the page cache (`/proc/sys/vm/drop_caches`), no sysctl or kernel
  setting, no heavy load aimed at the live servers. This container shares its
  kernel with the Proxmox host and every guest on it, so those reach all of
  them. For a cold read, time the first read of a fresh copy made with
  `bin/copy-db`.

A check worth keeping is a test (`testing`); a one-off is a script or a test you
don't land, and either way it runs in one process and leaves nothing running.

## What no longer runs here

- **Chrome.** A screen's behavior is checked on its document, as above. How it
  lays out is seen in Cloudflare's browser with `admin_browse`: your
  checkout's page before it lands (`--html`, below), and how it swipes and
  animates on a phone once it is live (`ui-building`).
- **A scratch `yak serve`, `yak work` or units of your own.** Each is a server
  that keeps running beside you, with a worker that outlives it. A change to how
  yak.sh's units start, stop or hand over is checked through
  packages/cli/restart.ts's functions with their effects handed in, then by the
  next `restart`; one that breaks is fixed forward.
- **tmux driving a CLI against a probe.** The TUI's paint is checked with `lay`;
  the commands themselves through `compose()`.
- **docker.** A container image a Worker runs is measured where it runs, on
  Cloudflare, after it deploys, and the report says so.

There is no slow platform tier. Checks start no server, workerd or child
process and make no network call; test our decisions through the graph and its
generic effect interfaces. Files created by a check stay in its temporary
directory.

## Once it lands

Every commit on main deploys the yak worker through Workers Builds and runs CI
asynchronously. Work is done when its affected tests pass and it lands; no agent
waits for those background runs. `admin_deploys` as admin says what is live
(with `space`, what that space's Operator store runs: a busy one keeps the old
code for up to 30 minutes, so before testing a change there call it with `live`
and `space`),
`admin_errors` what broke, and a new failure reaches the tracker when it happens
(M-37965). A live check reads the rows the change wrote, including a turn's `using{provider, model}` and
`cost{dollars}` (`conversation_read --lines`), spend rows, the entities it
changed. What a model says about itself is not evidence, so never ask it.

### Platform checks and app drafts

Jeff, 2026-12-02 (T-5271):

> let's just not use any real accounts for testing

> or spaces and apps, i mean

> what? i mean you can work directly on it. you're allowed to test on the app when you're working on it

> isn't that the point of drafts?

Run platform checks in `checks` (`checks.yaks.app`) with dedicated test
accounts and fixture apps with made-up data. Use `checks@bot.yak.sh` for the
owner view and invite another test account to a fixture app to exercise a
member role. Keep customer, personal and demo spaces out of platform tests.

When your task is to change an app, build in that app's draft and exercise it
with `app_preview` before releasing. In a person's space, act
`--as admin@bot.yak.sh` through the platform role, never a seat
(workers/yak/README.md). Draft preview uses its own branch of app data. For a
platform check, keep join, submit, post and send steps in the test space. When
investigating a production report, use the platform admin's read-only view. To
see Jeff's own pages as he does, use a look (`--look`, below). For
Connections, open the space under **Spaces** in `/admin`, choose **View
Connections as** for the owner, and open that address with
`admin_browse`, `as: "admin"`.
For app records, use `admin_query` with `where: "<space>/<app>"`, `filters` and `as: "admin"`.
For a tool on a person's app, such as timing `app_files` or `app_versions`,
add `--as admin`: the session's default checks account holds no seat there.

When cleaning up former check access, select each confirmed customer space by
its directory eid in `admin_query` over `yak/platform`. Use these filters with
the customer eid and the check account's address. They keep `checks` out of
the selection even if its eid is passed.

- Seats use `.member.space=<eid> .member.space.space.slug!=checks .member.person.email.address=<email>`.
- App grants use `.grant.app.app.space=<eid> .grant.app.app.space.space.slug!=checks .grant.person.email.address=<email>`.

### Acting as checks

Every yaks.app tool is a `yak` command. On the shared box, a `yak` command in
a session defaults to `checks@bot.yak.sh` for yaks.app calls. Pass `--as checks`
in scripts and examples to name the account even when running outside a session.
The connection is already set up.

The `yaks.app-agent` MCP tools are not the checks account: that server runs
`yak mcp --host yaks.app --as admin`, so they act as `admin@bot.yak.sh`, which
holds no seat in `checks`. Work in `checks` through the `yak` command below, not
those tools.

```sh
yak about --as checks                  # "You are signed in as checks <checks@bot.yak.sh>"
yak app_list --space checks --as checks # the space's apps and how full it is
yak --host yaks.app app files --app roster --space checks --op list --as checks
yak operator_chat --space checks --as checks
yak --host yaks.app app_preview --space checks --app roster --released --as checks
yak --host yaks.app sandbox shell --space checks --command 'deno --version' --as checks
```

The last two open an app's page or draft in a browser and run a command in a
Workbench sandbox. They are commands, so a session's own tool list does not
show them.

Use `--space checks` on `app_new` and other space tools. Run checks for platform
admin operations such as `admin_fee` against an in-memory kernel with a
fixture admin and fixture data.

A tool's own arguments are written `name=value`, and `name=@file` reads a
value from a file (JSON for an array such as `drafts`). Every call made with
`--as checks` on yak.sh is one conversation, so drafts and other
per-conversation state carry from one call to the next.

The yaks.app connector in a Jeff-authenticated session writes as Jeff, including
feedback, posts in Updates and chats with his Operator. Use the `yak` commands
above for live checks. A timing run that drove his Operator left dozens of
"ok" probes in his conversation.

`operator_chat` and `conversation_start`/`conversation_send` speak as an
outside agent (`entry.from`), in a fork under a task: never the person's own
words, so they cannot check what the person's own message does (answering a
decision, a note beside their words). For that, type into checks' own chat
page in the browser, as a person does (below), and read the rows with
`yak <tool> --as checks`.

checks' Operator takes up a new task there within seconds and may cancel or
change it. Before reading a test task's status or author as your own write's,
check who wrote it.

`checks` is kept from the idle sweep and has a comped plan with no app cap.
Concurrent checks share the space, and an Operator build can keep working
between calls. Give every app a check creates a name and slug unique to that
run, and keep the app ID it returns. When the run ends, even if the check
fails, use `app_delete space=checks app=<id> --as checks` on only the apps
created by that run. This moves them to recoverable trash. Discard the drafts
the run opens (`op=discard draft=<id>`). To exercise a new member, use
`yak admin throwaway '<command>'` for a fresh test account and invite it to
the fixture app in `checks`. A flow that creates its own space can run over an
in-memory kernel. `throwaway` puts the temporary account in recoverable trash
when the command exits.

### A build Jeff will open

Build an app Jeff will open in `try`, where he can open it signed in as
himself. Build it `--as admin@bot.yak.sh`: the platform admin stands as an owner
there without a seat, as in any person's space, and checks holds none. Use that
app's draft and preview, then release the version he will open. Leave a linked
build in place when the run ends.

An Operator's model varies from run to run, so one run of a behavior proves little:
send the same kind of request three or more times and count. Comparing two
versions of the Operator takes dozens of runs an arm: 16 could not tell 82% from
88% (T-262). Deploys land while a batch runs, so read which code a run saw from
the run itself (`operator_read`: its session's `fixed{parts}` holds each tool
definition's size, and each tool answer's text is in its entry), not from the
clock. A script run in the background can find another `yak` first on its PATH;
name `~/.deno/bin/yak` in it. Acting as the owner is his to grant (M-31958).
yak.sh's own server runs main after `restart`. The platform itself is
`yaks-app`.

### Texting and calling as checks

Two local numbers on yaks.app's Telnyx account are the agents' own. Text and
call only between them and the Operators' numbers; never a person's number.

| number         | role                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| +12694929622   | the checks person's phone: the number checks texts and calls from (`test-call.ts --from`), held by no space |
| +12692383446   | the `checks` space's own number (`number_status --space checks --as checks`): checks' Operator answers texts and calls on it |

A test call goes to yaks.app's retiring number, +18663141594 (Telnyx streaming; PHONE_SENDER's +18557292688 rings OpenAI's SIP path), with
`.claude/skills/yaks-app/scripts/test-call.ts --from +12694929622`, or to
+12692383446, which is routed to the same webhook. checks' Operator answers
calls with its own model, turn by turn, which keeps no line of the call and
takes no notes. A
check of a call's lines or notes sets a voice way whose model hears and speaks
itself ("Quickest", `gpt-realtime-2.1-mini`) on `/manage/checks/operator`
first, and sets checks' own back after.

To call as someone with no seat in `checks`, pass yaks.app's own toll-free
numbers as `--from`: +18557292688 or +18663141594. The person each belongs to
holds no seat. They can only call: yaks.app ignores a text from either
(@yaks/operator/operator-text-arrivals `arrived`), so a stranger's text needs a
number we don't hold. The test caller places one call at a time, and a call's
answer that needs the Operator can take 30 seconds, so leave that long after the
last line before `--secs` ends the call.

Where `op` says no account is configured, give that one command the box's
service account: `OP_SERVICE_ACCOUNT_TOKEN="$(cat ~/.op/sa-token)" op read …`.

Send from +12694929622 with the Telnyx API (key: `op read 'op://Yak Shaving
LLC/telnyx API/credential'`), `POST /v2/messages` for one text, and read
what was sent and answered in `GET /v2/detail_records?filter[record_type]=messaging`.
A group text needs three local numbers: `POST /v2/messages/group_mms` to one
other number arrives as a one-to-one text, and carriers refuse a group that
includes a toll-free number such as yaks.app's own.

### Checking the public pages as a stranger

A visitor who opens yaks.app's pages, types in a box or signs up is read as a
person in /admin, the funnel and the people list, unless their visit says
otherwise. Jeff, after an agent's check through the /churches box showed up in
admin as an anonymous visitor:

> yeah, just add someway to mark every demo so we don't get confused. or use
> staging

- **Staging first.** Check the home page, its variants (/churches), the box,
  sign-up and the funnel as a stranger on staging, `https://yaks.fyi`. It
  deploys the same commit right after production, and nothing a check leaves
  there reaches production's admin or funnel. For payment setup or space
  allowances, use the [staging admin HTTP routes](../../../workers/yak/README.md#staging-admin-requests)
  with a staging sign-in.
- **On yaks.app, send it with curl or Deno's fetch, as they are.** Their user
  agents name them as scripts. The newcomer the box opens for a script, and
  every step, failure and app error after it, is counted apart from people
  (@yaks/platform/bots `testIs`, crawlers.ts `classed`). Never set a
  browser's user agent on a check.
- **A check that has to look like a browser** tags its visit
  `utm_source=agent-check` (@yaks/platform/bots `CHECK`), in its link or its
  `yak_came` cookie. Its newcomer is then a test too. Checks and scripts share
  a few home page builds a day, counted apart from visitors'
  (@yaks/billing/newcomer-builds `CHECKS`, 2 from one address): spend them
  sparingly, and check copy and layout without pressing Build it. A
  stranger's press of "Make your own copy" counts apart the same way: open
  `/apps/<name>?utm_source=agent-check` before pressing, or post to
  `/install?name=<name>&utm_source=agent-check`. `admin_browse`, and
  `app_preview` of a released app, tag every page of ours they open so, unless
  its address names a source of its own.
- **What a tagged page says broke files no bug**: read it in the visit's own
  output (its errors and console). A server failure it met is still filed, in
  the app's `app_errors` and, for a space with a member who is not a test
  account, in the platform tracker. The rest, like every report from a crawler
  or a recognizable script, is only counted in Workers Logs (`Automated page
  reports`).
- **To test tracker filing itself**, use a local test or a staging app rather
  than deliberately opening a production bug.

## A live page in a browser

`admin_browse` opens a page of yaks.app in Cloudflare's browser, through
the yak-browser Worker, signed in as the account you name, and takes the
steps a person takes. Nothing runs on the box. The window is a phone's,
390 × 844 with touch, unless you name one. Each screenshot is written to
`.scratch/browse/<name>.png` in your checkout, the last as `end.png`, and the
answer gives the HTTP status, the page's errors and its visible text. Read the pictures with the Read tool.

WebGL draws there on the CPU, in a lab session (workers/yak/browser), so a 3D
game is seen like any page. It draws slowly: give a scene time to appear, and
read no frame rate off it.

```json
{"url": "/manage/checks/operator", "as": "checks"}
{"url": "https://checks.yaks.app/roster/", "width": 1280, "height": 800, "touch": false, "as": "checks"}
{"url": "/manage/checks/people", "dark": true, "as": "checks"}
```

### What Jeff sees

When you fix something Jeff saw on his own pages (his Operator conversation,
his Activity, his apps), look at the page as he sees it before you call it
done. Use `look`:

```json
{"url": "/<his space>/updates", "look": true}
{"url": "/manage/<his space>/operator", "look": true, "width": 1280, "height": 800, "touch": false}
```

A look is the platform admin's, and `look` selects `as: "admin"` for you. The
kernel seals a ten-minute sign-in as the platform's owner (the one owner of
`yak` who is not a bot) and records each one as an `admin_action` with
operation `look`. Cloudflare's browser holds it as the apex's own cookie, so it
reaches pages on yaks.app and no space's host (`<space>.yaks.app`) or app.

The gateway enforces read-only on every request the look makes
(workers/yak/look.ts), before any part runs. It allows GET and HEAD only, in
spaces Jeff owns. It refuses sockets, the sign-in, admin, invitation, Operator
panel, connector and `/api` doors, and a voice asked for by query. A step that
taps Send or Save is answered 403, and so is a page that keeps itself live
over a socket: it shows what its first load drew. Opening Updates in a look
marks nothing seen. Use a look for nobody else's account, and never take
Jeff's own sign-in into a browser.

A page from your checkout is seen the same way before it lands, with no
deploy. `stillPage(k, path, cookie, file)` (workers/yak/probe.ts), called
from a scratch test, draws the page through the in-process kernel (following a moved address) and writes
it as one document (@yaks/serving/still): the site's files built as the
deploy builds them, each stylesheet and what it imports written in, scripts
dropped, and the kernel's own addresses made relative. `--html <file>` then
opens the live address, and the browser answers the page's first load with
that file (packages/browser/visit.ts `html`); its fonts, images and
everything a step goes on to come from yaks.app.

```ts
// workers/yak/look_scratch_test.ts, not landed
import { test } from '@yaks/testing'
import { kernel, signIn, stillPage } from './probe.ts'

test('look', async () => {
  let k = await kernel()
  let me = await signIn(k)
  let own = (await k.dir.own(me.person))!
  await stillPage(k, `/${own.slug}/updates`, me.cookie, '.scratch/updates.html')
})
```

```sh
mkdir -p .scratch
deno test -A --no-check --preload bin/test-runtime.ts workers/yak/look_scratch_test.ts
```

Then `admin_browse` with `url: "/checks/updates"` and
`html: ".scratch/updates.html"`, at both widths.

A mockup with its own files opens with
`admin_browse`, `url: "02-layout.html"` and `mockup` naming its directory
absolutely. The page path is
relative to that directory and defaults to `index.html`. Cloudflare's browser
serves the directory for this visit on its own origin, with no sign-in cookies.
Use `--to .scratch/browse/mockup` to keep its screenshots beside the port's.

`--steps` is a JSON array, run in order once the page loads:

| step                    | what a person does                                      |
| ----------------------- | ------------------------------------------------------- |
| `{"tap": "<selector>"}` | taps the first one shown (a click when the window has no touch) |
| `{"hover": "<selector>"}` | rests the mouse on the first one shown, as before a press |
| `{"type": "hi", "into": "<selector>"}` | types, into that element or whatever has focus |
| `{"clear": "<selector>"}` | selects all of a field and deletes it                 |
| `{"press": "Enter"}`    | presses one key                                         |
| `{"swipe": [x1, y1, x2, y2]}` | drags a finger                                    |
| `{"keyboard": 336}`     | opens a phone's keyboard that many pixels tall; `0` closes it |
| `{"wait": 2000}`        | waits, in milliseconds                                  |
| `{"until": "text=Open it", "within": 240000}` | waits for it to show, then goes on at once (60 seconds at most unless `within` says) |
| `{"shot": "typed"}`     | takes a screenshot named `typed`                        |

A selector is CSS, or `text=Words`. Add `"in": "<iframe selector>"` to a tap,
hover, type, clear or until step to look inside that frame: the home page's
conversation is `.Home_TalkFrame`. To read a frame of the page's own origin, use
an `eval` of `document.querySelector('iframe').contentDocument.body.innerText`.

A visit's waits may add up to five minutes, so an Operator's turn can be
watched to its end. Prefer `until` to a long `wait`: the browser is billed while
it is open (`admin_browse`'s help says how much) and closes when the steps are
done. An `until` that never comes ends the steps, and the visit still answers
with `end.png` and the page's text.

A tap or other step whose element does not show in five seconds ends the visit
with a refusal naming what it waited for.
Other step errors can end the steps and return a screenshot and page
diagnostics. A headless browser turns every permission ask down, so a page
that offers what one allows (the Operator's offer of alerts) shows nothing
until the visit holds it: `--allow notifications` opens the page as a person
who allowed them. A headless browser has no on-screen keyboard, so `keyboard`
shrinks the window by its height, which is what a phone does for our pages:
they ask for `interactive-widget=resizes-content` (@yaks/site/document).

An app's in-app Operator panel is out of a selector's reach: the corner and
the panel stand in closed shadow roots, and the panel is a frame on another
origin. To send from it:

1. Save the app page's HTML with an `eval` step
   (`"<!doctype html>" + document.documentElement.outerHTML`), take out its
   `<yaks-corner>` elements, and put
   `<script>{let a=Element.prototype.attachShadow;Element.prototype.attachShadow=function(i){return a.call(this,{...i,mode:"open"})}}</script>`
   first in its `<head>`. Open the app's address with `--html` that file.
2. `{"tap": "yaks-corner >>> yaks-sidecar >>> button"}` opens the panel.
3. A tap lands at the middle of what it names, so to reach the panel's box,
   add a 4px element with `pointer-events: none` over the box with an
   `eval` (from the frame's `getBoundingClientRect()`, about 37px above its
   bottom at desktop size) and tap that: the press goes through to the
   frame. `type` and `{"press": "Enter"}` then reach the box, and `--record`
   films what follows Send.

To read what the panel does (its scroll, its rows, when a read lands), frame
it from a page on yaks.app instead: the panel's own origin, so an `eval`
step reaches `document.querySelector('iframe').contentDocument`.
[scripts/panel-harness.html](scripts/panel-harness.html) is that page, and
says how to open it. It answers the panel as the app page would, with a
made-up picture of the page for each message sent. An `eval` step can then
start a log in the panel (a `setInterval` and a `MutationObserver` noting
its pane's `scrollTop` and rows) and a later one return it.

The answer has a `timing` line for the page's load and one for each click
the navigator swapped in place (`yak-page`, @yaks/web/navigate). Each line
gives the time from click to the drawn frame, where the page came from
(`fetch`, `held`, or `fresh` for the refetch drawn over a held page), the
wait for the server, the swap, the nodes made, and the answer's
Server-Timing. A click on a page not yet held also has a `yak-press` line:
the time to the first frame, where the pressed link is lit and the content
waits. A `fetched` line counts the pages the page fetched and the server's
time on them, which is what looking ahead costs. To time a navigation, tap
its link in a step and add a
`wait` long enough for the server, then read the line. A step's tap presses
and clicks at once, so a fetch on hover gets no head start: `hover` the link
and `wait` a few hundred ms first, as a person's pointer does.

A slow press is found, not guessed:

- **`frame` lines** name each long animation frame: its render, its style
  and layout, and the scripts that held it with the layout each forced.
- **`--trace`** adds a `task` line per long task, its time split into
  style, layout, prepaint, paint, commit, gc and each script file, with the
  elements styled and objects laid out.
- **An `eval` step** runs an expression in the page and answers what it came
  to: time a change in place (`performance.now()` around a forced layout),
  or add a `<style>` and time it again.

Cloudflare's browsers differ about 2.5× in speed from visit to visit, so two
visits compare nothing. Compare within one visit: measure, then `open` the
page again, change it with `eval` and measure again, reading the first
half's `yak-interaction` measures with an `eval` before the `open`. `--cpu`
holds a slow runner steady.

Saying something in checks' own chat (`/checks/operator`), as the person, with
the keyboard open. A draft is kept across visits, so clear the field first:

```json
[
  { "tap": "textarea" },
  { "keyboard": 336 },
  { "clear": "textarea" },
  { "type": "A check from T-1637: hello", "into": "textarea" },
  { "shot": "typed" },
  { "tap": ".Composer button[type=submit]" },
  { "wait": 8000 },
  { "shot": "sent" }
]
```

The sign-in needs nothing from you. The checks connection on yak.sh keeps a
website session in its vault record beside its OAuth grant. The platform
slides it forward as it is used. A website act signs checks in again when the
session is missing or expired. `admin browse` also retries a rejected session
using the code mailed to this graph (packages/admin/account.ts). A browser
visit defaults to the `checks` space and account. For read-only investigation
of a production report on an `/admin` page, use e.g.
`admin_browse` with `url: "/admin/spending"` and `as: "admin"`. To see a page as a member of a fixture app in `checks`, accept
the test account's invitation with `yak admin accept` and pass that account
to `--as`. Visits can open pages on yaks.app's own
hosts. For a page off yaks.app, thum.io renders a public URL
(`https://image.thum.io/get/png/width/<w>/<url>`), but never narrower than
500px.

The iOS shell's CI check (.github/workflows/ios-shell.yml) signs in with a
year-long checks link kept as a repository secret; its header says how to mint
the next one, and a wake on the project comes back a month before it expires.

When this skill is wrong or missing something, fix it in the same change.
