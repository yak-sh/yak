// A domain a person already owns, attached to their space or one app of it:
// the four connector tools that do it (domain_attach, domain_status,
// domain_detach, domain_search) and what they say. Which place a domain
// serves is a `hostname` row the host keeps; the custom hostname that serves
// it, its mail and its registry are reached through `Opened`, which the host
// fills for one call (yaks.app fills it in workers/yak tools.ts), so nothing
// here names a provider or a store.
//
// A tool's words (its title and description) are the host's; a row here is
// the rest of it.
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { type Offer, offerLine } from './mod.ts'
import type { Forwarding } from './setup.ts'

/** A hostname's shape, and nothing about who owns it: labels of letters,
 * digits and dashes, at least two of them, 253 bytes at most. */
export let HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

// A registry's own second level, for the apex hint below. Not a public
// suffix list (a list is a thing to forget), just the handful that make
// `herbusiness.co.uk` three labels and still an apex.
let SECOND = /^(?:co|com|net|org|edu|gov|ac|or|ne|nom|sch|ltd|plc|firm|gen)$/

/** Whether `host` looks like a domain's apex, the bare name with nothing in
 * front: the one place DNS forbids a CNAME, and the step where a person gives
 * up. A hint, and said as one wherever it is printed. */
export let apex = (host: string): boolean => {
  let l = host.split('.')
  return l.length == 2 ||
    (l.length == 3 && SECOND.test(l[1]) && l[2].length == 2)
}

/** The domain name a www hostname stands for, `herbusiness.com` for
 * `www.herbusiness.com`, or null for any other name. */
export let bareOf = (host: string): string | null =>
  host.startsWith('www.') && apex(host.slice(4)) ? host.slice(4) : null

// A www name takes no mail: its CNAME leaves no room for an MX, and nobody
// writes to an address there.
let takesMail = (host: string) => !host.startsWith('www.')

/** What to do at an apex, which DNS lets hold no CNAME, best first: the
 * page says it as it is, and domain_attach adds where the guide walks
 * through each. */
export let APEX_WAYS =
  'This is the apex — the bare domain, with nothing in front of it — and ' +
  'DNS does not allow a CNAME there. Three ways through, best first: move ' +
  "the domain's DNS to Cloudflare (free, and its CNAME flattening makes the " +
  "apex work), or use the registrar's own ALIAS/ANAME record type with the " +
  'same value (Porkbun has one; GoDaddy, Namecheap, Squarespace and Hover ' +
  'do not), or attach www.<domain> instead and redirect the apex to it.'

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
 * its stage, and the records a person adds. */
export type Reading = {
  read: string | null
  stage: string
  records: Line[]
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
  /** what to say at an apex, after APEX_WAYS */
  apexHelp: string
  /** refuse unless the provider can be reached */
  reachable: () => void
  /** how a bare name that only forwards to its www name stands at it, `live`
   * once www serves; null for any other, which gets a custom hostname */
  forwards: (
    row: Pick<Attached, 'name' | 'to' | 'stage'>,
    live: boolean,
  ) => Promise<Forwarding | null>
  custom: (host: string) => Promise<K | null>
  provision: (host: string) => Promise<K>
  /** the ownership challenge `k` was given */
  challenge: (k: K) => Record<string, unknown>
  records: (host: string, challenge: Record<string, unknown>) => Line[]
  /** read `row` from its provider, `k` as just read, keeping its stage and
   * setting up again one the provider dropped */
  refresh: (row: R, k: K | null) => Promise<Reading>
  mail: {
    place: (host: string) => Promise<MailDomain>
    setUp: (mail: MailDomain) => Promise<Mail>
    read: (mail: MailDomain) => Promise<Mail>
  }
  offers: (query: string) => Promise<Offer[]>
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
    'sends every visitor to, path and all: www.herbusiness.com, so ' +
    'herbusiness.com opens it. Leave it out and this domain serves the place ' +
    'itself. Attaching a domain that is already attached sets this again',
)

// The place a domain points at, written the way every other answer writes an
// address: the space alone, or the one app in it (T-34596).
let place = (space: Named, app: Named | null) =>
  app ? `${space.slug}/${app.slug}` : space.slug

// And what that means at the domain, in a sentence, because the difference is
// the whole feature: a space's domain is the space's own hostname under
// another name, and an app's domain is that app and nothing else.
let serving = (host: string, app: Named | null, to: string | null = null) =>
  to
    ? `It sends every visitor to https://${to}/, path and all.`
    : app
    ? `The app answers at https://${host}/.`
    : `Its front page answers at https://${host}/ and every app at ` +
      `https://${host}/<app>/.`

