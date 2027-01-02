# @yaks/domains

Domains a person buys through their space. A registry offers a name and its
price; a paid checkout writes an order; the order is registered, attached to the
space or app it serves, and its DNS written, so the person sets nothing up; and
it renews while the space's plan pays.

The core is data and decisions. The package covers the life of an order, the DNS
setup of a domain the person already owns, connecting a domain by its
nameservers, and looking at domains with nobody looking.

## Terms

A **domain name** is a name a registry sells, such as `ada.com`. A **bare name**
is a domain name with nothing in front of it; DNS calls it the apex, and the
code calls it `bare`. A **registry** offers names, registers them and hosts
their DNS. A **zone** is the set of DNS records a provider holds for a domain
name. An **order** is what one paid checkout writes, and an **offer** is one
name as the registry prices it.

**Ports** are the functions the host supplies for everything that reaches
outside: the registry, the graph the order lives in, whether a space pays, how a
name is attached to a place, where a zone's records are written and how a
payment is refunded. The **host** is the program that fills them. A
[space](../member/README.md#terms) is who buys a domain.

## Orders

An order is an [entity](../graph/README.md#data-model). `ordered` writes it, and
`fulfil` works it to the end. This registry and graph are stand-ins in memory:

```ts
import { equal } from '@yaks/testing'
import { fulfil, ordered, type Ports } from '@yaks/domains'
import type { Bundle } from '@yaks/graph'

let rows = new Map<string, Bundle>()
let written: string[] = []
let ports: Ports = {
  registry: {
    search: async () => [],
    check: async () => [],
    registration: async () => null,
    register: async (name) => ({
      name,
      state: 'succeeded',
      expires: '2027-11-19T00:00:00Z',
    }),
    renewing: async () => {},
    zone: async () => 'z1',
  },
  graph: {
    // Every read here is of one order.
    read: async () => [...rows.values()],
    apply: async (bundles) => {
      for (let { $was: _, ...b } of bundles) {
        rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
      }
    },
  },
  paying: async () => true,
  attach: async (name) => [{ type: 'CNAME', name, content: 'example.org' }],
  write: async (zone, records) => {
    written.push(`${zone} ${records[0].type}`)
  },
  refund: async () => 're_1',
}

let order = { name: 'ada.com', space: 's1', cents: 1044, live: true }
await ports.graph.apply([ordered('o1', 'cs_1', order)])
equal(await fulfil(ports, 'o1'), {
  done: 'registered',
  name: 'ada.com',
  expires: '2027-11-19T00:00:00Z',
})
equal(written, ['z1 CNAME'])
// A registered order is left alone.
equal(await fulfil(ports, 'o1'), { done: 'nothing' })
```

## Vocabulary (`./vocab`)

| Component                                                                                                                          | What it records                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `domain_order{name, space, serves, checkout, cents, renews, renewalTerms, live, bought_by}`                                        | a domain a space paid for, written once per checkout; `live` is false for a sandbox payment, which registers nothing                     |
| `domain_registered{at, expires}`                                                                                                   | the registry holds it and it is attached                                                                                                 |
| `domain_refused{at, why}`                                                                                                          | it could not be registered: a sandbox payment, a name another checkout bought first, or the registry's refusal; the payment is owed back |
| `domain_refunded{at, refund}`                                                                                                      | the payment was returned whole                                                                                                           |
| `domain_unplaced{person, at}`                                                                                                      | an order whose space was erased, kept for the person who confirmed it                                                                    |
| `domain_zone{name, space, account, provider, connection, records, wrote, replaced, placed, switched, confirmed, signed, unsigned}` | the platform answers this domain's DNS, for the space that connected it ([`./zone`](#connecting-a-domain-by-its-nameservers-zone))       |
| `domain_choice{order}`                                                                                                             | the order a space chooses for its renewal allowance                                                                                      |
| `domain_credit_used{expires, order}`                                                                                               | the renewal year a space last spent its allowance on                                                                                     |
| `domain_renewal{expires, cents, credit, checkout}`                                                                                 | the current yearly renewal and its quoted price                                                                                          |
| `domain_renewal_paid{expires, order}`                                                                                              | a checkout that paid one renewal                                                                                                         |
| `domain_renewal_refused{at}`                                                                                                       | a checkout whose renewal payment goes back, so it never counts as paid                                                                   |
| `domain_renewal_failing{since, told}`                                                                                              | renewal work that has been throwing, and whether its owner was told                                                                      |
| `domain_courtesy{expires, space}`                                                                                                  | a renewal the platform covers                                                                                                            |

The effects the vocabulary declares, which a host implements, are
`register_domain`, `renew_domains`, `renew_transferred_domain`, `place_domains`,
`renew_domain_order`, `domain_renewals_due`, `keep_domain_zones`,
`sweep_waiting_domains` and `sweep_live_domains`.

## Orders, renewals and offers (`.`)

- `ordered(eid, checkout, order)`: the order's bundle, guarded by `$was` so a
  payment told twice orders once.
- `fulfil(ports, eid)`: reads the registration first, so a retried order never
  registers twice; registers where none was asked; throws `Waiting` (with its
  `retry`) while the registry's workflow runs, an hour apart once it needs a
  person; on success makes the zone, attaches the name and writes its records,
  then marks `domain_registered`. An order it can't register is marked
  `domain_refused`, refunded through the `refund` port and marked
  `domain_refunded`, once however often it runs.
- `renew(ports, space)`: renewal on for every registered name while the space
  pays, off once it doesn't; `failed(eid)` hears which order it threw on.
  `renewOrder(ports, eid)` does one order.
- `stuck(mark, expires, now)`: one more throw of a domain's renewal work: the
  mark to keep, and whether to tell its owner, once, after an hour of retries
  inside the renewal window.
- `place(ports, home)`: a bought name outlives its space. Each order marked
  `domain_unplaced` moves, with the hostnames kept for it, to the space
  `home(person)` answers, serving nothing; while it answers none, the order
  stops renewing and waits.
- `find(registry, typed)`: offers for what a person typed: their spelling, the
  same name under common endings, and the registry's suggestions.
- `suggest(registry, words, limit?)`: names made from words such as a space's
  name, those that can be bought.
- `sold(offer)`: an offer as it is sold here; one priced in a currency other
  than US dollars is not registrable.
- `offerLine(offer)`, `unavailable(offer)` and `dollars(cents)`: a price or a
  refusal as a person reads it.

```ts
import { equal } from '@yaks/testing'
import { offerLine, sold, suggest } from '@yaks/domains'

let offer = { name: 'ada.com', registrable: true, cents: 1117, renews: 1200 }
equal(
  offerLine(offer),
  'ada.com — $11.17 for the first year, $12 per year to renew',
)
equal(sold({ ...offer, currency: 'EUR' }).reason, 'unsupported_currency')

let registry = {
  search: async () => [],
  register: async (name: string) => ({ name, state: 'pending' as const }),
  registration: async () => null,
  renewing: async () => {},
  zone: async () => 'z1',
  check: async (names: string[]) =>
    names.map((name) => ({ name, registrable: true, cents: 1000 })),
}
equal((await suggest(registry, ["Ada's Bakery"], 2)).map((o) => o.name), [
  'adasbakery.com',
  'adasbakery.net',
])
```

A space's plan can include an allowance toward one domain's renewal each year.
`chosen(purchases, choice?)` picks the domain it goes to: the space's choice
while it holds it, else the first it registered. `creditFor` is the amount of
the allowance that applies to a purchase's renewal year, `remaining` what is
left to pay, `covered` whether the platform covers that renewal, and
`RENEWAL_WINDOW` how long before expiry a renewal can be paid.

```ts
import { equal } from '@yaks/testing'
import { chosen, creditFor, remaining } from '@yaks/domains'

let expires = '2027-11-19T00:00:00Z'
let buy = (eid: string, at: string) => ({
  eid,
  at,
  order: {
    name: `${eid}.com`,
    space: 's1',
    checkout: eid,
    cents: 1044,
    live: true,
  },
  registered: { at },
})
let first = buy('ada', '2026-01-01T00:00:00Z')
let purchases = [buy('bo', '2026-02-01T00:00:00Z'), first]

equal(chosen(purchases)?.eid, 'ada')
let credit = creditFor(first, 'ada', 1000, null, expires)
equal(remaining(first, 1200, credit, expires), 200)
```

## Where a domain's DNS is managed (`./dns-hosts`)

- `dnsHostOf(nameservers)`: the DNS provider those nameservers are, or
  undefined. `DNS_HOSTS` lists GoDaddy, Cloudflare, Squarespace, Namecheap (its
  registrar DNS and its shared hosting), Hostinger, Bluehost, HostGator,
  DreamHost, Homestead, Gandi (on its LiveDNS nameservers), Name.com, Wix,
  Network Solutions, Porkbun, Hover, Amazon Route 53 and IONOS.
- `DnsHost.bare`: the record type the provider's form takes for the bare name:
  `CNAME` at Cloudflare, `ALIAS` at Namecheap, Porkbun and Gandi, `ANAME` at
  Name.com. Absent where it takes none.
- `DnsHost.page(zone)`: the page the provider's records are edited on.
- `relative(name, zone)`: a record's name as its zone names it: `@` for the zone
  itself, otherwise what comes before the zone.

Each row of `DNS_HOSTS` says in a comment which of its facts are verified and
which are guessed.

```ts
import { dnsHostOf, relative } from '@yaks/domains/dns-hosts'
import { equal } from '@yaks/testing'
equal(dnsHostOf(['dns1.namecheaphosting.com'])?.title, 'Namecheap')
equal(dnsHostOf(['ada.ns.cloudflare.com'])?.bare, 'CNAME')
equal(relative('www.ada.com', 'ada.com'), 'www')
equal(relative('ada.com', 'ada.com'), '@')
```

## A domain the person already owns (`./attach`)

- `Opened`: what one call reaches, filled by the host: the space (and app) the
  caller named at the standing the tool needs, its `hostname` rows, the custom
  hostname at the provider (`custom`, `provision`, `refresh`), its mail
  (`mail.place`, `mail.setUp`, `mail.read`), the registry's `offers`, the record
  type a bare name's DNS provider takes (`bareType`), and the platform's words
  (`ours`, `platform`, `gated`, `manage`). @yaks/cloudflare/hostnames is a
  provider.
- `./tools` runs `domain_connect`, `domain_attach`, `domain_status`,
  `domain_mail`, `domain_detach` and `domain_search`, declared in `vocab.json`.
  A host lends them `reach.domains(args, standing, app)`, which answers an
  `Opened`.
- `hostname(typed)`: a hostname as a person pastes it, or a refusal; `HOST` is
  its shape.
- `apex(host)` says whether a name is a bare name. One connects by its
  nameservers (`domain_connect`). For an owner who keeps its DNS,
  `domain_attach` and `domain_status` list its records: one sent on to its `www`
  takes the redirect host's addresses and its certificate's record
  (@yaks/redirect), and any other takes a record only where its DNS provider has
  one for it. Without either, `domain_attach` reserves the `hostname` for setup
  without provisioning a new custom hostname or mail domain.
- `ready(mail)`: whether every record a mail domain asked for has arrived.
- `attaching(row, now)`: whether an attach is still at work on a `hostname` row.
  A look at the domain leaves asking for its hostname to that attach.
- `others(rows, name, to?)`: how many other domains are serving, or `null` where
  this one adds none, because it redirects or already serves.
- Attaching or connecting a domain sets up its website only. `domain_mail` turns
  sending from it and receiving at it on and off (`./mail` `turned`), kept as
  `mail_domain{sends, receives}`. Where the platform answers the domain's DNS it
  writes and removes the records; anywhere else its owner is told only the ones
  that use needs. A `www` host takes no mail.

```ts
import { equal } from '@yaks/testing'
import { apex, hostname, others, ready } from '@yaks/domains/attach'

equal(hostname('https://WWW.Ada.com/about'), 'www.ada.com')
equal([apex('ada.com'), apex('www.ada.com')], [true, false])
equal(others([{ name: 'bo.com', serves: 's1' }], 'ada.com'), 1)
equal(ready({ records: [{ type: 'MX', name: 'ada.com', value: 'mx' }] }), false)
```

## Looking DNS up (`./doh`)

- `doh(fetch, api?, {observe?, clock?})`: a `Resolve`,
  `(name, type) => Promise<Reply>`, that asks a DNS over HTTPS server through
  `fetch` and reads its JSON answer. A dropped connection, a 5xx, a 429 or
  REFUSED is asked again, three times at most within five seconds, and a lookup
  still not answered is `Unsent`. Any other status, or a body that is not JSON,
  throws a plain `Error`. `api` is one server or several, asked in turn, and
  defaults to Cloudflare's (`CLOUDFLARE`), then Google's (`GOOGLE`). TXT answers
  are quoted strings from either.
- `answered(reply, name, type)`: the reply, when DNS answered with records or
  "no such name". Any other status throws. SERVFAIL throws `ServFail`: the
  name's own nameservers did not answer, so a host asks again later and files no
  bug. REFUSED throws `Unsent` (`@yaks/host/senders`): the DNS server declined
  the lookup, which is a bug only once it lasts. Every error keeps the reply it
  failed on as its `cause`.
- `nearestZone(names, replies)`: the nearest name above a domain that has
  nameservers, its zone and those nameservers. Throws where a lookup failed.
- `hasMx(reply)`: whether an MX reply names a mail server.
- `plain(name)`: a name as DNS compares it, lowercase and without its dot.

The one network call is the `fetch` handed to `doh`, so a test hands it a fake.

```ts
import { doh, hasMx } from '@yaks/domains/doh'
import { equal } from '@yaks/testing'

let answer = {
  Status: 0,
  Answer: [{ name: 'ada.com', type: 15, data: '10 mx.ada.com.' }],
}
let resolve = doh(() => Promise.resolve(Response.json(answer)))
equal(hasMx(await resolve('ada.com', 'MX')), true)
```

## What a registry says (`./rdap`)

`rdap(fetch, list?, options?)` answers a `Registry`: given a domain, the
`nameservers` its registry names now and its `registrar`, by RDAP. DNS servers
can answer the old nameservers for two days after a switch, and the registry
knows at once. It answers undefined for a domain nobody registered and for an
ending whose registry has no RDAP, such as `.io`, and throws where the registry
failed to answer.

## What a person sets up (`./setup`)

- `toAdd(platform, name, { web, mail, held, coming, bare })`: the records view
  of a name whose owner keeps its DNS, as the Domains page lists it and the
  tools read it out: each record with whether it has `arrived` and its
  `purpose`, the `hint` to leave one alone (`held`) or that one more is being
  prepared (`coming`), and why there is no `mail` record yet. `bare` is the type
  the provider takes at a bare name. `foundWords` says whether a record is there
  yet.
- `lookedUp(resolve, typed)`: what DNS says about a typed name: its `domain`,
  the `zone` that holds its DNS, the provider `host` when it is known, and
  whether the domain takes mail (`email`).
- `planned(typed, found)`: the hostnames to attach. A bare name gives
  `www.<domain>` and the bare name pointing at it; a name below a domain gives
  only itself.
- `mailUses({ at, mail, records, waiting })`: the two ways of email for a
  domain, sending and receiving, each with whether it is on and whether it is
  still waiting on its records.
- `needs(domain, record, uses)`: whether a mail domain on for `uses` needs a
  record. `usesOf(mail)` reads the uses off a mail domain, and one it does not
  say is on.
- `target(eid)`: the token a hostname's site record points at: the 32 hex digits
  of its row's eid, dashes removed.
- `setupOf({ platform, zone, host, hosts, ownership, active, answers })`: the
  setup for a domain. Each record carries its `purpose`, type, name and value,
  and `found`, which the caller gives: the site record once its dns step is
  done, the ownership TXT once its ownership step is done. `setupOf` never asks
  DNS whether a record is found. The site record is at
  `<target>.saas.<platform>`; at the domain name it has the provider's bare
  type, a provider that takes none there gets no record, and one not known gets
  a CNAME. A bare name whose provider takes no record at it gets no record and
  `forwards`. `live` needs every record found and the stage `active`; until
  both, `waiting` says which. DNS answers feed only a `purpose` (a changed
  record) and a `fix`.
- `fix`: two sentences, each from what DNS answered: the name was typed in full,
  so the record landed at `www.<domain>.<domain>`; or another record still holds
  the name. At Cloudflare a proxied record answers with an address (A or AAAA),
  so addresses there make no fix.

```ts
import { mailUses, planned } from '@yaks/domains/setup'
import { equal } from '@yaks/testing'

equal(
  planned('ada.com', { domain: 'ada.com', zone: 'ada.com', email: false }),
  [
    { name: 'www.ada.com' },
    { name: 'ada.com', to: 'www.ada.com' },
  ],
)
equal(
  mailUses({ at: 'ada.com', mail: { receives: false } }).map((u) => [
    u.use,
    u.on,
  ]),
  [['send', true], ['receive', false]],
)
```

- `purposeOf(platform, name, type)`: one plain sentence saying what a record a
  person adds is for. A TXT record lets `platform` confirm that the person
  controls `name`; any other makes `name` show the person's site on `platform`.
  The setup step names each record by it, in place of its type and name.
- `mailPurposeOf(platform, domain, record)`: the same for a record a mail domain
  needs. The MX at `domain` brings its mail to `platform` and one below it
  reports bounces, a TXT lets other mail servers check what `platform` sends,
  and any other record routes part of the mail through it. Read from the type
  and name, so it holds whichever provider carries the domain.
- `lineOf(platform, name, record, now?)`: a record's line: what it is for, or,
  where its name points somewhere else (`now`), the change to make, naming what
  it holds now.
- `elsewhere(host, origin, answers, ours?)`: what `host` points at when that is
  not `origin`, from DNS answers. A name in use keeps its record until the
  platform would serve it at once.
- `leaveBe(platform, name)`: the sentence that says to leave that record alone
  until then. `reading` ends with it when given it as `held`.
- `onlyForwards({ name, to }, host?)`: whether a bare name sent to its `www`
  name is at a DNS provider that takes no record at it. It gets no custom
  hostname and asks for no record; only its mail does.
- `waitingOn(records)`: a sentence for each record (`{type, name?, found?}`) not
  found yet, and none once every one is.
- `reading(records, live, held?)`: the same as lines an assistant can read out.
  Once every record is found, and until the domain is live, the last line is
  `FINISHING`: what is left is the platform's to do.

```ts
import { FINISHING, reading, waitingOn } from '@yaks/domains/setup'
import { equal } from '@yaks/testing'
equal(waitingOn([{ type: 'CNAME', found: true }, { type: 'TXT' }]), [
  'The ownership record has not been found yet.',
])
equal(
  reading([{ type: 'CNAME', found: true }], false),
  `✓ The site record has been found.\n… ${FINISHING}`,
)
```

## Connecting a domain in its owner's own DNS account (`./theirs`)

Where a domain's owner has given the host the use of their account at a DNS
provider, the host adds its records there and no nameserver changes.
@yaks/porkbun is such a provider. The zone was there before and stays, so
`./theirs` holds the provider's `Zones` to these rules:

- Nothing is written until the owner agrees (`domain_zone.confirmed`), and the
  call that agrees counts only after one that listed the changes.
- Each record the host writes is kept in `domain_zone.wrote`, and each one it
  takes out to make way in `domain_zone.replaced`. A record already there is
  never counted as the host's.
- Releasing the domain removes what was written and puts back what was replaced,
  unless the owner has pointed that name somewhere since. Releasing one name
  does so for that name alone.
- Once every record is in place (`domain_zone.placed`), nothing more is written
  unless the owner agrees again: what they change after that is theirs.

What it exports:

- `theirs(zones, book)`: a provider's `Zones` held to those rules, `book`
  reading and keeping the claim's `wrote` and `replaced`.
- `claimed(ports, { name, space, where, confirmed })`: claim the domain for a
  space, and answer whether its owner has agreed. `where` is the provider and
  the space's connection to the account.
- `proposed(ports, { name, space })`: the records to `add` and to `drop`, proofs
  of ownership and mail included, for the owner to go over.
- `handedOver(ports, { provider, zones }, { name, space })`: the way from here
  to the host's nameservers. It copies every record the account lists into
  `zones` and moves the claim there, its agreement cleared. The owner's zone is
  left as it is and answers until the nameservers change, which `./zone`'s
  `connected` offers once they agree to the records copied.

`./zone`'s `checked` then makes the changes, and its `stands` answers `agree`
while the owner has not agreed and `placing` until the site answers.

## Keeping a copy of a zone at another provider (`./mirror`)

`mirrored(to, name, records)` brings a second provider's zone for a domain to
exactly `records`, making it where there is none. If the first provider is lost,
naming the second's nameservers at the registrar brings the domain back. Once
the domain uses the copy it is never written, and an empty list of records is
refused rather than emptying it. yaks.app keeps its own zone this way.

## Approving records at a DNS provider (`./connect`)

[Domain Connect](https://www.domainconnect.org) lets a person who keeps their
DNS approve our records at their own DNS provider, which then writes them. Each
provider holds copies of our templates, in `templates/`, and offers the ones it
has accepted. There is one for each choice: `website`, `sending` and
`receiving`. `website-cname` is the website at a name that takes a `CNAME`.

- `offers(ports, zone)`: the zone's provider and which templates it offers, or
  null. The `_domainconnect` record names the host asked. It is the customer's
  to write, so only a plain host with an optional path is asked, over https.
- `links(offers, key, zone, domain, listed)`: a signed link for each choice. A
  link is made only when the template writes exactly the listed records that
  have not arrived. Otherwise the person copies them.
- `signingKey(pem)`: the key links are signed with. `keyRecords(pem, domain)` is
  its public half as the TXT records at `_dcpubkeyv1` under the templates'
  `syncPubKeyDomain`.

```ts
import { equal } from '@yaks/testing'
import { filled, TEMPLATES } from '@yaks/domains/connect'

let origin = 'origin.saas.yaks.app'
let www = { type: 'CNAME', name: 'www.ada.com', value: origin }
equal(filled(TEMPLATES.website[0], 'ada.com', [www]), {
  groupId: 'www',
  vars: {},
})
equal(filled(TEMPLATES.send[0], 'ada.com', [www]), undefined)
```

A link says nothing of what was written: the records are still looked for in
DNS. The asynchronous (OAuth) flow is not implemented, and a link names no page
to return to.

## Connecting a domain by its nameservers (`./zone`)

A domain someone already owns is connected the way a bought one is: yaks.app
makes a zone for it, copies in the records the domain answers today, and the
person's one action is to switch the nameservers at their registrar. `./zone` is
the pure core of that. DNS lookups come in as the `Resolve` of `./doh`, and the
DNS provider holding the zones as the `Zones` port, which @yaks/cloudflare/zones
fills.

- `Zones`: `standing(name)` (the zone's id, whether it is `active` and whether
  it ever was (`activated`), its `nameservers` and the domain's `registrar`),
  `make(name)` (a `Standing`, or `{ held: true }` for a domain another account
  will not release; it throws `Full` where the account takes no more),
  `remove(id)`, `scan(id)`, `list(id)`, `write(id, records)` and
  `unwrite(id, records)`. @yaks/cloudflare and @yaks/bunny each fill it, and
  `domain_zone.provider` says which holds a domain's zone. `domain_zone.records`
  is the host's own copy of the zone, taken at each look, so it can be written
  at another provider. A provider whose bare names cannot be pointed at the site
  answers `redirects()`, the addresses of a host (@yaks/redirect) that sends
  them on to `www`. A bare name is pointed there only once that host has a
  certificate for it (`redirect_certificate{record, ready}` on its hostname).
- `surveyed(resolve, domain)`: the live records worth keeping, as
  `{ records, email, dnssec, unread }`: at the bare name MX, TXT, A, AAAA and
  CAA; the names sites, mail programs and phones commonly use (`www`, `mail`,
  `imap`, `webmail`, `calendar`, `autodiscover` and more); SRV records for mail,
  calendars, contacts and calls; `_dmarc`, `_mta-sts` and the DKIM names of
  common mail providers; and every name inside the domain those records lead to,
  such as its own mail server. A domain that answers for any name keeps that
  record as `*.<domain>`, and guessed names that only repeat it are left out.
  `dnssec` is whether the registry holds a DS record, and `unread` lists the
  lookups DNS did not answer. DNS lists no names, so one nothing points at is
  not found: the person is asked what else uses the domain.
- `lacking(live, zone, domain)`: the live records the zone does not hold,
  compared as DNS compares them (names by `plain`, TXT without its quotes). The
  addresses and alias at the bare name and `www` are left out, because the site
  moves to yaks.app; `connected` carries those across itself.
- `stands({ zone, live, lacking, dnssec, host, clearing, confirmed })`:
  `prepare`, `dnssec`, `clearing`, `confirm`, `switch`, `finishing`, `live` or
  `held`. The nameservers are given from `switch` on: once the owner has gone
  over the records found (`confirmed`), and a day after DNSSEC, where it was on,
  is first seen off, since DNS servers can hold its record that long. `live` is
  the nameservers DNS answers now, and `host` whether the site answers at the
  domain.
- `said(stands, { domain, registrar })`: that as one sentence for a person.
- `connected(ports, { name, space, confirmed })`: the whole prepare step: write
  `domain_zone`, find or make the zone, scan, survey, and write what is lacking.
  While the zone is pending it copies the addresses and alias at the bare name
  and `www` too, unproxied, so the old site still answers after the nameservers
  change. It answers `{ stands, nameservers, registrar, email, lacking }`,
  `lacking` being what the zone could not be given. A second run makes and
  writes nothing, and a run cut off part way finishes. Refused, with nothing
  changed: a domain another space connected or bought, and a zone already on the
  account that no row says was made for `space`. No zone is removed to make
  room: where the account takes no more, `Full` is thrown, and which zone makes
  way is a person's to decide.
- `settled(ports, {name, space}, zone, records)`: once the zone is active,
  attach each hostname `space` has at the domain and write its proofs. A name
  that shows nothing moves at once. Names still showing the old site wait until
  all would serve over HTTPS at once, since one can be an alias of the other;
  their certificates are validated by TXT meanwhile. Then the name that serves
  moves before the one that sends to it: the old records come out of the zone
  and our CNAME goes in, the old ones going back if that write fails. A hostname
  whose CNAME already points at `ports.origin` is left alone.
- `checked(ports, {name, space})`: a look at a connected domain, which
  `domain_status` reads out: `stands` and `said`, the nameservers to set and the
  ones `seen`, whether `https://<domain>/` and `https://www.<domain>/` answer,
  and the zone's MX and TXT records DNS no longer answers (`mail.gone`). It runs
  `settled` when the zone is active.
- `kept(ports, {eid, name, space, since}, now)`: the same with nobody looking,
  run hourly by the host over `.domain_zone` rows. An active zone is settled.
  One that has been active and is not now is left as it is, for the provider to
  drop in its own time. One never active and pending past 25 days (`STALE`) is
  removed, unless the domain names its nameservers by now. Once a zone is gone,
  removed here (`putAway`) or by the provider (`dropped`), its `domain_zone` is
  removed. Hostnames still pending that nobody was asked to prove are deleted
  with it; any other stays, and the note names it. The owners are told where the
  space held a name of the domain. One written in the last hour with no zone yet
  is left. A detached domain's (`trashed`) is left while its zone stands, then
  removed with nobody told.
- `zoneAt(graph, {name, space})`: the zone made for `space` that `name` is in,
  and whether another hostname at the domain, attached or in the trash, still
  uses it.
- `unzoned(ports, {name, space, records})`: as `space` releases a name for good,
  remove its `records` from the zone made for the space. Once no other hostname
  uses the zone, remove the zone and its `domain_zone` instead. Any other zone
  is left: another space's, one no row names, and a bought domain's. A space
  being erased (`closing`) takes the zone whichever names use it. Its owner is
  told `unanswered(domain)` before they confirm.
- `domain_connect` (`./attach`) runs `connected`, then writes the two hostname
  rows: `www.<domain>` serving and the bare name sending to it, or the other way
  round where `https://www.<domain>/` redirects to the bare name today, since a
  browser that kept that redirect would loop. Where the account takes no more
  zones, the caller is told so and the host's tracker hears. `domain_detach` of
  a connected domain puts its `domain_zone` in the trash, still saying whose the
  zone is, and leaves the zone, so its records go on answering. `domain_connect`
  again takes it out.

```ts
import { lacking, said, stands } from '@yaks/domains/zone'
import { equal } from '@yaks/testing'

let zone = { id: 'z1', active: false, nameservers: ['ada.ns.cloudflare.com'] }
let mx = { type: 'MX', name: 'ada.com', content: 'mx.ada.com', priority: 10 }
let site = { type: 'A', name: 'ada.com', content: '203.0.113.7' }
equal(lacking([mx, site], [], 'ada.com'), [mx])

let read = {
  zone,
  live: ['ns1.old.example'],
  lacking: [],
  host: false,
  confirmed: true,
}
equal(stands({ ...read, dnssec: true }), 'dnssec')
equal(stands({ ...read, dnssec: false }), 'switch')
equal(
  said('switch', { domain: 'ada.com', registrar: 'Namecheap' }),
  'Waiting for the nameservers to change at Namecheap',
)
```

## Looking at domains with nobody looking (`./sweep`)

A hostname's setup moves forward only when something looks at it, so the host
also sweeps every hostname on a schedule. A hostname is **live** once it is
`active` and shown to be its owner's (`live`), which is also what a host asks
before it serves a place there.

`sweeping(ports)` gives the handlers of two effects the vocabulary declares:
`sweep_waiting_domains` looks at each attached hostname that is not live, and
`sweep_live_domains` at each that is. A platform runs the first daily, so a name
whose records arrived goes live and one its provider dropped is set up again,
and the second weekly, so a live name dropped or refused a certificate is
noticed. A hostname of a domain connected by its nameservers waits for the
switch (`./zone`), and one that serves nothing, or is in the trash, is left.

```ts
import { equal } from '@yaks/testing'
import { live, sweeping } from '@yaks/domains/sweep'

equal(live({ stage: 'active', verification: {} }), false)

let looked: string[] = []
await sweeping({
  hosts: async () => [
    { name: 'ada.com', serves: 'app', stage: 'active', verified: 'then' },
    { name: 'www.ada.com', serves: 'app', stage: 'pending', verification: {} },
  ],
  zones: async () => [],
  standing: async (name) => name,
  look: async (name) => looked.push(name),
  failed: () => {},
}).sweep_waiting_domains()
equal(looked, ['www.ada.com'])
```

## A space's domains

What a space that bought a domain sees and is told. Each module takes what it
needs of spaces, plans and addresses from its host; yaks.app's is
`@yaks/platform/domain-host`.

- `./pages` draws the Domains page: `domainsPage(host, apps, page)` lists the
  domains owned (the app each opens, whether its website and email work, and any
  records to add elsewhere), the form that connects one bought elsewhere and the
  search, and `domainRenewals` the renewals due. The host (`DomainHost`) says
  where the pages link and which renewal a plan includes.
- `./settings` is the page's words: where each domain stands (`domainDetails`),
  and what a person asks to connect one (`connectAsk`).
- `./renewing` works the annual renewal: what a space owes past its plan's
  credit (`creditOf`, `prepareRenewal`), the receipt a payment leaves, and what
  its owners are told. `Renewing` is what the host lends.
- `./transfer` decides a domain's offer to another space and its answer
  (`decide`), inside the write's transaction.
- `./erasure` says which of a person's spaces takes a domain kept from an erased
  one (`home`), and what they are told.

```ts
import { connectAsk } from '@yaks/domains/settings'
import { equal } from '@yaks/testing'

equal(connectAsk(' ada.com ', true), 'Connect ada.com to this space')
```
