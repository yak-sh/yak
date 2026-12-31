# @yaks/notify

Records how somebody is notified: a nudge aimed at an entity, words telling
somebody what happened, what they watch or mute, their open conversations and
where they are available. It decides where an alert should reach a person;
sending it is the application's.

## Terms

[Entity, component, bundle, patch](../graph/README.md#data-model) are
@yaks/graph's.

- A **knock** is a nudge aimed at an entity, asking for attention.
- A **notification** tells somebody what happened.
- A **subscription** is one actor's attention to one entity: watched, muted or
  mentioned. It is a stored row, not [@yaks/api](../api)'s live query
  subscription.
- A **mark** is a timestamped component saying an actor opened or archived a
  subscription's thread.
- **Whereabouts** are where a person was last available on a **channel**:
  `operator` (yaks.app's Operator page), `apps`, `discord`, `text` or `email`.
- A **way** is how a person chooses to be alerted: `push`, `text`, `email` or
  `updates`.

## Example

One row per actor and target holds both the watch mode and the marks.

```ts
import { notifyDoc } from '@yaks/notify'
import { markAttention } from '@yaks/notify/attention'
import { graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([kernelDoc, notifyDoc])
let g = graph({ vocab, storage: ram(vocab) })
let [release, ana] = [mint(), mint()]

await g.apply(await markAttention(g, ana, release, 'opened'))
let [row] = await g.read(`.subscription.actor=${ana}&?opened`)
equal(row.subscription, { actor: ana, target: release })
equal(!!row.opened, true)
```

## Components

- `knock{target, from, via}` records a nudge aimed at another entity, one that
  asks for attention. Put its message in a `doc{body}` component from
  [@yaks/doc](../doc) on the same record. `from` names whose act or words it
  tells, where it tells someone's: the actor who finished a task, the person who
  sent a text. `via` is the session it came through, where there was one. A
  knock its writer says for itself leaves both out.
- `notification{to, about, from}` records words emitted, not said, telling `to`
  what happened to `about` (either may live in another graph). `to` is a person,
  or a space or project for everyone standing in it. `from` is the entry it was
  written from, where its reader opens the conversation it came from. Its words
  are its `doc{body}`. It is a thread of its own; @yaks/inbox lanes it as
  Updates. It is not a letter, so it carries no [@yaks/mail](../mail) `deliver`.
- `reply{to}` records that a row's words answer words somebody said: `to` is the
  entry, comment or letter it answers. A notification carrying it tells its
  reader the answer to what they wrote, and is shown as its own words.
- `subscription{actor, target, mode}` records whether an actor watches (`watch`)
  or mutes (`mute`) a target, or named it in its own words (`mention`). The
  actor is the entity identifying the recipient. An absent mode neither watches
  nor mutes. Personal `opened{at, by, via}` and `archived{at, by, via}` marks
  from [@yaks/kernel](../kernel) sit on this row, not on the target; clearing
  the mode preserves attention.
- `chat{actor, target}` records an open conversation with a target.
- `whereabouts{person, channel, place, state, at}` records where a person is
  available on one channel, as it last changed: the Operator's page of the space
  `place` (`here`, focused; `background`, open but hidden or unfocused; `away`),
  an app's page or another yaks.app page (the same three, `place` the app),
  Discord (`online`, `idle`, `dnd`, `offline`), and a text or an email (`used`).
  One row per person, channel and place (`whereaboutsEid`).

Both `subscription` and `chat` declare uniqueness for `(actor, target)`.
Deleting either referenced entity cascades to its subscriptions; deleting a
knock's target cascades to the knock, while a notification keeps its `to` and
`about`, and a knock its `from`. Chat references instead use `death: detach`,
clearing the reference when its target is deleted.

## Whereabouts

`@yaks/notify/whereabouts` is pure. `noted(row, said, now)` is the write a
channel's say needs: none when nothing changed and the row is still fresh, so a
page saying "still here" every `BEAT` writes about once in three. A row older
than its channel's `FADE` says nothing, so a lost close never leaves someone
here for good. A page says its tab on its socket (`{tab: {visible, focused}}`,
which `tabSaid` reads), and `tabsState(tabs)` is a person's state on a page
across their tabs. `glance(rows, {place, now})` is what one Operator sees,
`whereaboutsLine(name, glance)` says it in one line ("Ana: here, this tab ·
Discord online"), and `reachBy(glance)` says where something that needs them
reaches them: `tab`, `notification`, `discord` or `usual`.

```ts
import { noted, whereaboutsEid } from '@yaks/notify/whereabouts'
import { equal, ok } from '@yaks/testing'

let now = Date.parse('2026-01-01T12:00:00Z')
let said = { person: 'ana', channel: 'discord', state: 'online' } as const
let row = ok(noted(undefined, said, now))
equal(row.entity.eid, whereaboutsEid('ana', 'discord'))
// Said again a second later: nothing changed, so there is nothing to write.
equal(noted(row, said, now + 1000), undefined)
```

`@yaks/notify/tab` is the page's half: `sayTab(page, say)` says a page's tab at
once, on each change of visibility or focus, and every `BEAT`, until the
function it returns is called. `browserPage()` is the browser's window, none on
any other runtime. @yaks/client says it on its socket by default (its `page`
option), as yaks.app's app pages' client does.

## Alerts

`@yaks/notify/alerts` is pure: where an alert reaches a person away from the
page they would read it on, and what it tells them. Sending it is the
application's.

- `ALERTING` are the ways a person may choose: `push`, `text`, `email` or
  `updates`. `alertsRow(person, way)`, `declinedRow(person, at)` and
  `pushRow(person, subscription)` are the rows that keep their choice, a Not
  now, and a browser they allowed.
- `routeOf(chosen, texting, email, pushes, except)` is where one alert goes: the
  way they chose, else the next way that is not gone, or none for Updates alone.
  `routeFor(reads, person, at, except, reach, direct)` reads those from the host
  (`Reads`) and lets where they are now (`present`, from `reachBy`) change it:
  nothing while they look at the tab, a browser notification while it is in the
  background, a direct message on Discord.
- `toldOf(row)` is what a notification or an open decision tells, and to whom;
  `subjectOf(words)` its subject line; `openAt(chat, updates, about)` where
  pressing it opens, at `askAnchor(eid)` on their Updates.

```ts
import { routeOf, subjectOf } from '@yaks/notify/alerts'
import { equal } from '@yaks/testing'

let phone = { number: '+12695550142' }
equal(routeOf(null, phone, 'ana@example.com'), {
  by: 'text',
  to: phone.number,
})
equal(routeOf('updates', phone, 'ana@example.com'), null)
equal(subjectOf('x'.repeat(80)).length, 60)
```

## Exports and attention

| export                     | provides                                           |
| -------------------------- | -------------------------------------------------- |
| `@yaks/notify`             | `notifyDoc`, `threadOf`, `attention`, `activityAt` |
| `@yaks/notify/views`       | [`aside`](#putting-an-update-away)                 |
| `@yaks/notify/vocab`       | `notifyDoc`, and `docs` for plugin loaders         |
| `@yaks/notify/attention`   | `markAttention`, `onSubscription`, `ancestry`      |
| `@yaks/notify/whereabouts` | [whereabouts](#whereabouts)                        |
| `@yaks/notify/tab`         | a page's tab, said                                 |
| `@yaks/notify/alerts`      | [alerts](#alerts)                                  |
| `@yaks/notify/sent`        | `alertsTo`: the alerts no letter or text records   |

`markAttention(graph, actor, target, mark)` reuses the actor and target's
subscription, or makes one, keeps its watch or mute mode, and returns patches
for the caller to apply. `ancestry(graph, letter)` follows `mail.reply_to` by
eid or Message-ID and returns the letter followed by its ancestors. It checks
`mail.message_id` and `notified.message_id` where the graph declares them, so an
empty entity created for a Message-ID reference does not become the thread root.
`threadOf(row)` is the subject a row's thread is about.

Where the subscription's eid is already known, `attention(eid, mark)` returns
the two patches: the first clears the mark and the second writes it again, with
a fresh server stamp.

```ts
import { attention, threadOf } from '@yaks/notify'
import { equal } from '@yaks/testing'

equal(attention('release-watch', 'opened'), [
  { entity: { eid: 'release-watch' }, opened: null },
  { entity: { eid: 'release-watch' }, opened: {} },
])
// A comment threads under what it comments on.
equal(
  threadOf({ eid: 'c1', comps: { comment: { target: 'release' } } }),
  'release',
)
```

## Putting an Update away

`@yaks/notify/views` offers a browsing app `aside`, which puts a card's Archive
and Snooze on the person's subscription. A snoozed one stays away until its
time. An archived one comes back on new activity: a comment, a knock, a change
of state or the end of a snooze (`activityAt`, the rule [@yaks/inbox](../inbox)
files threads by).

## Choosing how alerts arrive

`AlertsCard` of `@yaks/notify/ui` is where a person chooses how alerts reach
them, a card of [@yaks/ui](../ui/README.md)'s parts. The host says what is known
now (`Alerts`): the way chosen, the way alerts go, the browsers allowed, the
number and the address. With `push`, the site's public VAPID key, it also offers
browser notifications. It posts `channel`, one of `ALERTING`. The host's form
holds the card, so where the choice is sent is the host's.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AlertsCard } from '@yaks/notify/ui'
import { match } from '@yaks/testing'

let card = renderToStaticMarkup(h(AlertsCard, {
  title: 'Alerts',
  about: 'Choose how Ada reaches you.',
  by: 'email',
  browsers: 0,
  email: 'ana@example.com',
}))
match(card, /to ana@example\.com/)
```

## Limits

This package sends nothing: no push, text, email or Discord message, and it has
no tools or effect handlers. Email is [@yaks/mail](../mail)'s, texts are
[@yaks/phone](../phone)'s and reminders are [@yaks/wake](../wake)'s.

## Compatibility

Deno, Node and browsers. The root exports are pure; `./attention` reads a graph
and `./tab` listens to a page.
