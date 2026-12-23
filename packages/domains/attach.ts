// A domain a person already owns, attached to their space or one app of it:
// the connector tools that do it (domain_connect, domain_attach,
// domain_status, domain_detach, domain_search) and what they say.
// domain_connect prepares a domain for its nameservers to be switched to the
// host's (`./zone`), after which the host writes every record itself;
// domain_attach leaves the DNS with the person, who adds each record: of a name
// below a domain, or of a bare name whose DNS provider takes a record at it.
// Any other bare name is given none. Which place a domain
// serves is a `hostname` row the host keeps; the custom hostname that serves
// it, its mail and its registry are reached through `Opened`, which the host
// fills for one call (yaks.app fills it in workers/yak tools.ts), so nothing
// here names a provider or a store.
//
// A tool's words (its title and description) are the host's; a row here is
// the rest of it.
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import type { Resolve } from './doh.ts'
import { type Offer, offerLine, type Rec } from './mod.ts'
import { apex, foundWords, MAIL_TOO, type ToAdd, toAdd } from './setup.ts'
import {
  type Checked,
  checked,
  type Connected,
  connected,
  Full,
  said,
  sentence,
  type SettlePorts,
  type Zones,
} from './zone.ts'

/** A hostname's shape, and nothing about who owns it: labels of letters,
 * digits and dashes, at least two of them, 253 bytes at most. */
export let HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export { apex }

/** The domain name a www hostname stands for, `herbusiness.com` for
 * `www.herbusiness.com`, or null for any other name. */
export let bareOf = (host: string): string | null =>
  host.startsWith('www.') && apex(host.slice(4)) ? host.slice(4) : null

// A www name takes no mail: its CNAME leaves no room for an MX, and nobody
// writes to an address there.
let takesMail = (host: string) => !host.startsWith('www.')

// A bare name is asked for no record, since not every DNS provider takes one
// there: its owner makes one change at its registrar, which gives the host its
// DNS. Where theirs takes one, adding its records is theirs to choose instead,
// and `listed` says those follow (`byHand`).
let bareWay = (name: string, listed?: boolean) =>
  (listed
    ? 'The easy way needs no records: '
    : `They add no records for ${name}: `) +
  'they change only its nameservers, where they bought it, and that sets up ' +
  'its web address and mail. ' +
  `domain_connect(hostname: '${name}') gives the two to set, and keeps any ` +
  'email it has working.'

let refuse = (code: string, message: string) => new CallError(code, message)

let text = (v: unknown, what: string) => {
  if (typeof v != 'string' || !v) {
    throw refuse('arguments', `${what} is required`)
  }
  return v
}

/** A hostname as a person typed it (a scheme, a path or a trailing dot
 * taken off), or a refusal saying what one looks like. */
export let hostname = (v: unknown): string => {
  let s = text(v, 'hostname').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
  if (!HOST.test(s)) {
    throw refuse(
      'arguments',
      'hostname: a domain like herbusiness.com or www.herbusiness.com',
    )
  }
  return s
}

/** A DNS record a person adds, and whether it has been seen yet. */
export type Line = {
  type: string
  name: string
  value: string
  priority?: number
  arrived?: boolean
  /** what its name points at now, which this one changes */
  now?: string
}

/** Where a hostname's mail is, and the provider's name that carries it. */
export type MailDomain = { name: string; via: string }

/** A mail domain as its provider has it: its records, or why there are none:
 * the provider is `waiting` (a key not set), `failed` (it refused), or does
 * not hold the domain (`absent`). */
export type Mail = {
  records: Line[]
  waiting?: string
  failed?: string
  absent?: boolean
}

/** Whether every record has arrived, so mail flows both ways: the provider
 * holds the domain, and none of what it asked for is missing. A domain the
 * deploy's own account carries asks for no records. */
export let ready = (m: Mail): boolean =>
  !m.waiting && !m.failed && !m.absent && m.records.every((r) => r.arrived)

/** A domain as its `hostname` row keeps it: the place it `serves` (a space's
 * eid or an app's), where it sends its visitors instead (`to`), how far its
 * provisioning has come, and its mail domain. */
export type Attached = {
  eid: string
  name: string
  space?: string
  serves: string | null
  to: string | null
  stage: string | null
  /** the ownership challenge its custom hostname was given; a name never given
   * one has none */
  verification?: { value?: string } | null
  trashed?: unknown
  mail: MailDomain | null
}

/** How many domains already serve a space where attaching `name` makes one
 * more, or null where it makes none more: it serves already, or it only
 * forwards (`to`). A domain that forwards, serves nothing or is in the trash
 * counts as none, so a domain and the www name it forwards to are one.
 *
 * ```ts
 * import { others } from '@yaks/domains/attach'
 * import { equal } from '@yaks/testing'
 *
 * let rows = [
 *   { name: 'www.ada.com', serves: 'space', to: null },
 *   { name: 'ada.com', serves: 'space', to: 'www.ada.com' },
 *   { name: 'old.com', serves: 'space', to: null, trashed: {} },
 * ]
 * equal(others(rows, 'menu.com'), 1)
 * equal(others(rows, 'old.com'), 1)
 * equal(others(rows, 'www.ada.com'), null)
 * equal(others(rows, 'menu.com', 'www.ada.com'), null)
 * ```
 */
export let others = (
  rows: {
    name: string
    serves?: string | null
    to?: string | null
    trashed?: unknown
  }[],
  name: string,
  to: string | null = null,
): number | null => {
  let serving = rows.filter((r) => r.serves && !r.to && !r.trashed)
  return to || serving.some((r) => r.name == name) ? null : serving.length
}

