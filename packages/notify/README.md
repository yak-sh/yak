# @yaks/notify

Defines graph components for notifications, watch/mute preferences, and open
chats. These are stored records, not a notification delivery service: the
application decides when to create a notification and how to display or send it.

## Stored data

An entity is a record identified by `entity.eid`; components are named objects
on that record.

- `knock{target, from}` records a nudge aimed at another entity, one that asks
  for attention. Put its message in a `doc{body}` component from
  [@yaks/doc](../doc) on the same record. `from` names whose act or words it
  tells, where it tells someone's: the actor who finished a task, the person who
  sent a text. A knock its writer says for itself leaves it out.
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

## Whereabouts

`@yaks/notify/whereabouts` is pure. `noted(row, said, now)` is the write a
channel's say needs: none when nothing changed and the row is still fresh, so a
page saying "still here" every `BEAT` writes about once in three. A row older
than its channel's `FADE` says nothing, so a lost close never leaves someone
here for good. A page says its tab on its socket (`{tab: {visible, focused}}`,
which `tabSaid` reads), and `tabsState(tabs)` is a person's state on a page
across their tabs. `glance(rows, {place, now})` is what one Operator sees,
`whereaboutsLine(name, glance)` says it in one line ("Jeff: here, this tab ·
Discord online"), and `reachBy(glance)` says where something that needs them
reaches them: `tab`, `notification`, `discord` or `usual`.

`@yaks/notify/tab` is the page's half: `sayTab(page, say)` says a page's tab at
once, on each change of visibility or focus, and every `BEAT`, until the
function it returns is called. `browserPage()` is the browser's window, none on
any other runtime. @yaks/client says it on its socket by default (its `page`
option), as yaks.app's app pages' client does.

Both `subscription` and `chat` declare uniqueness for `(actor, target)`.
Deleting either referenced entity cascades to its subscriptions; deleting a
knock's target cascades to the knock, while a notification keeps its `to` and
`about`, and a knock its `from`. Chat references instead use `death: detach`,
clearing the reference when its target is deleted.

## Alerts

`@yaks/notify/alerts` is pure: where an alert reaches a person away from the
page they would read it on, and what it tells them. Sending it is the host's
(yaks.app's is workers/yak operator-alerts.ts, moving here with the rest of
D-456's move 8).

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

Email belongs to [@yaks/mail](../mail), and scheduled reminders belong to
[@yaks/wake](../wake). This package does not send either.

## Exports and example

The root import exports `notifyDoc`, the pure `threadOf` subject policy, and
`attention`, atomic mark replacement bundles. `@yaks/notify/attention` exports
`markAttention(graph, actor, target, mark)`, which reuses the actor/target row
and returns patches for its personal mark. `ancestry(graph, letter)` follows
`mail.reply_to` by eid or Message-ID and returns the letter followed by its
ancestors. It checks `mail.message_id` and `notified.message_id` where the graph
declares them, so an empty identity created for a Message-ID reference does not
become the thread root. `@yaks/notify/vocab` also exports `docs: [notifyDoc]`
for plugin loaders. `@yaks/notify/alerts` is above. There are no tools or effect
handlers here.

To refresh the mark on an existing subscription, apply the bundles returned by
`attention` to that subscription's eid:

```ts
import { attention } from '@yaks/notify'
import { equal } from '@yaks/testing'

const patches = attention('release-watch', 'opened')
equal(patches, [
  { entity: { eid: 'release-watch' }, opened: null },
  { entity: { eid: 'release-watch' }, opened: {} },
])
```

The first patch clears the previous mark; the second gets a fresh server stamp.
When the subscription's eid is unknown, use
`await graph.apply(await markAttention(graph, reader, release, 'opened'))`. This
finds or creates the actor/target row while preserving its watch/mute mode.

## Compatibility

Deno, Node and browsers. The root exports are pure; the `./attention` boundary
reads a graph and returns patches for its caller to apply, and `./tab` listens
to a page.