// One DNS record as a line a person copies from, and an MX record's priority,
// which their registrar asks for beside it.
let recordLine = (r: Line) =>
  `  ${r.type}  ${r.name}  →  ${r.value}` +
  (r.priority == null ? '' : `  (priority ${r.priority})`)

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

// What an attach that is not serving yet says of the owners' step, which a bare
// domain has only where its DNS provider takes a record at it
// (@yaks/platform/blockers).
let STEPPED = (host: string) =>
  (apex(host)
    ? 'Where its DNS provider is known to take a record at the domain name, the'
    : 'The') +
  ` space's owners also have adding ${host}'s records as a step in ` +
  'Finish setting up on yaks.app, written for its DNS provider, which ' +
  'checks itself off once the domain is live.'

// The other step a www name brings while nothing here serves its bare name.
let SENT = (host: string, bare: string) =>
  ` They also have sending ${bare} to ${host} as a step there, done with the ` +
  `forwarding setting where ${bare}'s DNS is managed; it waits until ${host} ` +
  'is live.'

// A bare name that only forwards, and its owners' step for it.
let forwarded = (bare: string, to: string) =>
  `The forwarding setting where ${bare}'s DNS is managed sends its visitors ` +
  `to https://${to}/. It needs no record at ${bare} for that.`

let FORWARD = (bare: string, to: string) =>
  `The space's owners have sending ${bare} to ${to} as a step in Finish ` +
  `setting up on yaks.app, written for its DNS provider; it waits until ` +
  `${to} is live.`

let noMail = (host: string) =>
  `No mail is set up at ${host}: a www name takes none.`

let dmarc = (mail: string) =>
  `If the domain has no DMARC policy, add TXT _dmarc.${mail} → v=DMARC1; p=none.`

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
    : `: ${host} is served by its CNAME, which DNS lets hold no MX`) +
  '.'

