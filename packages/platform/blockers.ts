/**
 * Blockers: what a person must do before something in a space works, asked
 * for by whoever needs it, as a short list of steps. Nothing here is kept as
 * a list. The requests are the rows that already say something is missing:
 *
 * - a connection the space owns that is `needed` (an app asked for a key or a
 *   sign-in with connection_need) or `broken` (the service refused it), and
 *   that an app of the space uses for everyone (not one that asks each person
 *   to connect their own); gone once it is connected;
 * - a `need{space, app, of}` in the directory, one step each: `payments`
 *   (the space's seller can take payments, `seller.ready`, or it is the
 *   house), `bank_debit` (its account can take bank debits,
 *   `seller.bankDebit`), `donation_loan` (it granted the `borrower` space
 *   donation access, a `donation_loan` row), and `marked`, a step done outside
 *   yaks.app that nothing can tell is done, done once a person in the space
 *   marks it so (`done`), that mark being the record;
 * - a `hostname` serving the space or one of its apps whose stage is not
 *   `active`, one step each: add its DNS records where its DNS is managed,
 *   read live (`Pointing`). A name bought here, or under one, is no step,
 *   since the platform holds its DNS, nor is a name on the platform's own
 *   zone, nor a bare
 *   domain unless its DNS provider is known to take a record at it;
 * - a `www.` hostname whose bare domain nothing here serves or has a step for:
 *   send the bare domain to www where its DNS is managed (`Forward`). It waits
 *   while www is not live, and is done once the bare domain redirects there.
 *
 * A step is one thing that can be completed in isolation. Anything with a
 * completion of its own is a step of its own, and one that can only be done
 * after another `requires` it and waits until that one is done. Whoever asked
 * may leave `directions{body}` on the request: Markdown for the person, only
 * for what has no completion of its own (open a page, sign in, what to type
 * where), never pointing at a control, since the step's own button does its
 * action.
 *
 * Every step says why (`why`): what it is for, who should do it and what
 * happens if it is skipped, in the words of the `why{does, who, skipped}` its
 * asker left on the app's `uses` link or the need, and for each part left out
 * what holds of any step of its kind. A connection's says what access it asks
 * for too, read off the scopes requested (@yaks/connections/why).
 *
 * Each step's state is computed from those rows each time (`blockersOf`), so
 * a step is done the moment what fulfils it arrives, and a request is never
 * marked done by a flag (M-59035). A done need stays in the list, checked,
 * so the person sees how far they are; the list is done steps, then those
 * that can be done now, then those that wait.
 *
 * The directory answers a space's blockers as a read of the person, only to
 * an owner (`blockers`, `blockerRows`), and the page draws them as a small
 * card in the corner (./blockers-view.ts). The card, open, has an address of
 * its own, and so has each item in it (`blockersPath`); a page opened at one
 * draws it as a to-do sheet in the middle of the page instead. A step the platform
 * can do for the person (a grant, a mark) is a write of `need_request` from
 * its pane (`needRequest`), done by the directory as the space's owner
 * (`needDo`).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { holds, keyed } from '@yaks/connections/answers'
import type { Integration } from '@yaks/connections'
import {
  accessOf,
  type Reason,
  reasonFor,
  type Why,
  whyOf,
} from '@yaks/connections/why'
import { bareOf } from '@yaks/domains/attach'
import type { Forwarding } from '@yaks/domains/setup'
import { derivedEid } from '@yaks/graph/identity'
import { type Built, line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import type { VocabDoc } from '@yaks/vocab'
import blockersJson from './vocab/blockers.vocab.json' with { type: 'json' }
import {
  dashboardPath,
  foreign,
  integrationLogo,
  managePath,
} from './routes.ts'
import type { Host } from './host.ts'

let LINE = '.blocker.space='

/** The blockers of the space `eid`, as a read of the person. */
export let blockers = (eid: string): string => LINE + eid

/** The space a `blockers` line asks about, or undefined for another line. */
export let blockersSpace = (line: string): string | undefined =>
  line.startsWith(LINE) ? line.slice(LINE.length) : undefined