// How long an attach has, from writing its row, to be given its hostname.
let ATTACHING = 60_000

/** Whether domain_attach is still at work on `row`. It writes the row before it
 * asks the provider for the hostname, so one written moments ago with no
 * challenge yet is not one the provider dropped, and a look that asked for it
 * would take it from under the attach. A row left that way for longer was cut
 * off, and the next look finishes it. */
export let attaching = (
  row: {
    stage: string | null
    at?: string | null
    verification?: { value?: string } | null
  },
  now: number,
): boolean =>
  row.stage == 'pending' && !row.verification?.value &&
  now - Date.parse(row.at ?? '') < ATTACHING

/** A space or an app of it. */
export type Named = { eid: string; slug: string; trashed?: unknown }

/** How far a custom hostname has come, as the host read it from its
 * provider: its setup as lines (null when the attachment was gone by then),
 * its stage, the records a person adds, each `found` once it has arrived, and
 * whether the one that moves the name is `held` back for now. */
export type Reading = {
  read: string | null
  stage: string
  records: (Line & { found?: boolean })[]
  held?: boolean
}

/** What one call reaches, opened for the space (and app) it names at the
 * standing it asked for. `K` is the provider's custom hostname. */
export type Opened<
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
> = {
  space: S
  app: A | null
  hosts: () => Promise<R[]>
  apps: () => Promise<A[]>
  /** whether any space holds `host` already */
  taken: (host: string) => Promise<boolean>
  /** write as the caller */
  apply: (bundles: Bundle[]) => Promise<void>
  /** `host` is in the trash: what to tell the caller */
  trash: (row: R) => Promise<string>
  /** an owner's confirmation page to release `row` for good */
  purge: (row: R) => Promise<string>
  /** the platform's own hostname `host` is on, or null for a domain
   * someone owns elsewhere */
  ours: (host: string) => string | null
  /** where the space answers on the platform */
  spaceHost: string
  /** the space's Domains page */
  manage: string
  /** why the space's plan has no room for this domain, or null: `held` is
   * how many serve the space already ({@link others}) */
  gated: (held: number | null) => string | null
  /** refuse unless the provider can be reached */
  reachable: () => void
  /** whether `row` is a bare name sent to its www name whose DNS takes no
   * record at it (setup.ts `onlyForwards`); it gets no custom hostname */
  forwardsOnly: (
    row: Pick<Attached, 'name' | 'to' | 'stage' | 'verification'>,
  ) => Promise<boolean>
  /** whether `name` was bought through the host, which holds its DNS: there is
   * nothing for its owner to change */
  bought: (name: string) => Promise<boolean>
  /** the platform's own domain name, which a record's line names */
  platform: string
  /** the type of record the DNS provider of the bare name `name` takes at it
   * (./dns-hosts `bare`), or undefined where it takes none or is not known */
  bareType: (name: string) => Promise<string | undefined>
  custom: (host: string) => Promise<K | null>
  provision: (host: string) => Promise<K>
  /** the ownership challenge `k` was given */
  challenge: (k: K) => Record<string, unknown>
  /** read `row` from its provider, `k` as just read, keeping its stage and
   * setting up again one the provider dropped */
  refresh: (row: R, k: K | null) => Promise<Reading>
  mail: {
    place: (host: string) => Promise<MailDomain>
    setUp: (mail: MailDomain) => Promise<Mail>
    read: (mail: MailDomain) => Promise<Mail>
  }
  offers: (query: string) => Promise<Offer[]>
  /** the DNS provider's zones on the host's account */
  zones: Zones
  /** what DNS answers for a name and type */
  resolve: Resolve
  /** the rest of what connecting a domain by its nameservers reaches: the
   * graph that keeps `domain_zone`, the origin a site record points at, the
   * hostnames at a domain, attaching one as a bought one is, and whether a
   * site answers */
  connecting: Omit<SettlePorts, 'zones' | 'resolve'>
  /** a failure caught and answered past, for the tracker */
  caught: (error: unknown, about: Record<string, string>) => void
  /** what a domain bought with a plan's renewal says */
  renewal: string
}

type Args = Record<string, unknown>
type Standing = 'read' | 'write' | 'owner'

/** One of the tools, without its words. */
export type DomainTool<C, S> = {
  name: string
  role?: 'owner'
  readOnly?: boolean
  destructive?: boolean
  idempotent?: boolean
  openWorld?: boolean
  input: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
  }
  run: (ctx: C, args: Args) => Promise<{ text: string; space: S }>
}

/** What the host lends the tools: the inputs it names a space and an app
 * with, and a call's `Opened` at the standing a tool needs. */
export type Host<
  C,
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
> = {
  space: unknown
  app: unknown
  open: (
    ctx: C,
    args: Args,
    standing: Standing,
    app: boolean,
  ) => Promise<Opened<S, A, K, R>>
}

let str = (description: string) => ({ type: 'string', description })

let HOSTNAME = str(
  'the full domain, as it will be typed into a browser: ' +
    'herbusiness.com, or www.herbusiness.com. No scheme and no path',
)

let TO = str(
  'another domain of the same space or app, already attached, that this one ' +
    'sends every visitor to once both are live, path and all: ' +
    'www.herbusiness.com, so herbusiness.com opens it. Leave it out and this ' +
    'domain serves the place itself. Attaching a domain that is already ' +
    'attached sets this again',
)

// The place a domain points at, written the way every other answer writes an
// address: the space alone, or the one app in it (T-34596).
let place = (space: Named, app: Named | null) =>
  app ? `${space.slug}/${app.slug}` : space.slug

