# @yaks/extension

The yaks.app browser extension: the person's Operator beside any page, in
Chrome's side panel. The panel is a frame of yaks.app's Operator chat, signed in
as the person already is on yaks.app, in their own space; every screen in it
(signing in, the space picker, the conversation, voice) is yaks.app's. The
extension's own code is a small bridge between that frame and the tab beside it:
it tells the chat which page the person is on, and answers the Operator's
browser tools from the tab: its address and title, its visible text, what the
person selected, a screenshot, or its links, buttons and fields; and it clicks,
types and navigates there.

## Terms

- The **panel** is the extension's side panel, one per window, following the tab
  active in it. It frames yaks.app's **chat** with the Operator (`./frame`).
- A **glance** is the page beside the chat as a message carries it: its address
  and title, what is selected, where it is scrolled and how big it is, and its
  first headings.
- A **call** is a browser tool's call from the Operator, and an **answer** is
  what the browser sends back with the call's id: text, an image beside it, or
  an error (`./wire`).
- A **site** is a page's origin, `https://example.com`.

## How a call travels

The chat holds a socket to the Operator's store. In the panel, that socket says
it lends the person's browser (`LENDS`), each time it opens. While it is open
the Operator is offered the browser tools, and sends each call down that socket.
The chat hands the call to the panel over postMessage, the panel answers it from
the tab with `chrome.scripting`, and the chat sends the answer back up the
socket. Close the panel and the socket closes, so the Operator uses the browser
only while the panel is open.

A call the Operator answered as the tab would:

````ts
import { equal } from '@yaks/testing'
import { answering, call, callOf } from '@yaks/extension'

let asked = callOf(call('c1', 'browser_text'))!
let page = {
  url: 'https://example.com/',
  title: 'Example',
  text: 'Hello.',
  selection: '',
}
let { answer } = answering(asked, { url: page.url, allowed: true, page })
equal(answer.id, 'c1')
equal(answer.text?.endsWith('```\nHello.\n```'), true)

// A site the person keeps from the extension in Chrome is refused, and says
// where they can allow it.
let kept = answering(asked, { url: page.url, allowed: false }).answer
equal(kept.error?.includes("Chrome's site-access menu"), true)
````

The rest of the core is data and pure functions: the frames on the socket
(`./wire`), the messages between panel and chat (`./frame`), the tools
(`./tools`) and the name Chrome's permission takes for a site.

```ts
import {
  call,
  callOf,
  FRAME,
  heard,
  pattern,
  site,
  TOOLS,
  viewing,
} from '@yaks/extension'
import { equal, ok } from '@yaks/testing'

equal(callOf(call('c1', 'browser_click', { ref: 'e1' })), {
  id: 'c1',
  tool: 'browser_click',
  args: { ref: 'e1' },
})
equal(heard({ name: FRAME, type: 'ready' }), { type: 'ready' })
equal(viewing(null).page, null)
equal(pattern(site('https://example.com/a/b')!), 'https://example.com/*')
ok(TOOLS.some((t) => t.name == 'browser_page'))
```

## Exports

| Import                  | What it offers                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `@yaks/extension`       | everything below except the build                                                                   |
| `@yaks/extension/wire`  | `call`, `answer`, `callOf`, `answerOf`, and `LENDS` and `lendsOf` for a socket that lends           |
| `@yaks/extension/tools` | `TOOLS` and `toolOf`: the browser tools yaks.app declares to the Operator                           |
| `@yaks/extension/frame` | `FRAME`, `heard`, `viewing`, `replied`, `snapped` and `glance`: the messages between panel and chat |
| `@yaks/extension/build` | `build(dir)`: the unpacked extension                                                                |

From `@yaks/extension`:

- `read(doc?, selected?, limit?)` is the `Page` a document shows:
  `{url, title, text, selection}`, and `touch(t, doc?, held?)` lists its
  controls or acts on one.
- `aims`, `named` and `doing` read a step.
- `answering(call, seen)`, `needs(tool)`, `unlent(failed)` and `line(control)`
  decide an answer from what the tab gave.
- `site`, `host` and `pattern` name a site and Chrome's permission for it.
- `ORIGIN` and `chatAt(parent)` are where the panel opens the chat, and
  `signingIn(url)` says whether a tab is still in yaks.app's sign-in.

## Signing in and the space

The panel frames
`https://yaks.app/_operator-panel?parent=<the extension's
origin>`. yaks.app
reads the person's own sign-in cookie, which Chrome sends to a frame in an
extension page on a site the extension may reach, and opens their conversation
in the space they chose in the chat, else their own. Signed out, the frame says
so, and its Sign in button opens yaks.app's sign-in in a tab; the chat opens
again as the person comes back. The chat's head is the space picker and how its
connection stands.