/** The page row's words, for the tab's page graph. */
export let blockerWords: VocabDoc = blockersJson as VocabDoc

/** What a step is of: a connection to an outside service, or a need. */
export type Of =
  | 'connection'
  | 'payments'
  | 'bank_debit'
  | 'donation_loan'
  | 'domain'
  | 'forward'
  | 'marked'

/** One step: the request it is (`request`, the eid of the connection, the
 * need or the domain's hostname), what it is of, what to do, the service's
 * logo, the titles of the apps it holds up, how it stands, what its button
 * says (`go`) and the page it opens (`href`; none for a step the button does
 * itself, `needRequest`), for a step done outside yaks.app the page it is done
 * on (`link`), the step's own address (`address`, `blockersPath`), what the
 * asker wrote for the person, the DNS records to add for a domain, and the
 * titles of the steps it waits on while it waits. */
export type Blocker = {
  request: string
  of: Of
  title: string
  logo?: string
  unblocks: string[]
  /** why the person is asked, one for each app that asks */
  why?: Reason[]
  /** what connecting a connection asks for, in plain words */
  access?: string[]
  state: Standing
  go: string
  href?: string
  link?: string
  address: string
  directions?: string
  records?: Rec[]
  after?: string[]
}

/** A DNS record as a person adds it. `purpose` says what it is for, in one
 * plain sentence. `found` says it has arrived where its DNS is managed, so
 * the step ticks it off. */
export type Rec = {
  type: string
  name: string
  value: string
  purpose?: string
  found?: boolean
}

/** A domain attachment as it stands live: its name, the app it serves (none
 * for the space), whether it serves (`live`: ownership verified and its
 * certificate active), what it still waits on in plain words, the records to
 * add as its DNS provider names them, that provider's directions, and the
 * page its records are edited on. */
export type Pointing = {
  name: string
  app?: string
  live: boolean
  pending: string[]
  records: Rec[]
  directions: string
  dns?: { title: string; page: string }
}

/** A connection as the space holds it. */
export type Held = {
  eid: string
  integration: string
  /** it holds a credential (@yaks/connections `holds`) */
  held: boolean
  /** its service refused the credential it holds */
  refused: boolean
  /** what it asks for, where the asker named it */
  scopes?: string[]
  /** the account it was connected as */
  account?: string
  directions?: string
}

/** An app's link to a connection it calls out through (`uses`), `each` when
 * every person who uses the app connects their own. */
export type Use = {
  app: string
  connection: string
  each?: boolean
  why?: Why
}

/** A `need` row of the space, and whether a person marked it done. */
export type Need = {
  eid: string
  of: string
  app?: string
  directions?: string
  requires?: string
  borrower?: string
  title?: string
  link?: string
  done?: boolean
  why?: Why
}

/** What the payment provider is called, what it calls bank debits, and the
 * page of its dashboard where an account turns them on. */
export type Provider = { title: string; bankDebit?: string; methods?: string }

/** Everything a space's blockers are computed from. */
export type Asked = {
  /** the space, by its address and its title */
  space: { slug: string; title?: string }
  seller:
    | {
      ready: boolean
      submitted: boolean
      bankDebit?: boolean
      house?: boolean
      /** what the provider is waiting for, in plain words */
      due?: string[]
    }
    | null
  /** the space's apps, by title (else slug), any in the trash marked */
  apps: { eid: string; title: string; slug?: string; trashed?: unknown }[]
  connections: Held[]
  uses: Use[]
  needs: Need[]
  /** the spaces it granted donation access, by eid */
  lent: string[]
  /** each space a need names, its title by eid */
  spaces: Map<string, string>
  /** each integration's title, the address of its logo, and itself, by name */
  integrations: Map<string, { title: string; logo?: string; of?: Integration }>
  provider: Provider
  /** each domain still to be pointed, as it stands, by its hostname's eid:
   * a step for each with a record to ask for */
  domains?: Map<string, Pointing>
  /** each bare domain still to be sent to its www name, or sent */
  forwards?: Forward[]
}

