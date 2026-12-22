# @yaks/domains

Domains a person buys through their space. A registry offers a name and its
price; a paid checkout writes an order; the order is registered, attached to the
space or app it serves, and its DNS written, so the person sets nothing up; and
it renews while the space's plan pays.

The core is data and decisions. Everything that reaches outside goes through
`Ports`, which the host fills: a `Registry` (@yaks/cloudflare/registrar is one),
the graph the order lives in, whether a space pays, how a name is attached to a
place, where a zone's records are written, and how a payment is refunded.
yaks.app fills them in workers/yak `facets/domains-effects.ts`.

## Vocabulary (`./vocab`)

- `domain_order{name, space, serves, checkout, cents, live}`: a domain a space
  paid for, written once per checkout (`ordered`); `live` is false for a sandbox
  payment, which registers nothing.
- `domain_registered{at, expires}`: the registry holds it and it is attached.
- `domain_refused{at, why}`: it could not be registered (a sandbox payment, a
  name another checkout bought first, or the registry's refusal); the payment is
  owed back.
- `domain_refunded{at, refund}`: the payment was returned whole.
- `register_domain`: the effect that works an order through `fulfil`.
- `renew_domains`: the effect that runs `renew` when a space's `plan` changes.

## Exports (`.`)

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
  pays, off once it doesn't.
- `sold(offer)`: an offer as it is sold here. The plan pays every renewal, so a
  name that renews above `RENEWS_AT_MOST` ($30) is not registrable.
- `offerLine(offer)` and `dollars(cents)`: a price as a person reads it.

## Where a domain's DNS is managed (`./dns-hosts`)

- `dnsHostOf(nameservers)`: the DNS provider those nameservers are, or
  undefined. `DNS_HOSTS` lists GoDaddy, Cloudflare, Squarespace, Namecheap (its
  registrar DNS and its shared hosting), Hostinger, Bluehost, HostGator,
  DreamHost, Homestead, Gandi (on its LiveDNS nameservers), Name.com, Wix,
  Network Solutions, Porkbun, Hover, Amazon Route 53 and IONOS.
- `DnsHost.bare`: how the provider points the domain name, the one with no
  `www`, at the site. `{ type }` is the record type its form takes for the
  domain name: `CNAME` at Cloudflare, `ALIAS` at Namecheap, Porkbun and Gandi,
  `ANAME` at Name.com. `{ forward }` is the Markdown for the provider's own
  forwarding setting, which sends the domain to `https://www.<domain>`.
- `forwardOf(domain, host?)`: the Markdown for sending a domain name to www at
  its DNS provider: `DnsHost.redirect` where a provider that takes a record
  there also has a redirect of its own (Namecheap), else its `bare.forward`,
  else what to look for.
- `DnsHost.where(zone)` and `DnsHost.page(zone)`: how to add a record in the
  provider's panel, and the page it is on.
- `relative(name, zone)`: a record's name as its zone names it: `@` for the zone
  itself, otherwise what comes before the zone.
- `pointAt(records, zone, host?)`: the records as the provider names them, and
  the directions. `workers/yak/domains.ts` still calls it; it goes once that
  caller moves to `bare`.

Each row of `DNS_HOSTS` says in a comment which of its facts are verified and
which are guessed.

```ts
import { dnsHostOf } from '@yaks/domains/dns-hosts'
import { equal } from '@yaks/testing'
equal(dnsHostOf(['dns1.namecheaphosting.com'])?.title, 'Namecheap')
equal(dnsHostOf(['ada.ns.cloudflare.com'])?.bare, { type: 'CNAME' })
```

## A domain the person already owns (`./attach`)

- `domainTools(host)`: the connector's `domain_attach`, `domain_status`,
  `domain_detach` and `domain_search`, each a row with its name, input and
  `run`; the host gives each its title and description.
  `host.open(ctx, args,
  standing, app)` answers an `Opened` for one call: the
  space (and app) the caller named at the standing the tool needs, its
  `hostname` rows, the custom hostname at the provider (`custom`, `provision`,
  `refresh`), its mail (`mail.place`, `mail.setUp`, `mail.read`), the registry's
  `offers`, and the platform's words (`ours`, `gated`, `manage`). yaks.app fills
  it in workers/yak `tools.ts`; @yaks/cloudflare/hostnames is its provider.
- `hostname(typed)`: a hostname as a person pastes it, or a refusal; `HOST` is
  its shape.
- `apex(host)` says whether a name is a domain's apex, where DNS allows no
  CNAME, and `APEX_WAYS` what to do there.
- `ready(mail)`: whether every record a mail domain asked for has arrived.
- `attaching(row, now)`: whether an attach is still at work on a `hostname` row.
  A look at the domain leaves asking for its hostname to that attach.
- `bareOf(host)`: the domain name a `www` host stands for. A `www` host takes no
  mail, so attaching one sets none up.

## Looking DNS up (`./doh`)

- `doh(fetch, api?)`: a `Resolve`, `(name, type) => Promise<Reply>`, that asks a
  DNS over HTTPS server through `fetch` and reads its JSON answer. It throws
  when the server answers anything but 2xx. The server defaults to Cloudflare's,
  as `CLOUDFLARE`.
- `nearestZone(names, replies)`: the nearest name above a domain that has
  nameservers, its zone and those nameservers.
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

## What a person sets up (`./setup`)

- `lookedUp(resolve, typed)`: what DNS says about a typed name: its `domain`,
  the `zone` that holds its DNS, the provider `host` when it is known, and
  whether the domain takes mail (`email`).
- `planned(typed, found)`: the hostnames to attach. A domain's bare name gives
  `www.<domain>` and the bare name pointing at it; a name below a domain gives
  only itself.
- `mailChoices(found)`: where mail can go. A domain that takes mail keeps it at
  `mail.<domain>`. One that takes none is offered the bare domain first, then
  `mail.<domain>`, then none.
- `target(eid)`: the token a hostname's site record points at: the 32 hex digits
  of its row's eid, dashes removed.
- `setupOf({ platform, zone, host, hosts, answers, connect? })`: the setup for a
  domain. Each record carries its `purpose`, type, name and value, whether DNS
  has it (`found`), and a `fix` where DNS says why it is not there. The site
  record is a CNAME from the name to `<target>.saas.<platform>`. Where the
  domain name takes a record, that record is at `@`; where the provider only
  forwards, the forwarding steps come as `forward`. A provider not in the table
  gets the generic steps. `connect` is passed in; nothing here looks one up. A
  bare name is found where its apex answers the addresses www answers. `live`
  needs each site hostname's stage `active` as well as its record found; until
  both, `waiting` says which. The records carry relative names, so `setupOf`
  asks DNS for none; `lined` asks for the full names it is given.
- `fix`: exactly three sentences, each from what DNS answered: the name was
  typed in full, so the record landed at `www.<domain>.<domain>`; another record
  still holds the name; at Cloudflare the record is proxied, so DNS answers with
  an address (A or AAAA). Nothing else produces a fix.

```ts
import { mailChoices, planned } from '@yaks/domains/setup'
import { equal } from '@yaks/testing'

equal(
  planned('ada.com', { domain: 'ada.com', zone: 'ada.com', email: false }),
  [
    { name: 'www.ada.com' },
    { name: 'ada.com', to: 'www.ada.com' },
  ],
)
equal(mailChoices({ domain: 'ada.com', zone: 'ada.com', email: false }), [
  { at: 'ada.com', recommended: true },
  { at: 'mail.ada.com' },
  { none: true },
])
```

- `purposeOf(platform, name, type)`: one plain sentence saying what a record a
  person adds is for. A TXT record lets `platform` confirm that the person
  controls `name`; any other makes `name` show the person's site on `platform`.
  The setup step names each record by it, in place of its type and name.
- `lined(records, platform, name, resolve)`: each record with that line as
  `purpose`. Where a record's name already holds another CNAME, the line says to
  change it and names the value it has now.
- `onlyForwards({ name, to }, host?)`: whether a bare name is sent to its `www`
  name by its DNS provider's forwarding setting, because that provider takes no
  record at the bare name. It gets no custom hostname and asks for no record;
  only its mail does.
- `forwarded(bare, get?)`: whether `http://<bare>/` redirects to `www.<bare>`.
- `forwardingOf(bare, live, zoneOf, get?)`: that redirect as a step: its
  directions for the provider the nameservers name, its DNS page, and whether it
  is done, asked only once `live` says www serves.
- `waitingOn(records)`: a sentence for each record (`{type, found}`) not found
  yet, and none once every one is.
- `reading(records, live)`: the same as lines an assistant can read out. Once
  every record is found, and until the domain is live, the last line is
  `FINISHING`: what is left is the platform's to do.

```ts
import { FINISHING, reading, waitingOn } from '@yaks/domains/setup'
import { equal } from '@yaks/testing'
equal(waitingOn([{ type: 'CNAME', found: true }, { type: 'TXT' }]), [
  'The TXT record has not been found yet.',
])
equal(
  reading([{ type: 'CNAME', found: true }], false),
  `✓ The CNAME record has been found.\n… ${FINISHING}`,
)
```

- `purposeOf` is the sentence each record carries; `lined` (above) replaces it
  with a change line where the name already holds another value.

## Domain Connect (`./connect`)

[Domain Connect](https://github.com/Domain-Connect/spec) lets a person approve
DNS records at the DNS provider that already runs their domain, and that
provider writes them. `./connect` is the protocol's logic. It finds the
provider, checks that the provider offers a **template**, and builds the **apply
URL** that asks the person to approve it. The host supplies the DNS lookups and
the GET as `Ports`, and the signing key as a `CryptoKey`, so the module reaches
no network and no store.

A **zone** is a domain whose DNS is managed, such as `ada.com`. A **template**
is a named set of records that its provider knows by a `providerId` and a
`serviceId`. A **group** is the part of a template that an apply URL chooses, by
its `groupId`.

```ts
import { discover, offered, SITE } from '@yaks/domains/connect'
import { equal } from '@yaks/testing'

// A zone whose `_domainconnect` record names Cloudflare's settings. A TXT
// answer comes back in quotes, so JSON.stringify adds them here.
let ports = {
  resolve: async () => [
    JSON.stringify('api.cloudflare.com/client/v4/dns/domainconnect'),
  ],
  fetch: async (url: string) =>
    url.endsWith('/settings')
      ? Response.json({
        providerId: 'cloudflare.com',
        providerDisplayName: 'Cloudflare',
        urlSyncUX: 'https://dash.cloudflare.com/domainconnect',
        urlAPI: 'https://api.cloudflare.com/client/v4/dns/domainconnect',
      })
      : new Response(null, { status: 200 }),
}

let settings = await discover(ports, 'example.com')
equal(settings?.title, 'Cloudflare')
equal(await offered(ports, settings!, SITE), true)
```

- `discover(ports, zone)` answers the zone's provider as a `Settings`: its
  `providerId`, its `title` (the display name, else the provider's name), and
  the `urlSyncUX` and `urlAPI` the protocol runs from. It answers `undefined`
  when there is nothing to ask: no `_domainconnect` record; a value that is not
  a plain host with an optional path, which is refused before anything is
  fetched; a settings answer that fails; or settings without an `https`
  `urlSyncUX` and `urlAPI`.
- `offered(ports, settings, template)` answers whether the provider's API
  answers 2xx for the template. The spec reads a 2xx as the provider offering
  the template, and a 404 as not.
- `applyUrl(settings, template, { domain, host, groupId, vars }, key)` builds
  the apply URL at the provider's `urlSyncUX`. `key` is the private half of an
  RSA signing key for `RSASSA-PKCS1-v1_5` with `SHA-256`. `groupId` is required,
  so the URL sets up only the groups it names. The query is `domain`, then
  `host`, `groupId` and the variables given, each percent-encoded. The URL ends
  `&key=_dcpubkeyv1&sig=<signature>`. `sig` is the signature of the query before
  them. `_dcpubkeyv1` is the TXT record, under the template's
  `syncPubKeyDomain`, that holds the public half.
- `SITE` is yaks.app's site template, by its `providerId` and `serviceId`, read
  from `templates/yaks.app.site.json`.

Building an apply URL needs the signing key, which the host holds, so this
example does not run:

```ts ignore
import { applyUrl, SITE } from '@yaks/domains/connect'

// `settings` comes from `discover`, and `key` is the private half of the key.
let url = await applyUrl(
  settings!,
  SITE,
  { domain: 'example.com', groupId: 'site', vars: { target: '3f9c1e' } },
  key,
)
```

### The site template

`templates/yaks.app.site.json` has three groups. An apply URL's `groupId` picks
the groups it applies.

- `site` points `www` at `%target%.saas.yaks.app`. `target` is the token that
  names the domain's attachment. The fixed suffix confines it to names under
  `saas.yaks.app`.
- `bare` redirects the zone's own name to `https://www.%domain%` with a
  `REDIR301` record.
- `mail` sets up the domain's mail through Resend, with the five records
  Resend's own template uses: the DKIM key, two send names, the inbound MX and
  link tracking. The caller passes the values Resend gives for the domain, under
  the names in the template's `variableDescription`.

Every record is `essential: OnApply`.

### Limits

- The asynchronous (OAuth) flow is not implemented.
- The apply URL has no `redirect_uri`.
- A 2xx from `offered` says the provider offers the template. It does not say
  the records were written.