// And what that means at the domain, in a sentence, because the difference is
// the whole feature: a space's domain is the space's own hostname under
// another name, and an app's domain is that app and nothing else.
// A name set to send its visitors on to `to` does once it is live and `to` is
// too (`reached`): until then it shows the place itself.
let serving = (
  host: string,
  app: Named | null,
  to: string | null,
  live: boolean,
  reached: boolean,
) =>
  to
    ? `${
      !live ? 'Once it is live, it' : reached ? 'It' : `Once ${to} is live, it`
    } sends every visitor to https://${to}/, path and all.`
    : app
    ? `The app answers at https://${host}/.`
    : `Its front page answers at https://${host}/ and every app at ` +
      `https://${host}/<app>/.`

// One DNS record as a line a person copies from, and an MX record's priority,
// which their registrar asks for beside it.
let recordLine = (r: Line) =>
  `  ${r.type}  ${r.name}  →  ${r.value}` +
  (r.priority == null ? '' : `  (priority ${r.priority})`) +
  (r.now
    ? `  (change the record there now, ${r.now}; do not add a second)`
    : '')

// The mailboxes a place has at its mail domain: at an app's domain every one
// is the app's; at a space's, an app's name is that app and any other is the
// space's own mailbox.
let mailboxes = (
  mail: string,
  space: Named,
  app: Named | null,
  apps: Named[],
) => {
  if (app) return `Every address at ${mail} reaches ${place(space, app)}.`
  let named = apps.filter((a) => !a.trashed).map((a) => `${a.slug}@${mail}`)
  return `An app's name at ${mail} reaches that app` +
    (named.length ? ` (${named.join(', ')})` : '') + `, and any other name, ` +
    `such as clerk@${mail}, reaches the space's home app inbox and its Operator.`
}

// What an attach that is not serving yet says of the owners' step
// (@yaks/platform/blockers).
let STEPPED = (host: string) =>
  `The space's owners also have connecting ${host} as a step in Finish ` +
  'setting up on yaks.app, which leads to the Operator and checks itself off ' +
  'once the domain is live.'

// `serving` for a bare name: while it is not live it says that first, and where
// it goes only if it sends its visitors on.
let bareServing = (
  host: string,
  app: Named | null,
  to: string | null,
  live: boolean,
  reached: boolean,
) =>
  live ? serving(host, app, to, live, reached) : 'It is not live yet.' +
    (to ? ` ${serving(host, app, to, live, reached)}` : '')

// A bare name that takes no record: nothing is set up for its web address, so
// no request to it reaches the platform.
let unpointed = (bare: string, to: string) =>
  `${bare} still shows its current site. It goes to https://${to}/ only once ` +
  'its nameservers change.'

let noMail = (host: string) =>
  `No mail is set up at ${host}: a www name takes none.`

let dmarc = (mail: string) =>
  `If the domain has no DMARC policy, add TXT _dmarc.${mail} → v=DMARC1; p=none.`

// The records view of a bare name whose DNS provider takes a record at it: what
// its row on the Domains page lists under Set it up myself, for an owner who
// keeps its DNS. Null where it takes none, and where nothing is left to add,
// which is told without asking DNS who it is.
// `look` reads its web's records, of which a live name has none left.
let byHand = async (
  p: Pick<Opened<Named, Named, unknown>, 'platform' | 'bareType'>,
  name: string,
  { live, mail, m, look }: {
    live: boolean
    mail: MailDomain | null
    m: Mail | null
    look: () => Promise<Reading | null>
  },
) => {
  if (live && (!m || ready(m))) return null
  let type = await p.bareType(name)
  if (!type) return null
  let now = live ? null : await look()
  let view = toAdd(p.platform, name, {
    web: now?.records ?? [],
    mail: mail && m && !ready(m)
      ? { name: mail.name, records: m.records }
      : null,
    held: !live && (!now || !!now.held),
    bare: type,
  })
  return view.records || view.hint || view.mail ? view : null
}

// That view in the page's words: each record, whether it is there yet, and what
// it is for.
let byHandText = ({ records = [], hint }: ReturnType<typeof toAdd>) => {
  let listed = (r: ToAdd) =>
    `${recordLine(r)}  — ${foundWords(r.arrived)}\n    ${r.purpose}`
  let sent = records.filter((r) => r.mail)
  return [
    ...records.length
      ? [
        'Only if they ask to keep its DNS where it is (Set it up myself, on ' +
        'its row in Domains), they add these there:',
      ]
      : [],
    ...hint ? [hint] : [],
    ...records.filter((r) => !r.mail).map(listed),
    ...sent.length ? [MAIL_TOO, ...sent.map(listed)] : [],
  ].join('\n')
}

// A failure at the provider is the host's to look into: its tracker hears the
// provider's words, and the caller only that it did not work. A refusal of the
// call itself is the caller's to read, and is thrown on.
let failing = (
  p: {
    space: Named
    caught: (error: unknown, about: Record<string, string>) => void
  },
  tool: string,
) =>
(error: unknown): null => {
  if (error instanceof CallError) throw error
  p.caught(error, { tool, space: p.space.slug })
  return null
}

// What mail with no records to show yet is waiting on, and the call that
// answers them. Why is the host's to hear, in its tracker.
let unready = (host: string, mail: string, m: Mail) =>
  m.absent
    ? `Mail at ${mail} is not set up. domain_attach(hostname: '${host}') ` +
      'again sets it up and answers its records.'
    : `Mail at ${mail} is still being set up. ` +
      `domain_status(hostname: '${host}') answers its records once they are ` +
      'ready.'

// Where a domain's mail is, said once it is decided: beside any mail the
// domain already takes, or below its CNAME, which leaves no room for an MX.
let mailAt = (host: string, mail: string) =>
  `Mail is at ${mail}` +
  (mail == host
    ? ''
    : apex(host)
    ? `, beside any mail ${host} already takes, which keeps working`
    : `: ${host} itself only shows the site, so it takes no mail`) +
  '.'

