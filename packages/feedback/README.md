# @yaks/feedback

The feedback tool sends feature requests and bug reports from yak and yaks.app
to the platform's support team. The hosted workflow opens, reads and extends
threads in the platform's support store.

## Terms

A **thread** is one support conversation in the platform's support store: the
sender's opening words and the messages that follow, named by a thread ID. A
**private receipt** is a string beginning `yak_feedback_` that lets a signed-out
sender read and add to their own thread.

A page sends two things beside the sender's words. The **trail** is the list of
recent steps the page recorded, with secrets removed. The **screenshot** is a
JPEG of the visible page.

A **host** is the program that stores threads and answers the tool: yaks.app, or
yak's side of the connection to it. It implements **Support**, the interface
through which the workflow reads and writes threads, checks credentials and
limits, and words its reply. On yaks.app a space's **Operator** is the agent
that answers for the space's apps.

## Threads in the platform's store

`@yaks/feedback/support` makes a thread's rows and the letters it owes, and is
the door to them: `open`, `say`, `adding`, `answer`, `read` and `listed`.
`opens` decides who may read one. The host lends its directory, whether the
caller is its admin, and the release it runs.

## The thread workflow

`submit(support, args)` from `@yaks/feedback/hosted` opens a thread (`text`),
reads one (`thread`) or adds to one (both). Each host supplies `Support`. This
one keeps threads in memory:

```ts
import { equal } from '@yaks/testing'
import { RECEIPT, submit, type Support } from '@yaks/feedback/hosted'

type Thread = { eid: string; person: string | null; words: string[] }
let threads = new Map<string, Thread>()
let support: Support<Thread> = {
  signedIn: false,
  login: 'https://yaks.app/login',
  email: 'help@example.com',
  receipt: {
    seal: async (eid) => RECEIPT + eid,
    open: async (receipt) => receipt.slice(RECEIPT.length),
  },
  page: true,
  read: async (eid) => threads.get(eid) ?? null,
  opens: async () => false,
  open: async (words) => {
    let thread = { eid: 't1', person: null, words: [words] }
    threads.set(thread.eid, thread)
    return { thread, where: '' }
  },
  add: async (thread, words) => (thread.words.push(words), thread),
  recent: async () => 0,
  within: async () => true,
  answer: (thread, lead, receipt) => ({
    text: lead,
    value: { thread: thread.eid, words: thread.words, receipt },
  }),
}

let opened = await submit(support, { text: 'The export is missing.' })
equal(opened.value.receipt, 'yak_feedback_t1')

let added = await submit(support, {
  thread: opened.value.receipt,
  text: 'CSV would do.',
})
equal(added.value.words, ['The export is missing.', 'CSV would do.'])
```

A signed-in sender can add `SAYS` replies an hour. `args.reply` and
`args.complete` answer as the app, through `Support.respond`. Refusals are
`CallError`s from @yaks/tools.

The tool returns a thread ID and link as soon as it saves the message. In a
signed-in session, a support reply arrives with the next tool result after the
reply is ready. This works for the hosted connector and local yak. Use the
thread ID to read the conversation or add a follow-up.

Local yak sends feedback through the yaks.app MCP endpoint. Signed-in requests
use the account selected by `yak auth yaks.app`. Yak supplies its release
version and the arguments you enter. Keep the private receipt from a signed-out
submission to read replies or add context to its thread.

```sh
yak feedback 'Please add a way to export a task with its comments.'
yak feedback --thread '<thread ID or private receipt>'
```

## Reading a thread

`@yaks/feedback/thread` turns a thread's rows into a `Thread` (`threadOf`) and
says it for each reader: `transcript` in words, `valueOf` as a tool's value,
`noted` for the agent an answer goes to, and `standing` in one sentence. The
host reads the rows and decides who may see them. `placed(thread, placeOf)` adds
to each fix that is a commit whether it is on main and live, looked up by the
host at every read and never stored.

```ts
import { equal } from '@yaks/testing'
import { standing, threadOf } from '@yaks/feedback/thread'

let thread = threadOf(
  {
    entity: { eid: 't1' },
    doc: { title: 'Export', body: 'The export is missing.' },
    support: { person: 'ada' },
  },
  [{ entity: { eid: 'm1' }, doc: { body: 'Which format do you need?' } }],
  [],
)
equal(thread.messages[0].from, 'platform')
equal(standing(thread), 'yaks.app replied. The support request is still open.')
```

`threadView(thread, { me, answers, error })` from `@yaks/feedback/thread-view`
draws the thread on a page of its own through @yaks/ux's `Conversation`, the
part the feedback pane uses. The page needs no script: every message is drawn,
and the reply box is a form that posts `text` to the page's address. `answers`
adds the buttons that answer as the app, which post `act` as `reply` or
`complete`.

yaks.app serves this page at `/support/<thread ID>` to a signed-in person who
may read the thread. A signed-out sender reads their thread with its private
receipt through the feedback tool.

## Page feedback

On a hosted app, signed-in visitors see the feedback button in the corner pill.
Signed-out visitors see only the app's usual branding. The bug button opens a
preview of the visible page and its recent activity. The sender can leave either
out. The page draws its own JPEG, omitting form fields, editable content,
frames, the pill menu and elements marked `data-private` or `data-sensitive`. A
page that cannot draw a screenshot can still send the message and trail.