/** A bare domain (`name`) whose www name serves the space, or the app `app`:
 * how it stands at sending its visitors there, and whether www is `live`. */
export type Forward = Forwarding & {
  name: string
  app?: string
  live: boolean
}

/** How a step stands: a connection with no credential yet, or one the
 * service refused; payments not begun, begun and left unfinished, or sent
 * and waiting on the provider's review; bank debits off; a grant not made;
 * a domain not serving yet; a step outside yaks.app not marked done; waiting on another step; done. */
export type Standing =
  | 'needed'
  | 'broken'
  | 'unstarted'
  | 'unfinished'
  | 'reviewing'
  | 'off'
  | 'ungranted'
  | 'unpointed'
  | 'unforwarded'
  | 'unmarked'
  | 'waiting'
  | 'done'

let paymentsState = (seller: Asked['seller']): Standing =>
  !seller ? 'unstarted' : seller.submitted ? 'reviewing' : 'unfinished'

// The order steps of one standing take: the provider's own setup first.
let ORDER: Of[] = [
  'payments',
  'bank_debit',
  'donation_loan',
  'domain',
  'forward',
  'marked',
]

// A domain's records step, as it is titled and as the step waiting on it names
// it.
let adding = (name: string) => `Add ${name}’s DNS records`

// Where a step stands in the list: done, can be done now, or waiting.
let place = (b: Blocker) => b.state == 'done' ? 0 : b.state == 'waiting' ? 2 : 1

// Whether a domain has a record to ask for that points it here, or serves
// already. At a zone's own name (`@`) DNS allows no CNAME beside the A and MX
// records the name has, and adding one deletes them: a step there is only for
// a known provider that takes a record at it (@yaks/domains/dns-hosts `bare`,
// which the records already reflect). Any other waits for a redirect.
let askable = (d: Pointing) =>
  d.live ||
  d.records.some((r) => r.type != 'TXT' && (r.name != '@' || !!d.dns))

/**
 * The space's steps in the order a person reads them: done ones, then the
 * ones that can be done now, then the ones waiting on another, each part in
 * the provider's order (payments, bank debits, grants, domains by name,
 * marked steps) and connections last by title. Needs of one setup (payments,
 * bank debits, a grant to one space) asked by several apps are one step naming
 * each app; a marked need is always a step of its own, and so is each domain
 * still to be pointed (`domains`). A connection only some apps'
 * people connect for themselves, or that nothing uses, holds nothing up and
 * is left out, as is every request whose app is in the trash.
 *
 * ```ts
 * import { blockersOf } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * let asked = {
 *   space: { slug: 'grove' },
 *   seller: null,
 *   apps: [{ eid: 'a', title: 'Give' }],
 *   connections: [],
 *   uses: [],
 *   needs: [
 *     { eid: 'p', of: 'payments', app: 'a' },
 *     { eid: 'n', of: 'marked', title: 'Apply for nonprofit pricing', requires: 'p' },
 *   ],
 *   lent: [],
 *   spaces: new Map(),
 *   integrations: new Map(),
 *   provider: { title: 'Stripe' },
 * }
 * assertEquals(blockersOf(asked).map((b) => [b.title, b.state, b.after]), [
 *   ['Set up Stripe', 'unstarted', undefined],
 *   ['Apply for nonprofit pricing', 'waiting', ['Set up Stripe']],
 * ])
 * let ready = { ready: true, submitted: true }
 * assertEquals(blockersOf({ ...asked, seller: ready }).map((b) => b.state), ['done', 'unmarked'])
 * ```
 */