// A mail record's line in domain_status, marked as a step's reading marks it.
let arrival = (r: Line) => `${r.arrived ? '✓' : '…'}${recordLine(r).slice(1)}`

// A record of a zone as a line, a `Rec` holding its value as `content`.
let recLine = (r: Rec) => recordLine({ ...r, value: r.content })

/** What domain_connect answers for a prepared domain, as lines the Operator
 * reads out: where it will open, the registrar, DNSSEC first where it is on,
 * the nameservers to set, its email, and what could not be copied. */
export let connectedText = (
  domain: string,
  where: string,
  c: Connected & { dnssec?: boolean },
  serving: string = `www.${domain}`,
): string => {
  let sending = serving == domain ? `www.${domain}` : domain
  let at = c.registrar ? ` at ${c.registrar}` : ''
  if (c.stands == 'held') {
    return `${sentence(said('held', { domain }))} Ask that company, often ` +
      'whoever made their last site or an employer, to release it, then ' +
      'domain_connect again.'
  }
  let switched = c.stands == 'finishing' || c.stands == 'live'
  return [
    `${domain} is ready. It will open ${where}: ${serving} will serve it ` +
    `and ${sending} will send its visitors there. Its mail does not change, ` +
    'and its old site stays up until ours is ready to take its place.',
    c.registrar
      ? `Registrar: ${c.registrar}.`
      : `Registrar: not known. Ask where ${domain} was bought.`,
    ...c.stands == 'dnssec'
      ? [
        `First, DNSSEC is on for ${domain} and must be turned off${at} ` +
        'before the nameservers change: left on, the domain stops ' +
        `answering. domain_status(hostname: '${domain}') says once it is ` +
        'seen off, which can take an hour.',
      ]
      : [],
    switched
      ? `The nameservers have already changed. domain_status(hostname: ` +
        `'${domain}') finishes the setup and says when it is live.`
      : `${
        c.stands == 'dnssec' ? 'Then the' : 'The'
      } one thing to do${at}: replace every nameserver ${domain} has with ` +
        `these two.\n\n${c.nameservers.map((n) => `  ${n}`).join('\n')}`,
    c.email
      ? `${domain} has email. Its mail records were copied, so its email ` +
        `keeps working as it is. Mail the site sends goes at mail.${domain}.`
      : `${domain} has no email today. Mail the site sends goes at ${domain}.`,
    c.lacking.length
      ? 'These live records could not be copied. Each stops answering once ' +
        'the nameservers change unless it is added by hand:\n\n' +
        c.lacking.map(recLine).join('\n')
      : 'Every live mail and verification record was copied.',
    ...switched ? [] : [
      `domain_status(hostname: '${domain}') says where the switch stands. ` +
      'A registrar usually takes minutes and can take a day.',
    ],
  ].join('\n\n')
}

/** What domain_status answers for a connected domain. */
export let checkedText = (
  domain: string,
  where: string,
  c: Checked,
): string =>
  [
    `${domain} → ${where}. ${sentence(c.said)}`,
    c.nameservers.length
      ? `Nameservers to set: ${c.nameservers.join(', ')}. Seen now: ${
        c.seen.join(', ') || 'none'
      }.`
      : 'It is no longer set up here. ' +
        `domain_connect(hostname: '${domain}') sets it up again.`,
    ...c.site.map((s) =>
      s.answers
        ? `✓ https://${s.name}/ answers`
        : `… https://${s.name}/ does not answer`
    ),
    ...c.mail.gone.length
      ? [
        `✗ ${c.mail.gone.length} mail records no longer answer as before:`,
        ...c.mail.gone.map(recLine),
      ]
      : c.mail.kept
      ? [`✓ all ${c.mail.kept} mail records answer as before`]
      : [],
  ].join('\n')

