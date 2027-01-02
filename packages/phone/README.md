# @yaks/phone

Phone numbers, consent, texts and delivery outcomes in the graph, sent through a
provider supplied at the transport boundary. A person's mobile number is a
component on the person; the words they agreed to before anyone texts them are
kept on an entity of their own; and a text, sent or received, is an entity whose
outcome is written back onto it.

## Terms

[Entity, component, bundle, effect handler, plugin](../graph/README.md#data-model)
belong to @yaks/graph and [@yaks/effects](../effects); a [host](../host) and its
**texter** are [@yaks/host](../host)'s.

- A **text** is one text message, sent or received.
- **Consent** is a person's recorded agreement to be texted (`sms_consent`).
- A **sender** hands one text to the service that carries it (`Sender`).
- A **provider** is such a service, given as data (`Provider`).
- A **keyword** is a text a carrier treats as a command: join, stop or help.
- An **arrival** is a text that came in, as its provider reported it
  (`Arrival`).

## Example

A text that carries `deliver{to}` asks to be sent. Here `stash()`, a sender that
keeps texts in memory, takes it.

```ts
import { docDoc, docs } from '@yaks/doc'
import { effects } from '@yaks/effects'
import { graph, mint } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import { consentEid, phoneDoc, sending, stash } from '@yaks/phone'
import { mobile } from '@yaks/phone/mobile'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

const vocab = loadVocab([docDoc, mailDoc, phoneDoc])
const fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
const g = graph({ vocab, storage: ram(vocab), plugins: [fx, docs()] })
const texts = stash()
fx.handle({ text_post: sending({ sender: texts }) })

const [ana, text] = [mint(), mint()]
await g.apply([
  { entity: { eid: ana }, phone: { number: mobile('269-555-0142')! } },
  {
    entity: { eid: consentEid(ana) },
    sms_consent: {
      person: ana,
      consent: 'Text me.',
      at: '2026-11-04T00:00:00Z',
    },
  },
  {
    entity: { eid: text },
    doc: { body: 'Your agenda is posted.' },
    text: {},
    deliver: { to: ana },
  },
])

equal(texts.sent, [{ to: '+12695550142', text: 'Your agenda is posted.' }])
const [sent] = await g.get([text])
equal([sent.text?.message_id, !!sent.delivered], ['stash-1', true])
```

`mobile(typed)` (`@yaks/phone/mobile`) puts a typed US mobile number in the
E.164 form numbers are kept in, or answers null, and `shown(number)` writes one
as a person in the US does.

```ts
import { shown } from '@yaks/phone'
import { mobile } from '@yaks/phone/mobile'
import { equal } from '@yaks/testing'

equal(mobile('(269) 555-0142'), '+12695550142')
equal(mobile('800 555 0142'), null)
equal(shown('+12695550142'), '(269) 555-0142')
```

## Components

- `phone{number}` is a number in E.164 form (`+12695550142`) on the entity it
  reaches. On a person it is their mobile.
- `own_number{connection, number, sms, label, callback, campaign, outbound,
  inbound}`
  is a number a person's own account at a provider holds, as the host listed it
  when they connected it (`Own`): whether it texts, what the account calls it,
  the URL its texts went to before the host pointed them at itself, which they
  go back to when it stops, and the 10DLC campaign id its texts to many people
  are registered under. US carriers block those texts from a local number with
  no campaign, so `campaign` is absent until the provider approves one. Its eid
  is derived from `connection` and `number`, and it goes with its connection. An
  agent that uses the number keeps a row of its own for it in its own store:
  `outbound`, it texts from it; `inbound`, texts that reach it come to the
  agent.
- `keyword_replies{start, stop, help}` is the words a number answers carrier
  keywords with, as its 10DLC campaign registers them, on the row that holds the
  number beside its `campaign`: the opt-in confirmation to JOIN, START or YES,
  the opt-out confirmation to STOP and its aliases, and who is texting to HELP
  or INFO.
- `sms_consent{person, consent, at, space}` records that `person` agreed to be
  texted at their `phone{number}`, in the words `consent` exactly as they were
  shown, at `at`, by the Operator of `space` when one is named. Its eid is
  derived from `person` (`consentEid`), so a person has one consent; stopping
  texts removes it and leaves the number.
- `text{from, to, at, message_id, rcs, via, for}` is one text message, its words
  in @yaks/doc's `doc{body}`. `for` is the person an agent sent it for, from
  their own number. A text that arrived carries the number it came from, the
  number or RCS agent it reached, and the provider's id. A text that also
  carries @yaks/mail's `deliver{to}` asks to be sent to the `phone{number}` of
  `deliver.to`; its outcome is `delivered{at}` or `bounced{at, reason}`, the
  words a letter's outcome uses, so a host loads @yaks/mail's vocabulary beside
  this one.

## Sending

```ts
type Text = {
  to: string
  text: string
  from?: string
  agent?: string
  more?: string
  group?: string[]
}
type Receipt = { id?: string; from?: string; sent?: string }
type Sender = {
  send: (text: Text) => Promise<Receipt>
  cuts?: (text: Text) => boolean
  from?: () => Promise<string>
}
```

`segments(text)` counts the segments a carrier sends a text as, and
`fitted(text)` cuts one to the ten (`MOST`) carriers join, for a provider's
sender to use. A cut text ends with its `more`, such as a link to the whole,
which a text that fits goes without. A sender that cuts says the words that went
as `sent` on its receipt, so a host charges for those, and the text's row is
marked `text.cut`. `cuts(text)` says beforehand whether it would, so whoever
writes a long text can be told.

```ts
import { fitted, MOST, segments } from '@yaks/phone'
import { equal } from '@yaks/testing'

equal([segments('Hi'), segments('x'.repeat(161))], [1, 2])
const cut = fitted('x'.repeat(5000), MOST, 'https://example.com/whole')
equal(segments(cut) <= MOST, true)
equal(cut.endsWith('https://example.com/whole'), true)
```

These are @yaks/host's portable `Texter`, so a host can lend one. `from`, where
the provider can say it, answers the number texts go from when a text names
none, which is the number people text to reach the sender. A sender resolves
with the provider's id for the message, and the number it left from when it
chose one, or rejects:

- `Blocked`: a carrier will not carry it, and that is expected: the number is
  not yet registered for business texting, or the person replied STOP. Its
  message is a sentence a person can read. A blocked text is bounced and reports
  nothing.
- `Undeliverable` (@yaks/host/senders): the text as written can never go, such
  as one its sender's budget cannot pay. It is bounced with the message as its
  reason, as a letter is, and reports nothing.
- `Unsent` (@yaks/host/senders): the provider turned the text away (a 429), so
  it never left and is tried again.
- `Unsure` (@yaks/host/senders): the provider may have taken the text before its
  answer was lost: a dropped connection, a 5xx, or a call that timed out. A
  provider with no `went` fails the text at once instead, since nothing could
  find it later. The text is marked `deliver.unsure` and never handed over
  again; the sender's `went(text, since)` is asked every minute whether the
  provider lists it as sent, and it is delivered once it does. One still
  unlisted after an hour (`LOOK`) is bounced as our fault and reported.
- `Denied`: the provider refused the credentials (a wrong key, or an address its
  allowlist does not name). Its message says how the account's owner mends it;
  it is bounced and reported like any other error, and a host that holds the
  credential as a connection marks the connection broken.
- any other error: the text is bounced and the error thrown to the host's
  reporter.

```ts
import { type Provider, sender } from '@yaks/phone'
import { equal } from '@yaks/testing'

const acme: Provider = {
  sender: () => ({ send: () => Promise.resolve({ id: 'a1' }) }),
}
const out = sender({ via: 'acme', number: '+12695550100' }, acme)
equal(await out.send({ to: '+12695550142', text: 'Hi' }), {
  id: 'a1',
  via: 'acme',
  from: '+12695550100',
})
```

This package names no provider. Provider adapters live in
[@yaks/telnyx](../telnyx/README.md), [@yaks/voipms](../voipms/README.md) and
[@yaks/pinnacle](../pinnacle/README.md). Each exports `provider`, its `Provider`
given as data: `sender(options)` returns this package's `Sender`; verified
webhook providers also supply `scheme` for @yaks/hook and `heard(event)` for
normalized events. `observe` in a transport's options hears how the provider
answers ([@yaks/outside](../outside/README.md)); a provider plugin takes its
host's. `sender(options, provider)` attaches the selected transport to receipts.
Provider HTTP fields never become graph components.

Each provider package is also a plugin a config names, built from
`@yaks/phone/plugin`: `texters(via, provider)` is its graph facet, lending the
host a phone under its name (`host.texters`), and `routes(via, provider)` its
routes facet, the webhook door. `lent(via, provider, options)` is that `Phone`:
a texter built from its options at every text, and `waiting()` until they carry
what the provider `needs`. Beside sending it offers what a host that is no graph
asks of the provider: `transport()`, its options now; `from()`, the number it
texts from; `over(more)`, the same phone with more settings laid on its options,
such as a number of its own; `hear(request)`, its webhook verified with its
door's key; for a provider that takes calls, `caller()` and `line`; and, for one
a person connects a number of their own through, `own`.

```ts
import type { Provider } from '@yaks/phone'
import { lent, texters } from '@yaks/phone/plugin'
import { equal } from '@yaks/testing'

const acme: Provider = {
  needs: ['key'],
  sender: () => ({ send: () => Promise.resolve({ id: 'a1' }) }),
}
const phone = lent('acme', acme, { number: '+12695550100' })
equal(!!phone.waiting?.(), true) // it has no key yet
equal(await phone.over({ key: 'k1' }).from(), '+12695550100')
equal(Object.keys(texters('acme', acme)(null)), ['acme'])
```

A provider's `own` (`Own`) says how: the field of the person's connection each
setting is read from (`fields`), their `Account` opened with those settings
alone (a `Sender` with `lines()`, the numbers it holds as
`Held{number, sms,
label, callback}`, and `point(number, url?)`, which sends a
number's texts to a URL, or to none without one), the query its callback fills
in (`callback`), what a callback said (`called(query)`), and the words a person
is told when their settings open nothing or none of the numbers texts (`said`).

`stash()` keeps texts in `sent` with `last()`, and answers receipts `stash-1`,
`stash-2`, …; `stash({ block })` and `stash({ refuse })` reject every text.

`sending({ sender })` is the `text_post` effect's handler: after the write
commits, it claims `deliver.tried`, hands the text over once, and writes the
outcome back. The claim is on record before the texter is called, in a worker
too, so a text cut off before its outcome is not handed over again. Nobody is
texted before they agree: a text to someone with no `sms_consent` is bounced,
never handed over, and reports nothing. The `./effects` facet sends through the
texter lent under the config's `sender.via` (`host.texters`), by the host or a
provider plugin, or keeps texts in memory for `stash`. A sender that reads
consent from another directory can provide `agreed(person)` to `sending`. Each
attempt checks the current number against the intended recipient. Mail and texts
share
[delivery status and Unsend](../mail/README.md#checking-or-withdrawing-a-send).
A text waits, with the reason on `deliver.waiting`, while nothing lends that
name or the texter is `waiting()`.

`@yaks/phone/tools` is the tool `text_send`: it texts a person here who wears a
`phone{number}` and an `sms_consent`, named by id or by that number, by writing
a text that asks to go, and refuses anyone else. The texter the config names
sends it, from its own number. A reply arrives as a `text` from their number,
and @yaks/session's `session_texted` knocks the session that texted them. Before
it goes, its first call answers with everything the person was sent, letters and
texts, with their replies (@yaks/mail's `sentTo`), and writes nothing; the call
that hands back that history's `seen` mark sends.

```ts
import { docDoc, docs } from '@yaks/doc'
import { type Bundle, graph, mint } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import { consentEid, phoneDoc } from '@yaks/phone'
import { runs } from '@yaks/phone/tools'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

const vocab = loadVocab([docDoc, mailDoc, phoneDoc])
const g = graph({ vocab, storage: ram(vocab), plugins: [docs()] })
const ana = mint()
await g.apply([
  { entity: { eid: ana }, phone: { number: '+12695550142' } },
  {
    entity: { eid: consentEid(ana) },
    sms_consent: {
      person: ana,
      consent: 'Text me.',
      at: '2026-11-04T00:00:00Z',
    },
  },
])
const call = {
  entity: { eid: mint() },
  call: { args: { to: ana, body: 'Deployed.' } },
}
await g.apply(await runs().text_send!(call, g) as Bundle[])
equal((await g.read('.text&.deliver')).length, 1)
```

## The owner's copy

With `copy`, the owner's addresses, in its options, every text sent and every
text that arrived is copied to the first of them as a letter from the address
`copyFrom`, by the `text_copy` effect, unless the other party is the person
wearing that address as their `email{address}`. It is the texting half of
@yaks/mail's `bcc`: the owner holds every conversation their agents have, letter
or text, in one inbox. The copies of one conversation are one thread, each
answering the copy before it.

```json
{
  "use": "@yaks/phone",
  "with": {
    "sender": { "via": "voipms" },
    "copy": ["owner@example.com"],
    "copyFrom": "texts@bot.example.com"
  }
}
```

```ts
import { docDoc, docs } from '@yaks/doc'
import { effects } from '@yaks/effects'
import { graph, mint } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import { consentEid, phoneDoc } from '@yaks/phone'
import { effects as texting } from '@yaks/phone/effects'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

const vocab = loadVocab([docDoc, mailDoc, phoneDoc])
const fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
const g = graph({ vocab, storage: ram(vocab), plugins: [fx, docs()] })
fx.handle(texting(null, {
  sender: { via: 'stash' },
  copy: ['owner@example.com'],
  copyFrom: 'texts@bot.example.com',
}))
const ana = mint()
await g.apply([
  { entity: { eid: ana }, phone: { number: '+12695550142' } },
  {
    entity: { eid: consentEid(ana) },
    sms_consent: {
      person: ana,
      consent: 'Text me.',
      at: '2026-11-04T00:00:00Z',
    },
  },
  {
    entity: { eid: mint() },
    doc: { body: 'Hi' },
    text: {},
    deliver: { to: ana },
  },
])
const [letter] = await g.read('.mail&?doc')
equal(letter.mail?.from, 'texts@bot.example.com')
equal(String(letter.doc?.title).startsWith('Texts with '), true)
```

## Receiving

`keyword(text)` recognizes the carrier keywords, each the whole text in any
case: JOIN, START and YES opt in (`start`; YES only from a number that said
STOP), STOP, STOPALL, END, CANCEL, UNSUBSCRIBE and QUIT opt out (`stop`), HELP
and INFO ask who is texting (`help`). `replies(name, own, office)` is what a
number answers each with: its own `keyword_replies`, and defaults naming `name`
for any it lacks. A host answers a keyword at once, before anything else reads
the text. `echo(arrival)` says a text reached the number that sent it, which a
host that answers texts leaves unread: its answer would come back the same way.
`kept(arrival, people, stopped)` records the message and updates consent using
the same shapes for every provider; `hasStopped(read, { from, except })` reads
whether the number had said STOP before it, which decides what a YES means.
`settled(outcome, sent)` records a failed delivery. An opaque `text.message_id`
is scoped by `text.via`, so different providers cannot settle each other's
texts. `arrivalEid(id, via)` derives a text's identity from both.

```ts
import { arrivalEid, echo, kept, keyword, othersIn, thread } from '@yaks/phone'
import { equal } from '@yaks/testing'

equal([keyword(' Stop.'), keyword('yes', false)], ['stop', null])
const arrival = {
  id: 'm1',
  via: 'acme',
  from: '+12695550142',
  to: '+12695550100',
  text: 'STOP',
  at: '2026-01-01T00:00:00Z',
  rcs: false,
}
// The text itself, and the removal of the sender's consent.
const rows = kept(arrival, ['ana'])
equal(rows[0].entity.eid, arrivalEid('m1', 'acme'))
equal(rows.slice(1).every((row) => row.sms_consent === null), true)
equal(echo(arrival), false)
equal(thread(arrival), ['+12695550100', '+12695550142'])
equal(
  othersIn(arrival, ['+12695550142', '+12695550100', '+12695550199']),
  ['+12695550199'],
)
```

For an automatic keyword reply, a trusted caller writes
`confirmation(arrival, body)` beside `kept(arrival, people)` in one transaction.
The answer uses the same queue as other texts, even when STOP just removed
consent. The server stamp covers the exact answer and both numbers, so an edited
message needs its own consent. A duplicate webhook names the same reply.

`returnPath(text)` is the way back to whoever sent a received one-to-one SMS,
and `replyText(text, body)` the one answer to it, addressed that way.

```ts
import { confirmation, replies, replyText, returnPath } from '@yaks/phone'
import { equal } from '@yaks/testing'

const received = {
  entity: { eid: 'in' },
  text: {
    at: '2026-01-01T00:00:00Z',
    message_id: 'm1',
    via: 'acme',
    from: '+12695550142',
    to: '+12695550100',
  },
}
const path = { to: '+12695550142', from: '+12695550100', via: 'acme' }
equal(returnPath(received), path)
equal(replyText(received, 'On it.')?.text, { ...path, reply_to: 'in' })

const stop = confirmation(
  {
    id: 'm2',
    ...path,
    from: path.to,
    to: path.from,
    text: 'STOP',
    at: '',
    rcs: false,
  },
  replies('Oak Hall').stop,
)
equal((stop.doc as { body: string }).body.startsWith('Oak Hall:'), true)
```

An arrival said in a group text carries `group`: everyone else in it, besides
its sender and the number it reached (`othersIn` reads them from every number a
provider says took part). `thread(arrival)` is everyone in its thread, sorted,
the same whoever in it speaks. A `Text` with `group` goes to them all as one
group message; only a provider that hears group texts is given one. US carriers
carry group texts on long codes only, never on a toll-free number.

A provider plugin's door verifies its webhook before decoding it. Compose the
provider plugin beside @yaks/phone and pass it its credentials and door:

```json
[
  {
    "use": "@yaks/pinnacle",
    "with": {
      "key": { "secret": "PINNACLE_API_KEY" },
      "number": "+12695550100",
      "door": { "key": { "secret": "PINNACLE_SIGNING_SECRET" } }
    }
  },
  { "use": "@yaks/phone", "with": { "sender": { "via": "pinnacle" } } }
]
```

The webhook path defaults to `/<via>/webhook`; `door.path` chooses another. A
provider that signs nothing and calls a URL instead (its `own.called`, as
voip.ms does) is answered at `GET /<via>/<door.key>?<own.callback>`: the key in
the path is what says the call is the provider's, and the host points the
number's callback there. Telnyx uses a base64 public key and Ed25519. Pinnacle
authenticates its `PINNACLE-SIGNING-SECRET` header against the configured
webhook secret; it does not sign the body. The callback route marks its path
sensitive, so failure reports keep the route pattern rather than its key.
voip.ms callbacks use a host-authenticated URL.

A host's config names each provider plugin with its credentials, and
`sender.via` selects the phone texts go through. The provider's credentials stay
with the host. Text rows, delivery outcomes and opt-outs have the same shape for
every provider.

## Numbers

A provider that sells numbers adds `numbers(options)` beside its sender, and the
`Phone` its plugin lends offers it as `numbers()`, on the account and profile
the phone texts through. `Numbers` is:

- `find(search)`: what is on offer (`tollFree`, `area`, `region` and `city`,
  `contains`, an exact `number` to quote it, `limit`), each
  `Offer{number,
  upfront, monthly, currency, sms, voice, place}`, `place`
  where it is local to.
- `buy(number)`: a number on offer onto the account, its texts on the phone's
  profile; `Bought{number, order, status}`, `pending` until it is held. Buying a
  number already bought onto the account for this use completes it.
- `point(number, callback)`, for a provider that sends each number's texts to a
  URL of its own: sends a held number's texts to `callback`.
- `release(number)`: a held number given back.
- `verify(form)`: files a `TollFree` verification, the carriers' own fields (the
  business, its kind and registration, a contact, the use case, a sample, the
  volume and how people opt in), and `verification(id)` reads one:
  `Verification{id, number, status, said, reason}`, where `status` is `pending`,
  `needed` (waiting on the sender), `verified` or `rejected` and `said` is the
  provider's word.
- `login(number)`, for a provider whose numbers' calls ring a softphone: its SIP
  sign-in, `Login{server, user, password}`.
- `allow(number, ways)`, for the same provider: lets the number's calls go only
  `Ways{in, out}`, its sign-in left as it is. A provider whose calls ring a
  webhook routes a number that has no route to the application the config names
  in `calls`.

A config entry's `sells` (`local`, `toll_free`) says which numbers a host buys
through that provider.

`shelf(offers)` keeps numbers in memory: bought ones in `held`, and filed
verifications in `filed`, pending until a test changes one.

```ts
import { shelf } from '@yaks/phone'
import { equal } from '@yaks/testing'

const numbers = shelf([{
  number: '+18005550100',
  upfront: 1,
  monthly: 2,
  currency: 'USD',
  sms: true,
  voice: true,
}])
const offers = await numbers.find({ tollFree: true })
equal(offers.map((o) => o.number), ['+18005550100'])
await numbers.buy('+18005550100')
equal([...numbers.held], ['+18005550100'])
await numbers.release('+18005550100')
equal(numbers.held.size, 0)
```

## A space's own numbers

A host that resells numbers lends them to each space: `number_find`,
`number_buy`, `number_assign`, `number_release`, `number_verify` and
`number_status`, `named` in `@yaks/phone/vocab` and run by `@yaks/phone/tools`
where a host lends their reach. A number is bought through the lent phone whose
`sells` names its kind, held as a `phone_line` row in the host's directory, and
worn as `phone{number}` by the space or app that texts from it. Who answers
calls to it is apart from that: where `number_assign`'s `calls` pointed them,
else the Operator while the space itself wears the number (`answerer`). What the
tools read of a space, an app, the directory and the caller, the host lends them
as their `reach` option (`Numbering`).

`@yaks/phone/resale` is what a space pays over the provider's charges
(`MARKUP`): for a number (`numberPrice`) and for each minute and text (`usage`).
It also says what a number's line approves it for (`uses`) and whether it is a
public line (`many`).

```ts
import { numberPrice, usage } from '@yaks/phone/resale'
import { equal } from '@yaks/testing'

equal(numberPrice({ upfront: 0.4, monthly: 1.1 }), {
  upfront: 0.4,
  monthly: 2.1,
})
equal(usage(0.008), 0.01)
```

## Consent to texts

`agreeing(words)` from `@yaks/phone/consent-rows` makes the rows that agree to
texts under a consent box's words: the person's `phone{number}` and their
`sms_consent`. A number that is not a US mobile, or an unticked box, is refused.

```ts
import { agreeing } from '@yaks/phone/consent-rows'
import { equal } from '@yaks/testing'

let texts = agreeing('I agree to receive texts.')
let [phone] = texts('ana', '(269) 555-0142', true)
equal(phone.phone, { number: '+12695550142' })
```

`TextsCard` of `@yaks/phone/ui` is where a person agrees, changes their number
or stops texts, and finds the numbers to text and call: a card of
[@yaks/ui](../ui/README.md)'s parts holding the fields `number`, `agreed` and
`code`. The host gives the consent box's words and the form that holds the card,
and its script answers `[data-reveal]` and `[data-stop-texts]`.

## Calls

A provider that takes calls adds `caller(options)` and `line` beside its sender,
and its `heard(event)` also answers `ring{id, from, to, at}` when a call comes
in and `ended{id}` when one hangs up, so the webhook that brings texts brings
calls too.

- `Caller` is `answer(id, stream)`, which picks up and streams the call's audio
  both ways over the WebSocket at `stream`, `reject(id)` and `hangup(id)`.
  `held(id)` says whether a call is still on. `greet(id, words)` picks up only
  to say `words`: the webhook then hears `greeting{id, words}`, which the host
  answers with `say(id, words)`, and `greeting{id}` once they are said, which it
  answers with `hangup(id)`.
- `Line` is the stream's wire format: its `format` (μ-law at 8 kHz), `perMinute`
  for an answered minute, `frame(data)` reading a frame as `start{call}`,
  `audio`, `stop` or `played`, and the frames `play(audio)`, `clear()` and
  `mark(name)` that a host sends back.
- `attests(headers)`, for a provider whose SIP trunk sends calls on to somebody
  else, reads such a call's headers for the number its carriers vouched the
  caller holds. The host trusts it only as far as it trusts who sent the
  headers. `addressed(header)` is the URI a SIP address header names.

```ts
import { addressed } from '@yaks/phone'
import { attests } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

equal(
  addressed('"Ana" <sip:+12695550142@x;a=b>;tag=1'),
  'sip:+12695550142@x;a=b',
)
equal(
  attests({
    'p-asserted-identity':
      '<sip:+12695550142@sip.telnyx.com;verstat=TN-Validation-Passed>',
  }),
  '+12695550142',
)
```

What a call says and hears is the host's. A `Line` belongs to its provider, such
as @yaks/telnyx's:

```ts
import { line } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

equal(line.frame('{"event":"stop"}'), { stop: true })
equal(JSON.parse(line.clear()), { event: 'clear' })
```

## Exports

| export                       | provides                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@yaks/phone`                | consent, keywords, segments, senders, providers, numbers and calls                                         |
| `@yaks/phone/mobile`         | `mobile`, `e164`, `dialing`                                                                                |
| `@yaks/phone/vocab`          | the component declarations                                                                                 |
| `@yaks/phone/effects`        | `effects(host, options)`: sending texts and the owner's copy                                               |
| `@yaks/phone/plugin`         | `lent`, `texters`, `routes`: what a provider plugin is built from                                          |
| `@yaks/phone/tools`          | `runs()`: `text_send`, and with a `reach` the number tools                                                 |
| `@yaks/phone/number-tools`   | `runs()`: the tools for a space's own numbers                                                              |
| `@yaks/phone/chosen`         | `chosenPhones(host)`: which lent phone a text or call goes through, its number checked before each send    |
| `@yaks/phone/pool`           | `pooled`, `pick`, `pairedApp`: a shared pool of numbers, each texting one person for one app               |
| `@yaks/phone/app-texts`      | `appTexter`, `appArrived`: an app's texts, out and in                                                      |
| `@yaks/phone/opt-out`        | `textControl`, `textStopped`: STOP said to one number                                                      |
| `@yaks/phone/number-trash`   | `binnedNumber`, `restoredNumber`, `numberActs`: a number's trash and its confirmed acts                    |
| `@yaks/phone/number-door`    | `callbackUrl`, `heldDoor`, `slowly`: the URL a provider calls with each text to a number                   |
| `@yaks/phone/number-host`    | `Keeping`: what a host lends the three below                                                               |
| `@yaks/phone/number-voice`   | `claimVoice`, `syncVoice`, `revealVoice`, `ownersLeft`: softphone sign-ins and which ways calls go         |
| `@yaks/phone/number-release` | `returnNumber`, `finishRelease`, `releaseStatus`: giving a number back, retried until the carrier confirms |
| `@yaks/phone/number-upkeep`  | `month`, `orders`, `minutes`, `allowed`, `pointed`: the monthly and hourly work on held numbers            |
| `@yaks/phone/resale`         | `MARKUP`, `numberPrice`, `usage`, `uses`, `many`                                                           |
| `@yaks/phone/ui`             | `TextsCard`, `shown`: where a person agrees to texts, and a number as they read it                         |
| `@yaks/phone/consent-rows`   | `agreeing(words)`: the rows that agree to texts                                                            |

## Limits

This package carries no text itself: a provider package does, such as
[@yaks/telnyx](../telnyx), [@yaks/voipms](../voipms) or
[@yaks/pinnacle](../pinnacle). It hears no call audio and speaks none. Email is
[@yaks/mail](../mail)'s.