export let blockersOf = (asked: Asked): Blocker[] => {
  let live = new Map(
    asked.apps.filter((a) => !a.trashed).map((a) => [
      a.eid,
      a.title || a.slug || a.eid,
    ]),
  )
  // An app called what the space is says nothing the card does not.
  let holdsUp = (titles: string[]) =>
    unique(titles).filter((t) => t != asked.space.title)
  let { slug } = asked.space
  let seller = asked.seller
  let ready = !!seller && (seller.ready || !!seller.house)
  let provider = asked.provider.title
  // Needs of one setup are one step; a marked need is one of its own.
  let groups = new Map<string, Need[]>()
  for (let n of asked.needs) {
    if (n.app && !live.has(n.app)) continue
    // A domain's step is its hostname's (`domains`), never a need's.
    if (n.of == 'domain' || !ORDER.includes(n.of as Of)) continue
    let key = n.of == 'marked'
      ? n.eid
      : n.of == 'donation_loan'
      ? `${n.of}|${n.borrower}`
      : n.of
    groups.set(key, [...groups.get(key) ?? [], n])
  }
  let here = asked.space.title || slug
  // Why each app asks for a need, `usual` for what its own words leave out.
  let whys = (needs: Need[], usual: (app: string) => Why) =>
    reasons(needs.map((n) => {
      let app = n.app ? live.get(n.app)! : here
      return { app, ...usual(app), ...n.why }
    }))
  let step = (of: Of, needs: Need[]): Blocker => {
    let [first] = needs
    let base = {
      request: first.eid,
      of,
      address: blockersPath(slug, first.eid),
      unblocks: holdsUp(needs.flatMap((n) => n.app ? [live.get(n.app)!] : [])),
      ...said(needs.map((n) => n.directions)),
    }
    if (of == 'payments') {
      let state = ready ? 'done' : paymentsState(seller)
      let begun = state == 'unfinished' || state == 'reviewing'
      let due = !ready && waitingOn(provider, seller?.due)
      return {
        ...base,
        ...due
          ? { directions: [due, base.directions].filter(Boolean).join('\n\n') }
          : {},
        title: begun ? `Finish ${provider} setup` : `Set up ${provider}`,
        why: whys(needs, (app) => ({
          does:
            `Lets ${app} take payments. ${provider} handles each payment and sends the money to your bank account.`,
          who:
            `Someone who can give ${provider} the legal and bank details of whoever is paid.`,
          skipped: `${app} can’t take payments.`,
        })),
        state,
        go: begun ? 'Continue setup' : 'Set up payments',
        href: managePath('selling', slug),
      }
    }
    if (of == 'bank_debit') {
      return {
        ...base,
        title: `Turn on ${asked.provider.bankDebit ?? 'bank debits'}`,
        why: whys(needs, (app) => ({
          does: `Lets people pay ${app} straight from a bank account.`,
          who: `Someone who can sign in to the ${provider} account.`,
          skipped: 'People can still pay by card.',
        })),
        state: seller?.bankDebit || seller?.house ? 'done' : 'off',
        go: 'Open payment methods',
        href: asked.provider.methods ?? managePath('selling', slug),
      }
    }
    if (of == 'donation_loan') {
      let to = first.borrower ?? ''
      let name = asked.spaces.get(to) ?? 'a space'
      return {
        ...base,
        title: `Share your donation account with ${name}`,
        why: whys(needs, () => ({
          does:
            `Lets ${name} take donations, which go to ${here}’s ${provider} account.`,
          who: `An owner of ${here}.`,
          skipped: `${name} can’t take donations through ${here}.`,
        })),
        state: asked.lent.includes(to) ? 'done' : 'ungranted',
        go: 'Share account',
      }
    }
    return {
      ...base,
      title: first.title?.trim() || 'Finish this step',
      ...first.why ? { why: whys(needs, () => ({})) } : {},
      state: first.done ? 'done' : 'unmarked',
      go: 'Mark done',
      ...first.link ? { link: first.link } : {},
    }
  }
  let needing = [...groups.values()].map((needs) =>
    step(needs[0].of as Of, needs)
  )
  let pointed = [...asked.domains ?? []].filter(([, d]) => askable(d))
  let pointing = pointed.map(([eid, d]): Blocker => {
    let still = !d.live && d.pending.length
      ? `Still waiting:\n\n${d.pending.map((p) => `- ${p}`).join('\n')}`
      : undefined
    let place = d.app && live.get(d.app) || here
    return {
      request: eid,
      of: 'domain',
      why: [{
        does: `Makes ${place} open at ${d.name}.`,
        who: `Someone who can sign in to ${
          d.dns
            ? `the ${d.dns.title} account for ${d.name}`
            : `the account where ${d.name}’s DNS is managed`
        }.`,
        skipped:
          `${d.name} won’t open ${place}. Its yaks.app address keeps working.`,
      }],
      address: blockersPath(slug, eid),
      unblocks: d.app && live.has(d.app) ? holdsUp([live.get(d.app)!]) : [],
      title: adding(d.name),
      state: d.live ? 'done' : 'unpointed',
      directions: [still, d.directions].filter(Boolean).join('\n\n'),
      records: d.records,
      go: d.dns ? `Open ${d.dns.title}` : 'Open Domains',
      href: d.dns?.page ?? managePath('domains', slug),
    }
  }).sort((a, b) => a.title.localeCompare(b.title))
  // Sent before www serves, visitors would land on a page that does not load,
  // so the step waits on www's own.
  let forwarding = (asked.forwards ?? []).map((f): Blocker => {
    let request = derivedEid(`forward|${f.name}`)
    let www = `www.${f.name}`
    return {
      request,
      of: 'forward',
      why: [{
        does: `Sends people who type ${f.name} to ${www}.`,
        who: `Someone who can sign in to ${
          f.dns
            ? `the ${f.dns.title} account for ${f.name}`
            : `the account where ${f.name}’s DNS is managed`
        }.`,
        skipped:
          `People who type ${f.name} without www won’t be sent to ${www}.`,
      }],
      address: blockersPath(slug, request),
      unblocks: f.app && live.has(f.app) ? holdsUp([live.get(f.app)!]) : [],
      title: `Send ${f.name} to ${www}`,
      ...f.live
        ? {
          state: f.done ? 'done' : 'unforwarded',
          directions: f.directions,
        }
        : {
          state: 'waiting',
          after: [adding(www)],
          directions: `Do this once ${www} is live, so visitors are not sent ` +
            `to a page that does not load yet.\n\n${f.directions}`,
        },
      go: f.dns ? `Open ${f.dns.title}` : 'Open Domains',
      href: f.dns?.page ?? managePath('domains', slug),
    }
  }).sort((a, b) => a.title.localeCompare(b.title))
  let connecting = asked.connections
    .filter((c) => !c.held || c.refused)
    .flatMap((c): Blocker[] => {
      let using = asked.uses.filter((u) =>
        u.connection == c.eid && !u.each && live.has(u.app)
      )
      if (!using.length) return []
      let unblocks = holdsUp(using.map((u) => live.get(u.app)!))
      let face = asked.integrations.get(c.integration)
      let verb = c.held ? 'Reconnect' : 'Connect'
      return [{
        request: c.eid,
        of: 'connection',
        address: blockersPath(slug, c.eid),
        title: `${verb} ${face?.title ?? c.integration}`,
        ...face?.logo ? { logo: face.logo } : {},
        unblocks,
        why: reasons(using.map((u) =>
          reasonFor(u.why, {
            app: live.get(u.app)!,
            service: face?.title ?? c.integration,
            account: c.account,
            keyed: !!face?.of && keyed(face.of),
          })
        )),
        ...face?.of ? { access: accessOf(face.of, c.scopes ?? []) } : {},
        state: c.held ? 'broken' : 'needed',
        go: verb,
        href: `${managePath('connections', slug)}#${encodeURIComponent(c.eid)}`,
        ...said([c.directions]),
      }]
    })
    .sort((a, b) => a.title.localeCompare(b.title))
  // What each request is a step of, so a need can name the one it requires.
  let of = new Map<string, Blocker>()
  for (let [i, needs] of [...groups.values()].entries()) {
    for (let n of needs) of.set(n.eid, needing[i])
  }
  for (let b of connecting) of.set(b.request, b)
  let waited = needing.map((b, i) => {
    if (b.state == 'done') return b
    let before = unique(
      [...groups.values()][i].flatMap((n) => {
        let on = n.requires && of.get(n.requires)
        return on && on != b && on.state != 'done' ? [on.title] : []
      }),
    )
    return before.length
      ? { ...b, state: 'waiting' as const, after: before }
      : b
  })
  let rank = (b: Blocker) =>
    b.of == 'connection' ? ORDER.length : ORDER.indexOf(b.of)
  return [...waited, ...pointing, ...forwarding, ...connecting]
    .map((b, i) => [b, i] as const)
    .sort(([a, i], [b, j]) => place(a) - place(b) || rank(a) - rank(b) || i - j)
    .map(([b]) => b)
}