On yaks.app, the platform handles its own feedback. A hosted app's reports reach
its space's Operator. Its first reply uses a short model request charged to the
space's budget. Each owner's Operator then reads it, in one turn with whatever
else visitors send in the next few minutes, and decides whether that owner needs
to know. The pane names who a report reaches from where it opened (`addressed`
in `@yaks/feedback/routing`): "Feedback about yaks.app", going to the yaks.app
team, or "Feedback about Menu", going to Nova, the space's Operator by name,
from the `to` names its page passes `bindFeedback`. Replies appear in the open
chat, under the same name. yaks.app's answer also reaches the sender's Operator
or connected agent, which tells them in its own words if they need to know. A
custom client can also keep a signed-out sender's private receipt to reopen the
thread.

### Composing the button

1. Include `feedbackTab()` in a Sidecar pill and `feedbackPane()` in its panes
   from `@yaks/feedback/sidecar-view`. Bind the Sidecar with `feedbackSidecar`
   from `@yaks/feedback/sidecar`, passing a loader for `@yaks/feedback/browser`
   and a function returning the app mount as `{ api: '/my-app/' }`. Call the
   returned function on unmount.
2. For a custom menu, use `bindFeedback({ pane, api })` from the browser module
   directly. Call `open()` when the person opens the pane and `close()` when
   they leave it. The chat checks for replies every five seconds while visible
   and stops when the thread is complete.
3. Install the @yaks/tracker page recorder. Serve the browser bundle of
   `@yaks/feedback/page-image` at `api/_operator-page-image.js` under the app
   mount. It loads on demand.
4. Handle `POST api/feedback` under the same mount with `receive` from
   `@yaks/feedback/page`. Supply a `Support` implementation from
   `@yaks/feedback/hosted`. Use the authenticated request and the app that
   served the page to choose the audience. Keep the capture's page context on
   the opening thread and its JPEG in private storage. Check thread access
   before returning the picture. Use `@yaks/feedback/routing` to notify the
   app's Operator and check the responder's role.

## Receiving a page's report

`receive(req, host)` from `@yaks/feedback/page` answers the page's `POST`. It
checks the trail and screenshot against the bounds in `@yaks/feedback/limits`
(`context`), then calls `submit`. The host is handed `capture()`, which returns
the new thread's `eid`, the `page` to keep on it and the screenshot's `bytes`.
`screenshot(path, objects)` serves a stored screenshot once the host has checked
access to its thread.

```ts
import { equal, throws } from '@yaks/testing'
import { context, screenshot } from '@yaks/feedback/page'

let jpeg = 'data:image/jpeg;base64,/9j/2v/Z'
let kept = context({ trail: ['press: Save'], screenshot: jpeg })
equal(kept.page, {
  trail: ['press: Save'],
  screenshot: `/support/${kept.eid}/screenshot.jpg`,
})
equal(kept.bytes?.length, 6)

await throws(
  () => context({ screenshot: 'data:image/png;base64,AAAA' }),
  'Remove the screenshot',
)

let none = await screenshot(undefined, { get: async () => new Uint8Array() })
equal(none.status, 404)
```

## Capturing the page

`capture(doc, api)` from `@yaks/feedback/capture` returns the trail and, where
the page can draw itself, the screenshot. It loads the painter from the app's
mount, so a page whose painter fails still returns its trail:

```ts
import { equal } from '@yaks/testing'
import { capture } from '@yaks/feedback/capture'

let doc = {
  baseURI: 'https://example.org/list/',
  location: { href: 'https://example.org/list/items', pathname: '/list/items' },
  defaultView: {
    [Symbol.for('yaks.report-context')]: () => [
      { category: 'press', message: 'Save' },
    ],
  },
} as unknown as Document

let shot = await capture(doc, '/list/', async () => ({
  pageImage: async () => null,
}))
equal(shot, { trail: ['press: Save', 'page: /list/items'] })
```

`@yaks/feedback/page-image` is that painter. `@yaks/feedback/svg-image` draws
the same view through SVG, for a page with no origin of its own.

## Routing to an app's team

`@yaks/feedback/routing` decides who a thread on an app's page reaches. `notice`
is the message sent to the app's Operator for each visitor message, `appAnswer`
the prompt for a first reply, `canAnswer` whether a person may answer as the app
(an owner of its space), and `pageLines` what a responder sees beside the
sender's words.

```ts
import { equal } from '@yaks/testing'
import { canAnswer, notice } from '@yaks/feedback/routing'

let thread = {
  eid: 't1',
  app: 'menu',
  space: 'cafe',
  page: { trail: [] },
  words: 'The soup is listed twice.',
  messages: [],
}
equal(notice(thread, 't1', 'https://yaks.app/t/t1'), {
  app: 'menu',
  space: 'cafe',
  key: 'feedback|t1',
  words:
    '[Visitor feedback](https://yaks.app/t/t1)\n\nThe soup is listed twice.',
})
equal(await canAnswer(thread, 'ada', async () => 'owner'), true)
equal(await canAnswer(thread, 'bo', async () => 'member'), false)
```

A thread with no page context is the platform's own, and `notice` returns `null`
for it.

## Which app a session is on

`@yaks/feedback/session` keeps the last app each MCP session opened, so a report
sent through the tool can name it:

```ts
import { equal } from '@yaks/testing'
import { following, followsApp } from '@yaks/feedback/session'

equal(followsApp('app_deploy'), true)
let held = following({}, 's1', { space: 'cafe', app: 'menu', at: 1 }, 100)
held = following(held, 's1', { space: 'cafe', app: 'old', at: 0 }, 100)
equal(held.s1.app, 'menu')
```
