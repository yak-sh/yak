# @yaks/forms

Forms as graph data: the form, question and registration components, pure
functions for question progress and availability, the rules and letters a store
runs forms with, the HTTP endpoint a form is read and sent at, and the adapter
that draws one with [@yaks/ux](../ux/README.md).

## Terms

A **form** is an [entity](../graph/README.md#data-model) with a `form`
component. A **question** is an entity with `question{form, label, kind, …}`,
belonging to one form. **Answers** are an object keyed by question eid. A
**registration** is one filled-in form, stored as
`registration{form, person, answers, at}`.

The core functions take a `Form`: a `form` component and the loaded `questions`
belonging to it. They read no storage and perform no effects; the caller
supplies the rows, answers, time and count.

A **door** is the request handler a form is read and sent at. A **submission**
is one set of answers sent to it. The **host** is the program that runs the door
and the plugin.

| Export      | What it holds                                                |
| ----------- | ------------------------------------------------------------ |
| `.`         | [the core functions](#question-progress)                     |
| `./vocab`   | [the components](#components)                                |
| `./graph`   | [the plugin](#graph-plugin-and-effects)'s rules              |
| `./effects` | [the letters](#graph-plugin-and-effects) a registration owes |
| `./routes`  | [the door](#the-door)                                        |
| `./fill`    | [drawing and sending a form](#filling-forms)                 |
| `./file`    | file upload for a file question                              |
| `./text`    | which texts answer a registration by text                    |

```ts
import { type Form, missing, next, open } from '@yaks/forms'
import { equal } from '@yaks/testing'

let form: Form = {
  form: { capacity: 20 },
  questions: [{
    entity: { eid: 'name' },
    question: {
      form: 'signup',
      label: 'Your name',
      kind: 'line',
      required: true,
    },
  }],
}
equal(next(form, {})?.path, ['name'])
equal(missing(form, { name: 'Sam' }), [])
equal(next(form, { name: 'Sam' }), undefined)
equal(open(form, Date.parse('2026-11-08T12:00:00Z'), 19), true)
equal(open(form, Date.parse('2026-11-08T12:00:00Z'), 20), false)
```

## Components

Load `formsDoc` from `@yaks/forms/vocab` beside `kernelDoc` from
`@yaks/kernel/vocab`, which declares the shared completion and cancellation
marks. Add `doc{title, body}` to a form for its title and introduction.

| Component      | Properties                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `form`         | `opens`, `closes`, `capacity`, `thanks`, `from`, `closed`, `notify`, `seen`, `shares`                                     |
| `question`     | `form`, `label`, `kind`, `choices`, `required`, `hint`, `within`, `when`, `fills`, `relates`, `shared`, `order`, `beside` |
| `registration` | `form`, `person`, `answers`, `at`                                                                                         |
| `shared`       | `form`, `registration`, `answers`, `at`                                                                                   |
| `waitlisted`   | stamped `at`, `by`, `via`                                                                                                 |
| `held`         | `why` (`trap` or `quick`), stamped `at`                                                                                   |

Question kinds are `line`, `lines`, `choose`, `choices`, `check`, `date`,
`email`, `phone`, `address`, `file` and `repeat`. `fills` names a directory
property, such as `individual.born` or `household.city`, or a property of
another component the person wears, such as `interests.choices` on a directory
that keeps it to its editors (@yaks/member `shown`). A list property gains the
choices it lacks, and `household` alone on an `address` question fills the
street, city, region and postal code of the person's household. On a repeat,
`relates` says what each entry is to the person it is listed under: `child`,
`parent`, `spouse` or `sibling`, and absent when the entries are no relation.
The core performs no directory writes: matching a registration to an app's
people is @yaks/people's. `notify` lists recipient entity ids; beside
@yaks/mail, an app keeps their addresses to its owners and editors: one that is
only an address is marked `recipient`, and one holding more has its
`email.private` set, unless it says `private: false`. `seen` is the app page
that shows a registration (`signups?id={id}`), which the alert to those people
links to.

Registration state comes from marks. `registration.status` is `cancelled` when
it carries `cancelled{at, by, via, reason}`, then `waitlisted` when it carries
`waitlisted{at, by, via}`, then `done` when it carries `completed{at, by, via}`,
otherwise `open`. `registration.answers` holds answers; no separate answer
component is declared. The core reports missing answers and does not write
marks.

A registration declares @yaks/member's `"readers": "editor"`: whatever the app's
access, only its owners and editors read one, so a `public` form's
registrations, and a members' directory's, stay with the people who run it
rather than every reader.

## Shared answers

A registration stays with the people who run the app unless its sender chooses
otherwise. `form.shares{question, is}` names the question that asks, and the
answer that shares; `question.shared` marks the top-level questions whose
answers are shown. `shared(form, answers)` returns those answers when the
visible answer to `shares.question` is `shares.is`, and `undefined` otherwise.

The host writes them to a `shared{form, registration, answers, at}` row beside
the registration. It declares `"readers": "viewer"`: the app's viewers, editors
and owners read it, and a visitor holding no role does not, whatever the app's
access. Deleting the registration deletes it. A prayer form asking "Share with
our church or just the prayer team?" shows the church's members the request and
the name, and keeps the email with the team:

```ts
import { type Form, shared } from '@yaks/forms'
import { equal } from '@yaks/testing'

let ask = (eid: string, more = {}) => ({
  entity: { eid },
  question: { form: 'prayer', label: eid, kind: 'line' as const, ...more },
})
let prayer: Form = {
  form: { shares: { question: 'with', is: 'Our church' } },
  questions: [
    ask('with'),
    ask('request', { shared: true }),
    ask('first', { shared: true }),
    ask('email'),
  ],
}
let answers = { request: 'Healing', first: 'Ann', email: 'ann@example.org' }
equal(shared(prayer, { ...answers, with: 'Our church' }), {
  request: 'Healing',
  first: 'Ann',
})
equal(shared(prayer, { ...answers, with: 'Just the team' }), undefined)
```

## Question progress

`missing(form, answers)` returns required questions still owed.
`next(form, answers)` returns the first required question owed, then the first
optional question owed, or `undefined`. Each result is `{question, path}`:
`question` is the question bundle, and `path` locates its answer inside
`registration.answers`. Order is ascending `question.order` (absent is zero),
then entity eid for ties. The functions never mutate their inputs.

A blank string, null, absent value or empty array leaves a required answer
missing. `false` and `0` are answers. Set an optional answer to `null` to skip
it; deleting its key makes it owed again. These are progress checks; callers
validate answer values for their question kinds.

`when{question, is}` compares an earlier answer by value, including arrays and
objects. A hidden question's answer cannot activate another question. Within a
repeat entry, the comparison looks in that entry first, then its outer entries,
then the top-level answers. Questions below a hidden repeat are hidden too.

A repeat answer is an array of answer objects. Its children have
`question.within` set to the repeat question's eid. Missing or skipped optional
repeats owe no child answers; populated optional repeats owe their required
children. A required repeat needs at least one entry. For an answer such as
`{children: [{born: '2020-01-02'}, {}]}`, a missing second birth date has the
path `['children', 1, 'born']`. Nested repeats use the same structure. An empty
array answers an optional repeat without entries; null skips it.

## Visible questions

`asked(form, answers)` lists the visible questions in order, each with its
`path`. A repeat also holds `entries`: for each entry answered so far, that
entry's visible questions. A form drawn from `asked` shows exactly what `next`
and `missing` count. `kept(form, answers)` keeps only the answers to visible
questions, so an answer given before a later answer hid its question is not
sent.

```ts
import { asked, type Form, kept } from '@yaks/forms'
import { equal } from '@yaks/testing'

let ask = (eid: string, kind: 'line' | 'choose' | 'repeat', more = {}) => ({
  entity: { eid },
  question: { form: 'kids', label: eid, kind, ...more },
})
let form: Form = {
  form: {},
  questions: [
    ask('children', 'repeat', { required: true }),
    ask('name', 'line', { within: 'children' }),
    ask('allergic', 'choose', { within: 'children', order: 1 }),
    ask('allergies', 'line', {
      within: 'children',
      order: 2,
      when: { question: 'allergic', is: 'Yes' },
    }),
  ],
}
let answers = {
  children: [{ name: 'Ada', allergic: 'No', allergies: 'nuts' }],
}
equal(
  asked(form, answers)[0].entries?.[0].map((a) => a.path),
  [['children', 0, 'name'], ['children', 0, 'allergic']],
)
equal(kept(form, answers), { children: [{ name: 'Ada', allergic: 'No' }] })
```

## Availability

`open(form, now, count)` takes an epoch-millisecond instant and the caller's
accepted-registration count. Opening is inclusive, closing exclusive, and
capacity is reached when `count >= capacity`. Absent dates or capacity impose no
limit; zero capacity accepts nobody. Invalid dates or a non-finite instant
return false. While `open` is false a page shows `form.closed`. The core
implements no HTTP door, tools or registration side effects; the door is
`./routes`.

## Screening bots

A submission carries **signs** beside its answers: `trap`, what was typed in a
field people never see, and `took`, the milliseconds from the form being drawn
to its submission. `screened(signs)` says why a submission is taken for a bot's:
`trap` when the field holds words, `quick` when it was sent in under `QUICKEST`
(2 seconds). An absent sign says nothing. `signsOf(fields)` reads them from a
native post, whose controls are named by `SIGNS` (`yak-trap`, `yak-took`).

A door keeps a registration it takes for a bot's, wearing
`held{why, at, by, via}` and no `completed`. Its status is `held`. Accepting it
is removing `held` and marking it `completed`, which runs everything completion
runs.

```ts
import { screened, signsOf } from '@yaks/forms'
import { equal } from '@yaks/testing'

equal(screened({ trap: '', took: 8000 }), undefined)
equal(screened({ trap: 'https://spam.example' }), 'trap')
equal(screened(signsOf(new URLSearchParams('yak-took=150'))), 'quick')
```

## Graph plugin and effects

```ts
import { equal, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { kernelDoc } from '@yaks/kernel/vocab'
import { plugins } from '@yaks/forms/graph'
import { formsDoc } from '@yaks/forms/vocab'

let vocab = loadVocab([kernelDoc, formsDoc, docDoc])
let g = graph({
  vocab,
  storage: ram(vocab),
  plugins: plugins(undefined, { now: () => 0 }),
})
await g.apply([{ entity: { eid: 'tea' }, form: { capacity: 1 } }])
let register = (eid: string) =>
  g.apply([{
    entity: { eid },
    registration: { form: 'tea', answers: {} },
    completed: {},
  }])

await register('r1')
await throws(() => register('r2'), 'closed or full')
equal((await g.read('.registration')).length, 1)
```

`plugins(host, options)` from `@yaks/forms/graph` is the rule that accepts a
registration in its own transaction: a `completed` one is refused while a
required question is unanswered, a file answer names no stored file, or the form
is closed or full (`open`, on `options.now`, `Date.now` by default), and one
whose answer says to share it writes `shared{…}` beside it.

`effects(host, options)` from `@yaks/forms/effects` is `form_post`, owed by a
completed registration that is not `held`: a confirmation to the address the
registration gave and a letter to each person in `form.notify` (`told`), each
once however often it is retried, wearing `form_mail{registration, purpose}`,
each from `form.from` where the form names one. The host says how they are
written (`options.post`, the effect's own write by default), where the app's
pages are for the `seen` link (`options.site`), and where a notified person
whose row has no `email{address}` is written to (`options.addressOf`).

```ts
import { equal } from '@yaks/testing'
import type { Form } from '@yaks/forms'
import { formKeyword } from '@yaks/forms/text'
import { asks, keyed, worded } from '@yaks/forms/worded'

let form: Form = {
  form: {},
  questions: [{
    entity: { eid: 'name' },
    question: { form: 'tea', label: 'Name', kind: 'line', required: true },
  }],
}
equal(asks(form), [{ question: 'Name', kind: 'line', required: true }])
equal(keyed(form, { name: 'Ann' }), { name: 'Ann' })
equal(worded(form, { name: 'Ann' }), { Name: 'Ann' })
equal(formKeyword('STOP'), 'stop')
equal(formKeyword('Yes!'), null)
```

A conversation names answers by the questions' own words: `asks` says what a
form asks, `keyed` turns answers given that way into a registration's, refusing
words the form has no question for, and `worded` turns them back. `formKeyword`
from `@yaks/forms/text` tells a carrier's STOP or HELP from a reply, a bare yes
being a reply.

## The door

`routes(host, options)` from `@yaks/forms/routes` answers `FORM` (`/api/form/`)
followed by a form's alias or eid, whoever asks. GET answers the form a page
draws (`Door`, below): its `doc` title and body, its `form` settings but never
`notify`, whether it is `open` now, and its questions. POST takes
`{answers,
signs}` in JSON, or a native post's fields (`posted`, `signsOf`),
files a registration and answers 204. Invalid answers get a 400 response. A host
can set `options.maxBytes` to limit either format. A larger submission gets a
413 response with the same browser redirect behavior as other errors. A
submission turned down for what its sender did carries `x-yak-refused`, so the
page's reporter files no bug; a form that is not there does not carry it. A
submission carrying an `idempotency-key` it has filed before is not filed again.
A submission `screened` as a bot's is filed `held` and not `completed`.

```ts
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { kernelDoc } from '@yaks/kernel/vocab'
import { plugins } from '@yaks/forms/graph'
import { routes } from '@yaks/forms/routes'
import { formsDoc } from '@yaks/forms/vocab'

let vocab = loadVocab([kernelDoc, formsDoc, docDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: plugins(undefined) })
await g.apply([
  { entity: { eid: 'tea' }, form: {}, doc: { title: 'Tea' } },
  {
    entity: { eid: 'name' },
    question: { form: 'tea', label: 'Name', kind: 'line', required: true },
  },
])
let [route] = routes({ graph: g })
let ask = (init?: RequestInit) =>
  route.handle(new Request('https://example.org/api/form/tea', init))
let send = (answers: Record<string, unknown>) =>
  ask({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers }),
  })

equal((await (await ask()).json()).doc.title, 'Tea')
equal((await send({ name: 'Ann' })).status, 204)
equal((await send({})).status, 400)
equal((await g.read('.registration')).length, 1)
```

The host says who is asking (`host.who`, whose `by` is the registration's
`submitter`), how the registration is written (`options.post`, the host's graph
by default, such as signed as the app), and which of the app's own people a
signed-in person is (`options.known`): that row's values fill in the questions
whose `fills` names them, and the registration's `person` names it.

`door(host, options)` is the door answering in JSON, and
`native(handle,
address)` answers a browser's native post to it with a 303 back
to the page it came from, told the door's answer in `yak-form` (`returned`
below). A host that answers the browser in one process and holds the form in
another wraps its forward in `native` and answers the rest with `door`.
`noFile(form, question)` says why a form as its door showed it takes no file for
a question now.

## Signing up in a conversation

`signupIn` from `@yaks/forms/signup` answers for a person someone is talking
with, such as by text. `read` tells the open forms and the person's own entries.
`write` files an entry, or changes or withdraws one of theirs: an entry missing
a required answer is kept and says what is missing, and a whole one is completed
under the same rules as the page's. `calendar` gives their calendar link. The
host vouches for the person and lends their proved number and their row among
the app's people. `@yaks/forms/feed` keeps each person's private calendar of the
events they registered for, and answers its token. `formDoors` from
`@yaks/forms/store-doors` is the routes a store answers both at, beside its
forms.

## Filling forms

`fill()` adapts form `question` rows to the kit's `Submit` and `Fields`,
providing question interpretation and calls to the app's form door. `at` is the
door's address: `./api/form/<alias>` in the page's own app, or another app's,
such as `/directory/api/form/kids-club`. The adapter reads the form with
`GET at`, which answers `{doc, form, open, questions}`, and posts
`{answers, signs}` to the same address. An app adds a form by writing rows; its
page writes no form code.

```ts
import { createElement as h } from 'react'
import { Submit, submitAt, submitOf } from '@yaks/ux'
import { type Door, fill } from '@yaks/forms/fill'
import { equal } from '@yaks/testing'

let door: Door = {
  doc: { title: 'Contact' },
  form: { thanks: 'Thanks, we’ll write back.' },
  open: true,
  questions: [{
    entity: { eid: 'name' },
    question: {
      form: 'contact',
      label: 'Your name',
      kind: 'line',
      required: true,
    },
  }],
}
let at = './api/form/contact'
let e = { entity: { eid: submitAt(at) }, Submit: { content: door } }
let tree = h(
  Submit<Door>,
  fill({
    at,
    e,
    onChange: (b) => e = b as typeof e,
    read: () => Promise.resolve(door),
  }),
)
equal(tree.props.at, at)
equal(submitOf<Door>(e).content?.doc?.title, 'Contact')
```

Pass a durable draft desk as `fill({…, drafts})`, or mount `tree` under `Ux`
with the host's `drafts`: answers are read from it and kept synchronously on
every change, including repeat entries and hidden follow-up answers. The page
graph keeps loading and send status, with `Submit.values` mirroring the draft
for readers; it is not the draft's source.

A connected page supplies its store client, person and scoped recovery storage
to the existing [draft desk](../draft/README.md). This binding needs the page's
live connection and host:

```ts ignore
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { Ux } from '@yaks/ux'
import { desk } from '@yaks/draft'

let typed = desk(client, {
  by: () => person,
  stash: storage,
})
render(h(Ux, { host: { ...host, drafts: typed } }, tree), root)
// On page teardown, after unmounting:
// typed.close()
```

The draft place names the resolved absolute form door, so a reload, another tab
or another interface finds the same answers, and different apps' relative form
addresses stay separate. A closed tab keeps pending typing in the desk's
recovery storage until the store accepts it. A successful send spends the draft;
a refusal keeps it. A newer edit made while a send waits remains a draft.

What it draws:

- **Each kind its control.** `line`, `email`, `phone` and `date` are one-line
  fields typed for a phone's keyboard; `lines` and `address` are a field one
  line tall that grows with each line typed (@yaks/ui's `Address` is a web
  address, not a postal one). `choose` is a row of radios to press, or a list to
  pick from past six choices; `choices` is a box for each; `check` is one box,
  and unticked is no answer, so a required one must be ticked. `file` uploads
  the chosen file to the form app and keeps its blob reference as the answer.
  With IndexedDB, `fill` keeps the bytes on this device using
  [the upload queue](../client/README.md). Reopening the same draft resumes each
  pending file at the form's own address, including forms in another app. The
  person can edit other answers, retry a refused file or cancel a pending
  replacement and keep the previous answer. Sending waits until every upload
  finishes or is cancelled. A custom `upload` callback controls its own
  recovery. Without IndexedDB the form uses `./file`'s one-shot `upload`, which
  retries parts while the page stays open.
- **Fields side by side.** A question with `beside` sits on the line of the
  question shown before it, and `beside: false` keeps it on its own line.
  Absent, a name's parts (first, middle, last, suffix) share a line, and so do a
  city, region and postal code, written in that order: `autofill(question)`
  reads which part a question is from the property it `fills`
  (`individual.first`, `household.postal`) or, filling none, its label ("First
  name", "ZIP code"), and the same word is its control's `autocomplete`. A line
  holds as many fields as fit at 10rem each, so a phone stacks them (@yaks/ui
  `Form.Row`).
- **The site's look.** A form is drawn from @yaks/ui parts only. A page on a kit
  skin draws it in its skin; a page with its own stylesheet sets the kit's theme
  names in it once (`--accent`, `--font`, `--text`, `--card`, `--border2`,
  `--radius`, `--button-radius`, `--button-weight`), after the kit's sheet, and
  every form and kit part on it wears them.
- **Repeat groups.** Each entry of a `repeat` is a card of its own questions,
  numbered from its label ("Child 1"), with Add and Remove. A required repeat
  starts with one entry and keeps at least one.
- **Conditions.** A question shows only while its `when` holds, from `asked()`.
  What is sent is `kept()`: an answer whose question has since hidden is not
  sent.
- **Required and optional.** An optional question's label says "(optional)".
  Sending checks `missing()` first; what is owed says so under its question, and
  nothing is sent.
- **Closed and thanks.** A form its door says is not `open` shows `form.closed`
  (or "This form is closed."). A sent one shows `form.thanks`, and a button to
  fill it in again. A JavaScript submission's refusal shows the door's own words
  and keeps every answer.
- **A field people never see.** Each form holds one more field, named `yak-trap`
  in a `Form.Trap` that is off the page, out of the tab order and hidden from
  screen readers. A bot fills it in. A submission's `signs` carry what it holds
  and how long the form was open (`Submit.shown` to the submission).
- **Without JavaScript.** It is a native `<form method="post" action={at}>`,
  each control named by its answer's path (`children.0.born`), with `required`
  set. The door takes URL-encoded controls as well as JSON. A native post
  redirects with 303 to the referring page (the app root without a same-origin
  referrer), preserving its query and fragment. Its `yak-form` query parameter
  is JSON containing the absolute form door URL as `at`, and either `sent: true`
  or `said` with the refusal. The page can render that feedback without script;
  Submit consumes its own feedback when mounted and removes the parameter, so
  filling it in again starts fresh. Without script, native redirects do not
  retain answers; a mounted Submit retains its draft across a refusal and spends
  it after a successful native return.

Its page state is
`Submit{content, unread, values, tried, sending, sent, said, shown}` on
`submitAt(at)`: the form as the door answered it, why it could not be read, the
current draft snapshot, how sending went, and when the form arrived. `read` and
`send` replace the door calls (`get`, `post`).