// One reason for each app asking, in the order their steps name them.
let reasons = (all: Reason[]): Reason[] =>
  [...new Map(all.map((r) => [JSON.stringify(r), r])).values()]
    .sort((a, b) => (a.app ?? '').localeCompare(b.app ?? ''))

let unique = (titles: string[]) => [...new Set(titles)].sort()

// Several asks for one setup say each of their directions, once each.
let said = (bodies: (string | undefined)[]) => {
  let all = unique(bodies.filter((b): b is string => !!b?.trim()))
  return all.length ? { directions: all.join('\n\n') } : {}
}

// What the provider is waiting for before it takes payments, as a list.
let waitingOn = (provider: string, due: string[] = []) =>
  due.length
    ? `${provider} is waiting for:\n\n${due.map((d) => `- ${d}`).join('\n')}`
    : undefined

/** A read of the directory: a filter line to the rows it selects. */
export type Read = (q: Built) => Promise<Bundle[]>

/** The space a read of blockers is about, as the directory knows it. */
export type Space = Pick<Asked, 'seller'> & {
  eid: string
  slug: string
  title?: string
}

let comp = <T>(b: Bundle, name: string) => (b[name] ?? {}) as Partial<T>

let body = (b: Bundle) => comp<{ body: string }>(b, 'directions').body