/** The connector's domain tools over `host`. */
export let domainTools = <
  C,
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
>(host: Host<C, S, A, K, R>): DomainTool<C, S>[] => {
  let { space: SPACE, app: APP, open } = host
  return [
    {
      name: 'domain_connect',
      role: 'owner' as const,
      destructive: false,
      idempotent: true,
      openWorld: true,
      input: {
        type: 'object' as const,
        properties: { space: SPACE, app: APP, hostname: HOSTNAME },
        required: ['hostname'],
      },
      run: async (ctx: C, args: Args) => {
        let typed = hostname(args.hostname)
        let domain = bareOf(typed) ?? typed
        let www = `www.${domain}`
        let p = await open(ctx, args, 'owner', args.app != null)
        let { space, app } = p
        let ours = p.ours(domain)
        if (ours) {
          throw refuse(
            'arguments',
            `${domain} is on ${ours}, which is ours — a custom domain is one ` +
              `the person owns somewhere else. ${space.slug} already answers ` +
              `at https://${p.spaceHost}/`,
          )
        }
        if (!apex(domain)) {
          throw refuse(
            'arguments',
            `${typed} is a name below a domain. domain_connect takes the ` +
              'whole domain, herbusiness.com; domain_attach puts one name ' +
              'below a domain here and leaves the rest of its DNS alone',
          )
        }
        let rows = await p.hosts()
        let gated = p.gated(others(rows, www))
        if (gated) return { text: gated, space }
        let aim = (app ?? space).eid
        let held = [www, domain].map((name) => rows.find((h) => h.name == name))
        for (let [i, name] of [www, domain].entries()) {
          let row = held[i]
          if (row?.serves && row.serves != aim && !row.trashed) {
            throw refuse(
              'conflict',
              `${name} already serves another address in this space — move it from Domains`,
            )
          }
          if (!row && await p.taken(name)) {
            throw refuse(
              'conflict',
              `${name} is attached to another space on this platform. If it ` +
                "is the person's domain, whoever attached it has to " +
                'release it through domain_detach with purge: true and an owner’s confirmation page first',
            )
          }
        }
        p.reachable()
        let serving = www
        let c = await connected(
          { ...p.connecting, zones: p.zones, resolve: p.resolve },
          { name: domain, space: space.eid },
        ).catch((e) => {
          failing(p, 'domain_connect')(e)
          throw refuse(
            'unavailable',
            e instanceof Full
              ? `${domain} cannot be connected this way right now: too many ` +
                'domains here are still waiting for their nameservers to ' +
                `change. That has been reported, and nothing about ${domain} ` +
                `has changed. domain_attach still serves ${www} for an owner ` +
                'who adds its records.'
              : `${domain} could not be prepared right now. Try again in a ` +
                'few minutes.',
          )
        })
        if (c.stands != 'held') {
          // The hostnames the domain will have, written now so the place it
          // opens is kept: www serving, and the bare name sending to it.
          let at = new Date().toISOString()
          let mail = held[1]?.mail ?? await p.mail.place(domain)
          let row = (name: string, to: string | null, had?: R): Bundle => ({
            entity: { eid: had?.eid ?? mint() },
            hostname: {
              serves: aim,
              to,
              ...had ? {} : { name, stage: 'pending', verification: {}, at },
            },
            ...had?.trashed ? { trashed: null } : {},
            ...name == domain && !had?.mail ? { mail_domain: mail } : {},
          })
          // A domain that sends www to the bare name keeps that direction:
          // browsers remember the redirect, so the other one would loop.
          let base = `https://${www}/`
          let sent = await p.connecting.sends(base)
          let bare = held[0]?.to == domain ||
            !!sent && URL.canParse(sent, base) &&
              new URL(sent, base).hostname == domain
          serving = bare ? domain : www
          await p.apply(
            bare
              ? [row(domain, null, held[1]), row(www, domain, held[0])]
              : [row(www, null, held[0]), row(domain, www, held[1])],
          )
        }
        return {
          text: connectedText(domain, place(space, app), c, serving),
          space,
        }
      },
    },
    {
      name: 'domain_attach',
      destructive: false,
      idempotent: true,
      openWorld: true,
      input: {
        type: 'object' as const,
        properties: { space: SPACE, app: APP, hostname: HOSTNAME, to: TO },
        required: ['hostname'],
      },
      run: async (ctx: C, args: Args) => {
        let name = hostname(args.hostname)
        let to = args.to == null || args.to === '' ? null : hostname(args.to)
        // The app is the whole difference between the two forms, so it is
        // the one argument that says which: named, the domain is that app's;
        // left out, it is the space's (T-34596).
        let p = await open(ctx, args, 'owner', args.app != null)
        let { space, app } = p
        // What the provider answers about `name`, or a refusal in plain words.
        let asked = <T>(answer: Promise<T>): Promise<T> =>
          answer.catch((e) => {
            failing(p, 'domain_attach')(e)
            throw refuse(
              'unavailable',
              `${name} could not be attached right now. Try again in a few ` +
                'minutes.',
            )
          })
        // A hostname on our own zone is not a domain anybody brought: every
        // space already answers at one.
        let ours = p.ours(name)
        if (ours) {
          throw refuse(
            'arguments',
            `${name} is on ${ours}, which is ours — a custom domain is one ` +
              `the person owns somewhere else. ${space.slug} already answers ` +
              `at https://${p.spaceHost}/`,
          )
        }
        let rows = await p.hosts()
        let gated = p.gated(others(rows, name, to))
        if (gated) return { text: gated, space }
        // Where it sends its visitors is a domain already serving this same
        // place, and one that serves it rather than sending on: so no chain
        // of moves can close into a loop.
        let aim = (app ?? space).eid
        if (to) {
          let sibling = rows.find((h) => h.name == to)
          if (to == name) {
            throw refuse('arguments', `${name} cannot send visitors to itself`)
          }
          if (!sibling || sibling.trashed || sibling.serves != aim) {
            throw refuse(
              'arguments',
              `${to} is not a domain of ${place(space, app)} — domain_attach ` +
                'it there first, then this one with to',
            )
          }
          if (sibling.to) {
            throw refuse(
              'arguments',
              `${to} sends its own visitors to ${sibling.to} — name that one`,
            )
          }
        }
        let reached = rows.some((h) => h.name == to && h.stage == 'active')
        // One hostname is one place. Whose it is stays out of the refusal
        // unless it is this space's: another space's app names are not this
        // caller's to learn. Attached here already, to this place, attaching
        // it again updates its destination and repairs a missing provider
        // attachment.
        let taken = await p.taken(name)
        let mine = rows.find((h) =>
          h.name == name && (!h.serves || h.serves == aim || h.trashed)
        )
        // What attaching a bare name says: what it opens and, while it or its
        // mail waits, the one thing its owner does, then its records where its
        // DNS provider takes one there. One bought here waits on nothing of
        // theirs, and one connected by its nameservers has its DNS here, so
        // neither has a record to list.
        let bare = async (
          stands: string,
          live: boolean,
          mail: MailDomain | null,
          m: Mail | null,
          look?: () => Promise<Reading | null>,
        ) => {
          let ours = await p.bought(name)
          let zoned = !ours && (await p.connecting.graph.read(
                line`.domain_zone.name=${name}&.domain_zone.space=${space.eid}&!trashed`,
              )).length > 0
          let view = ours || zoned || !look
            ? null
            : await byHand(p, name, { live, mail, m, look })
          let listed = view && (view.records || view.hint)
            ? byHandText(view)
            : null
          return {
            text: [
              `${name} is attached to ${place(space, app)}. ${stands}`,
              ...mail
                ? [
                  `${mailAt(name, mail.name)} ${
                    mailboxes(mail.name, space, app, await p.apps())
                  }`,
                ]
                : [],
              ...ours || (live && (!m || ready(m)))
                ? []
                : [bareWay(name, !!view)],
              ...listed ? [listed] : [],
              ...view && mail && m && !ready(m) && !m.records.length
                ? [unready(name, mail.name, m)]
                : [],
              ...ours || live ? [] : [STEPPED(name)],
            ].join('\n\n'),
            space,
          }
        }
        // One that only forwards: its mail is set up at the provider, its
        // records to be written once its DNS is the host's.
        let sent = async (to: string, mail: MailDomain | null) => {
          if (mail) await p.mail.setUp(mail)
          return await bare(unpointed(name, to), false, mail, null)
        }
        // A domain attached before it took mail is given mail now, and one
        // whose mail could not be set up then is set up now.
        if (mine) {
          // One that only forwarded was never given a hostname.
          let lost = (mine.stage == 'error' || mine.trashed ||
            (mine.to && mine.stage != 'active')) &&
            !await asked(p.custom(name))
          let forward = !!to && await p.forwardsOnly({
            name,
            to,
            stage: lost ? 'pending' : mine.stage,
            // A dropped hostname's challenge went with it.
            verification: lost ? null : mine.verification,
          })
          let custom = lost && !forward ? await asked(p.provision(name)) : null
          let verification = custom ? p.challenge(custom) : {}
          // Not serving yet, its records are a step for the space's owners.
          let stepped = !!custom || mine.stage != 'active'
          let mail = mine.mail ??
            (takesMail(name) ? await p.mail.place(name) : null)
          await p.apply([{
            entity: { eid: mine.eid },
            hostname: {
              to,
              serves: aim,
              ...custom || forward
                ? {
                  verification,
                  stage: 'pending',
                  at: new Date().toISOString(),
                }
                : {},
            },
            ...mine.trashed ? { trashed: null } : {},
            ...mine.mail || !mail ? {} : { mail_domain: mail },
          }])
          if (to && forward) return await sent(to, mail)
          let m = mail ? await p.mail.setUp(mail) : null
          let row = custom && (await p.hosts()).find((h) => h.eid == mine.eid)
          let now = row ? await p.refresh(row, custom) : null
          if (apex(name)) {
            let stands = bareServing(name, app, to, !stepped, reached)
            return await bare(stands, !stepped, mail, m, async () => {
              if (now) return now
              let row = (await p.hosts()).find((h) => h.eid == mine.eid)
              return row
                ? await p.custom(name).then((k) => p.refresh(row, k))
                  .catch(failing(p, 'domain_attach'))
                : null
            })
          }
          let recs = [
            ...now?.records ?? [],
            ...m?.records ?? [],
          ]
          return {
            text:
              `${name} is attached to ${place(space, app)}. ${
                serving(name, app, to, !stepped, reached)
              }\n\n${
                mail
                  ? `${mailAt(name, mail.name)} ${
                    mailboxes(mail.name, space, app, await p.apps())
                  }`
                  : noMail(name)
              }\n\n` +
              (recs.length
                ? `Its records, where ${name}'s DNS is managed:\n\n` +
                  recs.map(recordLine).join('\n') +
                  (now?.read ? `\n\n${now.read}` : '') +
                  (mail && m?.records.length ? `\n\n${dmarc(mail.name)}` : '')
                : mail && m
                ? unready(name, mail.name, m)
                : '') +
              (stepped ? `\n\n${STEPPED(name)}` : ''),
            space,
          }
        }
        if (taken) {
          throw refuse(
            'conflict',
            rows.some((h) => h.name == name)
              ? `${name} already serves another address in this space — move it from Domains`
              : `${name} is attached to another space on this platform. If it ` +
                "is the person's domain, whoever attached it has to " +
                'release it through domain_detach with purge: true and an owner’s confirmation page first',
          )
        }
        p.reachable()
        let mail = takesMail(name) ? await p.mail.place(name) : null
        // The row first, then the provider. The unique index on the name is
        // what decides who gets a hostname, so it decides before a billable
        // custom hostname is spent on it; an attach the provider then refuses
        // takes its own row back out.
        let eid = crypto.randomUUID()
        let at = new Date().toISOString()
        await p.apply([{
          entity: { eid },
          hostname: {
            name,
            serves: aim,
            stage: 'pending',
            verification: {},
            at,
            to,
          },
          ...mail ? { mail_domain: mail } : {},
        }])
        if (to && await p.forwardsOnly({ name, to, stage: 'pending' })) {
          return await sent(to, mail)
        }
        let custom
        try {
          custom = await asked(p.provision(name))
        } catch (e) {
          await p.apply([{ entity: { eid }, tombstone: {} }]).catch((why) =>
            p.caught(why, { tool: 'domain_attach', space: space.slug })
          )
          throw e
        }
        let row = (await p.hosts()).find((h) => h.eid == eid)
        if (!row) {
          throw refuse('conflict', `${name} was detached while attaching`)
        }
        let now = await p.refresh(row, custom)
        let { read, stage, records: recs } = now
        if (!read) {
          throw refuse('conflict', `${name} was detached while attaching`)
        }
        // Mail in the same list as the web, so the person adds them at once.
        let m = mail ? await p.mail.setUp(mail) : null
        if (apex(name)) {
          let live = stage == 'active'
          let stands = bareServing(name, app, to, live, reached)
          return await bare(
            stands,
            live,
            mail,
            m,
            () => Promise.resolve(now),
          )
        }
        let mailed = mail && m
          ? `${mailAt(name, mail.name)} ${
            m.records.length
              ? `The last ${m.records.length} records above are for mail. `
              : unready(name, mail.name, m) + ' '
          }${mailboxes(mail.name, space, app, await p.apps())}\n\n${
            m.records.length ? dmarc(mail.name) + '\n\n' : ''
          }`
          : `${noMail(name)}\n\n`
        let listed = [...recs, ...m?.records ?? []]
        return {
          text:
            `${name} is attached to ${place(space, app)}. ${
              serving(name, app, to, stage == 'active', reached)
            }\n\n` +
            (listed.length
              ? `Set these records where ${name}'s DNS is managed:\n\n` +
                listed.map(recordLine).join('\n')
              : 'Its records are not ready yet; domain_status lists them once ' +
                'they are.') +
            '\n\n' +
            `${read}\n\n${mailed}DNS usually takes minutes and can take a ` +
            'day. The domain is live within minutes of its last record being ' +
            `found. domain_status(hostname: '${name}') says where it is.` +
            `\n\n${STEPPED(name)}`,
          space,
        }
      },
    },
    {
      name: 'domain_status',
      readOnly: true,
      openWorld: true,
      input: {
        type: 'object' as const,
        properties: { space: SPACE, hostname: HOSTNAME },
      },
      run: async (ctx: C, args: Args) => {
        let p = await open(ctx, args, 'read', false)
        let { space } = p
        let want = args.hostname == null ? null : hostname(args.hostname)
        let all = await p.hosts()
        let rows = all.filter((h) => !want || h.name == want)
        if (want && !rows.length) {
          throw refuse(
            'missing',
            `${space.slug} has no domain ${want} — ` +
              `${apex(want) ? 'domain_connect' : 'domain_attach'} it, or ` +
              'domain_status with no hostname for the ones it has',
          )
        }
        if (!rows.length) {
          return {
            text: `${space.slug} has no custom domain. It answers at ` +
              `https://${p.spaceHost}/; domain_connect puts the space, ` +
              'or one of its apps, on a domain the person owns.',
            space,
          }
        }
        p.reachable()
        let apps = await p.apps()
        // Whether the name `to` serves, looked at where its row says it waits.
        let reaches = async (to: string | null) => {
          let next = all.find((h) => h.name == to && !h.trashed)
          if (!next || next.stage == 'active') return !!next
          let now = await p.custom(next.name).then((k) => p.refresh(next, k))
            .catch(failing(p, 'domain_status'))
          return now?.stage == 'active'
        }
        // Each record's arrival read from the provider, as the web's is
        // read, and the addresses the place has there.
        let mailStatus = async (
          name: string,
          mail: MailDomain | null,
          app: A | null,
          ours = false,
          // what was read of it already, and whether a records view above
          // lists its records
          had: Mail | null = null,
          listed = false,
        ) => {
          if (!mail && !takesMail(name)) return `· ${noMail(name)}`
          if (!mail) {
            return apex(name) && !ours && !listed
              ? '… mail: none yet — it comes with the nameserver change'
              : `… mail: none yet — domain_attach(hostname: '${name}') again ` +
                'gives it mail'
          }
          let m = had ?? await p.mail.read(mail)
          let them = mailboxes(mail.name, space, app, apps)
          // A bare name's mail records are written once its DNS is the
          // host's, so only its records view lists them, and no policy record
          // is asked of its owner.
          let policy = apex(name) ? '' : `\n${dmarc(mail.name)}`
          if (ready(m)) {
            return `✓ mail: ${
              m.records.length
                ? `every record at ${mail.name} has arrived`
                : `${mail.name} sends through this platform's own account`
            }. ${them}${policy}`
          }
          if (apex(name) && !listed) {
            return m.absent
              ? `✗ mail: not set up at ${mail.name}. domain_attach(hostname: ` +
                `'${name}') again sets it up.`
              : ours
              ? `… mail at ${mail.name} is still being set up. ${them}`
              : `… mail at ${mail.name} is not set up yet: it comes with the ` +
                `nameserver change. ${them}`
          }
          if (!m.records.length) {
            return `${m.absent ? '✗' : '…'} mail: ${
              unready(name, mail.name, m)
            }`
          }
          let arrived = m.records.filter((r) => r.arrived).length
          return `… mail: ${arrived} of ${m.records.length} records at ` +
            `${mail.name} have arrived. ${them}` +
            (listed ? '' : '\n' + m.records.map(arrival).join('\n') + policy)
        }
        let lines = []
        // The domains of this space whose DNS is ours are read as one, the
        // bare name and its www together.
        let zoned = new Set(
          (await p.connecting.graph.read(
            line`.domain_zone.space=${space.eid}&!trashed`,
          )).map((b) => (b.domain_zone as { name: string }).name),
        )
        for (let row of rows) {
          let domain = bareOf(row.name) ?? row.name
          if (!row.trashed && row.serves && zoned.has(domain)) {
            if (row.name != domain && rows.some((h) => h.name == domain)) {
              continue
            }
            let app = apps.find((a) => a.eid == row.serves) ?? null
            let c = await checked(
              { ...p.connecting, zones: p.zones, resolve: p.resolve },
              { name: domain, space: space.eid },
            ).catch(failing(p, 'domain_status'))
            let switched = c?.stands == 'finishing' || c?.stands == 'live'
            lines.push(
              [
                c
                  ? checkedText(domain, place(space, app), c)
                  : `${domain} → ${place(space, app)}. Its status is ` +
                    'unavailable right now. Try again in a few minutes.',
                ...switched && row.name == domain
                  ? [await mailStatus(domain, row.mail, app, true)]
                  : [],
              ].join('\n'),
            )
            continue
          }
          if (row.trashed) {
            lines.push(
              `${row.name} — in the trash. The name and its mail stay held. ` +
                'domain_attach with the same hostname restores it; domain_detach with purge: true asks an owner to release it for good.',
            )
            continue
          }
          if (
            !row.serves || (row.space && row.serves != space.eid &&
              !apps.some((a) => a.eid == row.serves))
          ) {
            lines.push(
              `${row.name} — unattached. ` +
                (zoned.has(domain)
                  ? `domain_connect(app, hostname: '${domain}') points it ` +
                    'at an app.'
                  : `Assign it to an app in Domains at ${p.manage}.`),
            )
            continue
          }
          // What this domain points at. `hosts` answered only the rows aimed
          // into this space, so no app here is the space's own form and never
          // a row we cannot read.
          let app = apps.find((a) => a.eid == row.serves) ?? null
          if (row.to && await p.forwardsOnly(row)) {
            lines.push(
              [
                `${row.name} → ${place(space, app)}. ${
                  unpointed(row.name, row.to)
                }`,
                bareWay(row.name),
                await mailStatus(row.name, row.mail, app),
              ].join('\n'),
            )
            continue
          }
          let now = await p.custom(row.name).then((k) => p.refresh(row, k))
            .catch(failing(p, 'domain_status'))
          let live = (now ?? row).stage == 'active'
          // A bare name is asked for no record: it lists them only where its
          // DNS provider takes one there, and one bought here waits on nothing
          // of its owner.
          let bare = apex(row.name)
          let ours = bare && await p.bought(row.name)
          let reached = live && await reaches(row.to)
          let m = bare && !ours && row.mail ? await p.mail.read(row.mail) : null
          let view = bare && !ours
            ? await byHand(p, row.name, {
              live,
              mail: row.mail,
              m,
              look: () => Promise.resolve(now),
            })
            : null
          let listed = view && (view.records || view.hint)
            ? byHandText(view)
            : null
          lines.push(
            [
              `${row.name} → ${place(space, app)}${live ? ' — live.' : '.'} ` +
              (bare ? bareServing : serving)(
                row.name,
                app,
                row.to,
                live,
                reached,
              ),
              ...!now
                ? [
                  'Its status is unavailable right now. Try again in a few ' +
                  'minutes.',
                ]
                : now.read == null
                ? ['It was detached while it was being checked.']
                : bare
                ? []
                : [now.read],
              ...bare && !live && !ours ? [bareWay(row.name, !!view)] : [],
              ...listed ? [listed] : [],
              ...now && !bare && !live ? now.records.map(recordLine) : [],
              await mailStatus(row.name, row.mail, app, ours, m, !!view),
            ].join('\n'),
          )
        }
        return { text: lines.join('\n\n'), space }
      },
    },
    {
      name: 'domain_detach',
      role: 'owner' as const,
      destructive: true,
      idempotent: true,
      openWorld: true,
      input: {
        type: 'object' as const,
        properties: {
          space: SPACE,
          hostname: HOSTNAME,
          purge: {
            type: 'boolean',
            description:
              'ask an owner to permanently release a domain already in the trash',
          },
        },
        required: ['hostname'],
      },
      run: async (ctx: C, args: Args) => {
        let name = hostname(args.hostname)
        let p = await open(ctx, args, 'write', false)
        let { space } = p
        let row = (await p.hosts()).find((h) => h.name == name)
        if (!row) {
          throw refuse(
            'missing',
            `${space.slug} has no domain ${name} — domain_status says which ` +
              'domains it has',
          )
        }
        if (args.purge === true) {
          if (!row.trashed) {
            throw refuse('arguments', 'Move the domain to the trash first.')
          }
          return { text: await p.purge(row), space }
        }
        // A connected domain is no longer one whose DNS the space asked us
        // to answer. Its zone stays, so restoring it loses no record, and its
        // `domain_zone` goes to the trash, still saying whose the zone is.
        let [zone] = await p.connecting.graph.read(
          line`.domain_zone.name=${name}&.domain_zone.space=${space.eid}`,
        )
        if (zone) {
          await p.connecting.graph.apply([{
            entity: { eid: zone.entity.eid },
            trashed: {},
          }])
        }
        return { text: await p.trash(row), space }
      },
    },
    {
      name: 'domain_search',
      readOnly: true,
      openWorld: true,
      input: {
        type: 'object' as const,
        properties: {
          space: SPACE,
          query: str(
            'a name to look for, with or without its ending: herbusiness, or ' +
              'herbusiness.com',
          ),
        },
        required: ['query'],
      },
      run: async (ctx: C, args: Args) => {
        let query = text(args.query, 'query').trim()
        let p = await open(ctx, args, 'owner', false)
        let offers = await p.offers(query).catch((e) => {
          failing(p, 'domain_search')(e)
          throw refuse(
            'unavailable',
            'Domain search is unavailable right now. Try again in a few ' +
              'minutes.',
          )
        })
        return {
          text:
            (offers.length
              ? offers.map(offerLine).join('\n')
              : `No names found for ${query}.`) +
            '\n\n' +
            `Search and manage domains at ${p.manage}. ` +
            'Domains come with the Plus plan. You pay the registrar’s price ' +
            'for the first year, with no markup. ' + p.renewal +
            ' The space owns the domain and can attach it to an app at any time.',
          space: p.space,
        }
      },
    },
  ]
}