// A mail record's line in domain_status, marked as a step's reading marks it.
let arrival = (r: Line) => `${r.arrived ? '✓' : '…'}${recordLine(r).slice(1)}`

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
        // One hostname is one place. Whose it is stays out of the refusal
        // unless it is this space's: another space's app names are not this
        // caller's to learn. Attached here already, to this place, attaching
        // it again updates its destination and repairs a missing provider
        // attachment.
        let taken = await p.taken(name)
        let mine = rows.find((h) =>
          h.name == name && (!h.serves || h.serves == aim || h.trashed)
        )
        let steps = (host: string) => {
          let bare = bareOf(host)
          let served = rows.some((h) => h.name == bare && !h.trashed)
          return STEPPED(host) +
            (bare && !to && !served ? SENT(host, bare) : '')
        }
        // What attaching a name that only forwards says: its mail, whose
        // records are all it asks for, and the step that forwards it.
        let sent = async (to: string, mail: MailDomain | null) => {
          let m = mail ? await p.mail.setUp(mail) : null
          return {
            text: [
              `${name} is attached to ${place(space, app)}. ${
                forwarded(name, to)
              }`,
              mail
                ? `${mailAt(name, mail.name)} ${
                  mailboxes(mail.name, space, app, await p.apps())
                }`
                : noMail(name),
              ...mail && m
                ? m.records.length
                  ? [
                    `Its mail records, where ${name}'s DNS is managed:`,
                    m.records.map(recordLine).join('\n'),
                    dmarc(mail.name),
                  ]
                  : [unready(name, mail.name, m)]
                : [],
              FORWARD(name, to),
            ].join('\n\n'),
            space,
          }
        }
        // A domain attached before it took mail is given mail now, and one
        // whose mail could not be set up then is set up now.
        if (mine) {
          // One that only forwarded was never given a hostname.
          let lost = (mine.stage == 'error' || mine.trashed ||
            (mine.to && mine.stage != 'active')) &&
            !await asked(p.custom(name))
          let forward = to && await p.forwards({
            name,
            to,
            stage: lost ? 'pending' : mine.stage,
          }, false)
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
          let recs = [
            ...custom ? p.records(name, verification) : [],
            ...m?.records ?? [],
          ]
          return {
            text:
              `${name} is attached to ${place(space, app)}. ${
                serving(name, app, to)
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
                  (mail && m?.records.length ? `\n\n${dmarc(mail.name)}` : '')
                : mail && m
                ? unready(name, mail.name, m)
                : '') +
              (stepped ? `\n\n${steps(name)}` : ''),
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
        if (to && await p.forwards({ name, to, stage: 'pending' }, false)) {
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
        let { read, records: recs } = await p.refresh(row, custom)
        if (!read) {
          throw refuse('conflict', `${name} was detached while attaching`)
        }
        // Mail in the same list as the web, so the person adds them at once.
        let m = mail ? await p.mail.setUp(mail) : null
        let mailed = mail && m
          ? `${mailAt(name, mail.name)} ${
            m.records.length
              ? `The records from ${m.records[0].name} on are its own. `
              : unready(name, mail.name, m) + ' '
          }${mailboxes(mail.name, space, app, await p.apps())}\n\n${
            m.records.length ? dmarc(mail.name) + '\n\n' : ''
          }`
          : `${noMail(name)}\n\n`
        return {
          text:
            `${name} is attached to ${place(space, app)}. ${
              serving(name, app, to)
            }\n\n` +
            `Add these records where ${name}'s DNS is managed:\n\n` +
            [...recs, ...m?.records ?? []].map(recordLine).join('\n') +
            '\n\n' + (apex(name) ? p.apexHelp : '') +
            `${read}\n\n${mailed}DNS usually takes minutes and can take a ` +
            'day. The domain is live within minutes of its records being ' +
            `found. domain_status(hostname: '${name}') says where it is.` +
            `\n\n${steps(name)}`,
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
        let rows = (await p.hosts()).filter((h) => !want || h.name == want)
        if (want && !rows.length) {
          throw refuse(
            'missing',
            `${space.slug} has no domain ${want} — domain_attach it, or ` +
              'domain_status with no hostname for the ones it has',
          )
        }
        if (!rows.length) {
          return {
            text: `${space.slug} has no custom domain. It answers at ` +
              `https://${p.spaceHost}/; domain_attach puts the space, ` +
              'or one of its apps, on a domain the person owns.',
            space,
          }
        }
        p.reachable()
        let apps = await p.apps()
        // Each record's arrival read from the provider, as the web's is
        // read, and the addresses the place has there.
        let mailStatus = async (
          name: string,
          mail: MailDomain | null,
          app: A | null,
        ) => {
          if (!mail && !takesMail(name)) return `· ${noMail(name)}`
          if (!mail) {
            return `… mail: none yet — domain_attach(hostname: '${name}') ` +
              'again gives it mail'
          }
          let m = await p.mail.read(mail)
          let them = mailboxes(mail.name, space, app, apps)
          if (ready(m)) {
            return `✓ mail: ${
              m.records.length
                ? `every record at ${mail.name} has arrived`
                : `${mail.name} sends through this platform's own account`
            }. ${them}\n${dmarc(mail.name)}`
          }
          if (!m.records.length) {
            return `${m.absent ? '✗' : '…'} mail: ${
              unready(name, mail.name, m)
            }`
          }
          let arrived = m.records.filter((r) => r.arrived).length
          return `… mail: ${arrived} of ${m.records.length} records at ` +
            `${mail.name} have arrived. ${them}\n` +
            m.records.map(arrival).join('\n') + `\n${dmarc(mail.name)}`
        }
        let lines = []
        for (let row of rows) {
          if (row.trashed) {
            lines.push(
              `${row.name} — in the trash. Its hostname and mail domain stay held. ` +
                'domain_attach with the same hostname restores it; domain_detach with purge: true asks an owner to release it for good.',
            )
            continue
          }
          if (
            !row.serves || (row.space && row.serves != space.eid &&
              !apps.some((a) => a.eid == row.serves))
          ) {
            lines.push(
              `${row.name} — unattached. Assign it to an app in Domains at ${p.manage}.`,
            )
            continue
          }
          // What this domain points at. `hosts` answered only the rows aimed
          // into this space, so no app here is the space's own form and never
          // a row we cannot read.
          let app = apps.find((a) => a.eid == row.serves) ?? null
          let www = rows.find((h) => h.name == row.to) ??
            (row.to && (await p.hosts()).find((h) => h.name == row.to))
          let forward = await p.forwards(row, !!www && www.stage == 'active')
          if (row.to && forward) {
            lines.push(
              [
                `${row.name} → ${place(space, app)}. ${
                  forwarded(row.name, row.to)
                }`,
                forward.done
                  ? `✓ ${row.name} sends its visitors to ${row.to}.`
                  : `… ${row.name} does not send its visitors to ${row.to} ` +
                    `yet. Do this once ${row.to} is live:\n\n` +
                    `${forward.directions}\n`,
                await mailStatus(row.name, row.mail, app),
              ].join('\n'),
            )
            continue
          }
          let now = await p.custom(row.name).then((k) => p.refresh(row, k))
            .catch(failing(p, 'domain_status'))
          let live = (now ?? row).stage == 'active'
          lines.push(
            [
              `${row.name} → ${place(space, app)}${live ? ' — live.' : '.'} ` +
              serving(row.name, app, row.to),
              now
                ? now.read ?? 'It was detached while it was being checked.'
                : 'Its status is unavailable right now. Try again in a few ' +
                  'minutes.',
              ...now && !live ? now.records.map(recordLine) : [],
              await mailStatus(row.name, row.mail, app),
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
        let offers = await p.offers(query)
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