/** How the domain attachments `hostnames` (eids) stand live, by eid; one in
 * the trash or gone left out. */
export type Pointings = (
  hostnames: string[],
) => Promise<Map<string, Pointing>>

/** How the bare domain `bare` stands at sending its visitors to www, which
 * is asked of it only once `live` says www serves. */
export type Forwards = (bare: string, live: boolean) => Promise<Forwarding>

/** The blockers of `space`, whose apps are `apps` (asked beside the rest),
 * read through `read`: its connections, the links from its apps to them,
 * its needs, the donation access it granted, the hostnames serving it and its
 * apps and the names it bought, each asked at once, and the integrations its
 * connections go through, the spaces its needs name and how the domains still
 * to be pointed stand (`pointings`) after, then how each bare domain a www
 * name stands for is sent on (`forwards`). `host` says which zone is the
 * platform's own and where the logos are. */
export let blockersRead = async (
  read: Read,
  space: Space,
  apps: Asked['apps'] | Promise<Asked['apps']>,
  provider: Provider,
  host: Host = {},
  pointings: Pointings = () => Promise.resolve(new Map()),
  forwards: Forwards = () => Promise.resolve({ done: false, directions: '' }),
): Promise<Blocker[]> => {
  let known = Promise.resolve(apps)
  let [roster, held, links, asks, loans, serving, orders] = await Promise.all([
    known,
    read(line`.connection.owner=${space.eid}&?directions&?secret&?refused`),
    read(line`.edge.from.app.space=${space.eid}&.uses&?why`),
    read(line`.need.space=${space.eid}&?directions&?why&?done`),
    read(line`.donation_loan.lender=${space.eid}`),
    known.then((all) => {
      let live = all.flatMap((a) => a.trashed ? [] : [a.eid])
      return read(line`.hostname.serves=${[space.eid, ...live]}&!trashed`)
    }),
    read(line`.domain_order.space=${space.eid}&!domain_refused`),
  ])
  let connections = held.map((b): Held => {
    let c = comp<
      { integration: string; scopes: string[]; account: string; title: string }
    >(b, 'connection')
    return drop({
      eid: b.entity.eid,
      integration: String(c.integration),
      held: holds(b),
      refused: !!b.refused,
      scopes: c.scopes,
      account: c.title || c.account,
      directions: body(b),
    })
  })
  let needs = asks.map((b): Need => {
    let need = comp<Need>(b, 'need')
    return drop({
      eid: b.entity.eid,
      of: String(need.of),
      app: need.app,
      requires: need.requires,
      borrower: need.borrower,
      title: need.title,
      link: need.link,
      directions: body(b),
      why: whyOf(b),
      done: b.done ? true : undefined,
    })
  })
  let open = connections.filter((c) => !c.held || c.refused)
  let names = [...new Set(open.map((c) => c.integration))]
  let named = [...new Set(needs.flatMap((n) => n.borrower ?? []))]
  // No person can add records where the platform holds the DNS: a name bought
  // here or one under it, or a name on the platform's own zone.
  let bought = orders.map((b) =>
    String(comp<{ name: string }>(b, 'domain_order').name)
  )
  let ours = (name: string) =>
    !foreign(name, host) ||
    bought.some((b) => name == b || name.endsWith(`.${b}`))
  let hostnames = serving.flatMap((b) => {
    let h = comp<{ name: string; stage: string }>(b, 'hostname')
    return h.stage == 'active' || ours(String(h.name)) ? [] : [b.entity.eid]
  })
  let [faces, spaces, domains] = await Promise.all([
    names.length ? read(line`.integration.name=${names}`) : [],
    named.length ? read(line`.entity.eid=${named}&.space&?doc`) : [],
    hostnames.length ? pointings(hostnames) : new Map<string, Pointing>(),
  ])
  // A www name serving the place, whose bare name nothing here serves or has
  // records to ask for: only the bare name's DNS provider can send it on.
  let attached = new Map(serving.map((b) => {
    let h = comp<
      { name: string; stage: string; serves: string; to?: string }
    >(b, 'hostname')
    let name = String(h.name)
    return [name, { ...h, name, eid: b.entity.eid }]
  }))
  let forwarded = await Promise.all(
    [...attached.values()].flatMap((www) => {
      let bare = !www.to && bareOf(www.name)
      if (!bare || ours(bare)) return []
      let own = attached.get(bare)
      let records = own && domains.get(own.eid)
      if (own?.stage == 'active' || (records && askable(records))) return []
      let live = www.stage == 'active' || !!domains.get(www.eid)?.live
      let app = www.serves == space.eid ? {} : { app: www.serves }
      return [
        forwards(bare, live).then((f) => ({
          ...f,
          ...app,
          name: bare,
          live,
        })),
      ]
    }),
  )
  return blockersOf({
    space: { slug: space.slug, title: space.title },
    seller: space.seller,
    apps: roster,
    connections,
    uses: links.map((b) => {
      let edge = comp<{ from: string; to: string }>(b, 'edge')
      return {
        app: String(edge.from),
        connection: String(edge.to),
        each: !!comp<{ each: boolean }>(b, 'uses').each,
        why: whyOf(b),
      }
    }),
    needs,
    lent: loans.map((b) =>
      String(comp<{ borrower: string }>(b, 'donation_loan').borrower)
    ),
    spaces: new Map(spaces.map((b) => [
      b.entity.eid,
      comp<{ title: string }>(b, 'doc').title ||
      String(comp<{ slug: string }>(b, 'space').slug),
    ])),
    integrations: new Map(faces.map((b) => {
      let i = comp<Integration>(b, 'integration')
      let name = String(i.name)
      let logo = integrationLogo({ name, logo: i.logo, image: i.image }, host)
      return [name, {
        title: i.title || name,
        ...logo ? { logo } : {},
        of: i as Integration,
      }]
    })),
    provider,
    domains,
    forwards: forwarded,
  })
}