```ts
import { chatAt, heard, signingIn } from '@yaks/extension'
import { equal } from '@yaks/testing'

equal(
  chatAt('chrome-extension://abc'),
  'https://yaks.app/_operator-panel?parent=chrome-extension%3A%2F%2Fabc',
)
// The frame's Sign in button asks the panel to open a tab.
equal(heard({ name: 'yaks:operator-panel', type: 'signin' }), {
  type: 'signin',
})
// The chat opens again once that tab is past the sign-in pages.
equal(
  [
    'https://yaks.app/login/code',
    'about:blank',
    'https://yaks.app/ada',
  ].map(signingIn),
  [true, true, false],
)
```

## Reading a page

`read` runs inside the page: the panel hands it to
`chrome.scripting.executeScript({func: read})`, which sends the function's
source to the tab, so it closes over nothing in its module. It skips scripts,
styles, form fields and hidden elements (the `hidden` attribute,
`aria-hidden="true"`, an inline `display: none` or `visibility: hidden`, and in
a browser whatever `checkVisibility()` says is hidden), collapses whitespace,
puts each block on its own line and keeps a `pre` as it is. The text and the
selection are each cut at 50,000 characters, with a line saying where.

```ts
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { read } from '@yaks/extension'

let { document } = parseHTML(
  '<html><head><title>Notes</title></head><body><h1>Rain</h1>' +
    '<p>falls  on <b>the</b> plain</p><script>track()</script>' +
    '<p hidden>draft</p></body></html>',
)
let page = read(document, 'the plain')
equal([page.title, page.text, page.selection], [
  'Notes',
  'Rain\nfalls on the plain',
  'the plain',
])
```

Every word the page wrote reaches the model between backtick fences longer than
any run of backticks inside it, introduced as written by the site, and nowhere
else.

## Sites

The extension may use every site from its install (`<all_urls>`), so the page
the person is on is the Operator's context without a question, as with other AI
browser extensions. Consent is Chrome's own: the person can keep a site from the
extension in Chrome's site-access menu. On such a site Chrome won't say the
tab's address, the chat is told of no page, and a call is refused with where to
allow it, while Chrome's own request to use the site shows on the toolbar button
(`chrome.permissions.addHostAccessRequest`). Nothing keeps a copy of Chrome's
answer.

## Controlling the tab

`browser_elements` lists the links, buttons and fields on the tab, each named by
a **ref** (`e1`, `e2`, …). `browser_click` and `browser_type` take a ref and the
element's name as it was listed, and `browser_navigate` takes an address. The
name is what the conversation's step shows the person ("Clicked Place order"),
and a name that is no longer the ref's element is refused, so a step names what
it did.

`touch` runs inside the page, as `read` does. The elements a listing named are
held in the extension's isolated world for the page, which the page's scripts
can't see, so a page can't move a ref onto another element.

```ts
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { touch } from '@yaks/extension'

let { document } = parseHTML(
  '<body><form><input aria-label="To"><button>Send</button></form></body>',
)
let held = {}
let { controls } = touch({ op: 'list' }, document, held)
equal(controls.map((c) => [c.ref, c.role, c.name, !!c.submits]), [
  ['e1', 'textbox', 'To', false],
  ['e2', 'button', 'Send', true],
])
```

Whether to take a step is the Operator's, as everywhere: it does what the person
asked ("order it" places the order), and asks them in the conversation first
about a step that can't be undone and that they didn't ask for.

## Voice

The chat's Voice button talks to the Operator while the person browses, and the
call goes on as they move between tabs. Chrome asks for the microphone only on a
page in a tab, never in a side panel, so the first time, the chat asks the panel
to open `mic.html`, which asks once for the extension and closes.

The frame's request is one message, which the panel answers by opening that tab:

```ts
import { FRAME, heard } from '@yaks/extension'
import { equal } from '@yaks/testing'

equal(heard({ name: FRAME, type: 'microphone' }), { type: 'microphone' })
// A message that is not the frame's is ignored.
equal(heard({ type: 'microphone' }), null)
```

Hearing the person takes Chrome's microphone prompt and the call itself runs in
yaks.app's frame, so neither is part of this package's examples.

## Building

```sh
deno run -A packages/extension/build.ts <outdir>
```

copies `manifest.json`, `panel.html`, `panel.css`, `mic.html` and `mic.css`,
bundles `background.js`, `panel.js` and `mic.js` with esbuild, and draws
`icon16.png` to `icon128.png` from yaks.app's mark (`MARK`, the picture its
favicon and app icons come from). Load the directory at `chrome://extensions`
with Developer mode on, through **Load unpacked**.

The same build from code. It does not run as an example, since esbuild starts a
process of its own and the build writes files:

```ts ignore
import { build } from '@yaks/extension/build'

let wrote = await build('/tmp/yaks-extension')
console.log(wrote) // manifest.json, panel.js, icon16.png, …
```

The manifest asks for `scripting` and `sidePanel`, and may reach every site.

## Limits

- Chrome only (133 and later): the bridge uses `chrome.*`, and the side panel is
  Chrome's.
- It uses the top frame of the active tab in the panel's window; frames inside
  the page and shadow roots are neither read nor touched, and `read` skips form
  fields, which `browser_elements` lists.
- A click is the element's `click()`, and typing sets its value and sends
  `input` and `change` events; a page that only listens for trusted key presses
  or pointer events may not respond.