/** A step done from its pane, as the page writes it: the space and the
 * need. */
export type NeedRequest = { space: string; need: string }

/** The step `need` of `space` done from its pane, as a write. */
export let needRequest = (
  eid: string,
  space: string,
  need: string,
): Bundle => ({ entity: { eid }, need_request: { space, need } })

/** The step a write of `bundles` does, when it is one, else undefined. */
export let needWrite = (bundles: Bundle[]): NeedRequest | undefined => {
  let [b, ...rest] = bundles
  let asked = b?.need_request as Partial<NeedRequest> | undefined
  return !rest.length && typeof asked?.space == 'string' &&
      typeof asked.need == 'string'
    ? { space: asked.space, need: asked.need }
    : undefined
}

/** What doing a step takes: reading the directory, writing a mark as the
 * person, and granting donation access to a space as the space's owner. */
export type Doing = {
  read: Read
  mark: (need: string, done: { at: string; by: string }) => Promise<unknown>
  lend: (borrower: string) => Promise<unknown>
}

/**
 * Do the step `need` of the space `space` as `person`, its owner: grant the
 * donation access it names, or mark a step outside yaks.app done. Any other
 * step is done where its button leaves for, and is refused here.
 */
export let needDo = async (
  doing: Doing,
  space: string,
  person: string,
  need: string,
  at: string = new Date().toISOString(),
): Promise<void> => {
  let [row] = await doing.read(line`.entity.eid=${need}&.need.space=${space}`)
  let asked = row && comp<Need>(row, 'need')
  if (asked?.of == 'marked') {
    await doing.mark(need, { at, by: person })
  } else if (asked?.of == 'donation_loan' && asked.borrower) {
    await doing.lend(asked.borrower)
  } else {
    throw new CallError(
      'arguments',
      row
        ? 'That step is done on the page its button opens.'
        : 'That step is not one of this space’s.',
    )
  }
}

// A property the row has no word on is left out, as the graph keeps it.
let drop = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) =>
      v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)
    ),
  ) as T

/** The blockers of `space` as `person`'s rows, each derived from the person
 * and the request, so two people's rows never meet. */
export let blockerRows = (
  person: string,
  space: string,
  all: Blocker[],
): Bundle[] =>
  all.map((b, rank) => ({
    entity: { eid: derivedEid(`blocker|${person}|${b.request}`) },
    blocker: drop({ space, rank, ...b }),
  }))

/** The blockers of `space` that `rows` hold, in their order. */
export let blockersHeld = (rows: Bundle[], space: string): Blocker[] =>
  rows.flatMap((r) => {
    let b = r.blocker as
      | (Blocker & { space?: string; rank: number })
      | undefined
    return b?.space == space ? [b] : []
  })
    .sort((a, b) => a.rank - b.rank)
    .map(({ space: _, rank: __, ...b }) => ({
      ...b,
      unblocks: b.unblocks ?? [],
    }))

/** The query naming the card opened, and the one naming one item in it. */
export let OPEN = 'blockers'
export let ITEM = 'blocker'

/**
 * Where a space's blockers are shown open, on its Dashboard: the list, or
 * one item in it by its request.
 *
 * ```ts
 * import { blockersPath } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * assertEquals(blockersPath('grove'), '/grove?blockers')
 * assertEquals(blockersPath('grove', 'c1'), '/grove?blocker=c1')
 * assertEquals(blockersPath('yak'), '/manage/yak/dashboard?blockers')
 * ```
 */
export let blockersPath = (space: string, request?: string): string =>
  `${dashboardPath(space)}?${
    request ? `${ITEM}=${encodeURIComponent(request)}` : OPEN
  }`

/** What an address opens of the card: nothing, the list (`true`), or the
 * item it names.
 *
 * ```ts
 * import { opened } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * assertEquals(opened('/grove'), undefined)
 * assertEquals(opened('/grove?blockers'), true)
 * assertEquals(opened('https://yaks.app/grove/updates?blocker=c1'), 'c1')
 * ```
 */
export let opened = (address: string): true | string | undefined => {
  let { searchParams } = new URL(address, 'https://yaks.app')
  return searchParams.get(ITEM) || (searchParams.has(OPEN) ? true : undefined)
}
