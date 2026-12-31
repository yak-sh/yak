// The domain tools ./vocab.json declares (domain_connect, domain_attach,
// domain_status, domain_detach, domain_search), and what they say.
// domain_connect prepares a domain for its nameservers to be switched to the
// host's (`./zone`), after which the host writes every record itself;
// domain_attach leaves the DNS with the person, who adds each record: of a name
// below a domain, or of a bare name whose DNS provider takes a record at it.
// Any other bare name is given none. What a call reaches is ./attach's
// `Opened`, which the host lends.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { refuse, text } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import {
  apex,
  type Attached,
  bareOf,
  established,
  hostname,
  type Line,
  type Mail,
  type MailDomain,
  type Named,
  type Opened,
  others,
  type Reading,
  ready,
  type Their,
} from './attach.ts'
import { offerLine, type Rec } from './mod.ts'
import { foundWords, MAIL_TOO, type ToAdd, toAdd } from './setup.ts'
import { claimed, type Proposed, proposed } from './theirs.ts'
import {
  type Checked,
  checked,
  type Connected,
  connected,
  Full,
  said,
  sentence,
} from './zone.ts'

/** What a host lends the domain tools, as their `reach` option. */
export type Reach<
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
> = {
  /** the space a call names, and its app when `app` asks for one, at the
   * standing the tool needs, or a refusal of the caller */
  domains: (
    args: Comp,
    standing: 'read' | 'write' | 'owner',
    app: boolean,
  ) => Promise<Opened<S, A, K, R>>
}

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
// (@yaks/connections/blockers).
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

// What the nameservers of a domain wait on before they are given.
let held = (
  domain: string,
  c: { stands: Checked['stands']; until?: string },
): string =>
  c.stands == 'dnssec'
    ? 'The nameservers are given a day after DNSSEC is seen off.'
    : c.stands == 'clearing'
    ? 'Other DNS servers can hold the old setting for a day, and the domain ' +
      'would stop answering for them. The nameservers are given ' +
      (c.until ? `after ${c.until}.` : 'a day after it is seen off.')
    : 'Once they agree nothing is missing, ' +
      `domain_connect(hostname: '${domain}', confirmed: true) gives the ` +
      'nameservers.'

/** What domain_connect answers for a prepared domain, as lines the Operator
 * reads out: where it will open, the registrar, DNSSEC first where it is on,
 * the records found for its owner to go over, the nameservers to set once they
 * have, its email, and what could not be copied. */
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
        'seen off. The nameservers wait a day after that, since other DNS ' +
        'servers can hold the old setting that long.',
      ]
      : [],
    ...c.stands == 'clearing' ? [`DNSSEC is off. ${held(domain, c)}`] : [],
    ...switched || c.confirmed ? [] : [
      `These are the records ${domain} will have here` +
      (c.records.length
        ? `:\n\n${c.records.map(recLine).join('\n')}`
        : ': none.') +
      '\n\nGo over them with the person in plain words, by what each is for, ' +
      `and ask what else uses ${domain}: a newsletter, a store, a calendar, a ` +
      'door or phone system. A name of its own that nothing points at cannot ' +
      `be found. ${held(domain, c)}`,
    ],
    ...switched || c.stands == 'switch'
      ? [
        switched
          ? `The nameservers have already changed. domain_status(hostname: ` +
            `'${domain}') finishes the setup and says when it is live.`
          : `The one thing to do${at}: replace every nameserver ${domain} has with ` +
            `these two.\n\n${c.nameservers.map((n) => `  ${n}`).join('\n')}`,
      ]
      : [],
    c.email
      ? `${domain} has email. Its mail records were copied, so its email ` +
        `keeps working as it is. Mail the site sends goes at mail.${domain}.`
      : `${domain} has no email today. Mail the site sends goes at ${domain}.`,
    c.lacking.length
      ? 'These live records could not be copied. Each stops answering once ' +
        'the nameservers change unless it is added by hand:\n\n' +
        c.lacking.map(recLine).join('\n')
      : 'Every live mail and verification record found was copied.',
    ...c.unread?.length
      ? [
        'DNS did not answer these lookups, so a record there may have been ' +
        `missed. Call domain_connect(hostname: '${domain}') again before the ` +
        'nameservers change:\n\n' +
        c.unread.map((u) => `  ${u.type} ${u.name}`).join('\n'),
      ]
      : [],
    ...switched ? [] : [
      `domain_status(hostname: '${domain}') says where the switch stands. ` +
      'A registrar usually takes minutes and can take a day.',
    ],
  ].join('\n\n')
}

/** What domain_connect answers where a domain's DNS is at a provider whose
 * account cannot be used yet: what to do about it. */
export let unreached = (domain: string, their: Their): string =>
  [
    `${domain}'s DNS is at ${their.title}. yaks.app can add its records there ` +
    'for the person, with no copying and no change of nameservers.',
    their.problem ??
      `Connect the ${their.title} account that holds ${domain} at ` +
        `${their.connect}.`,
    ...their.account
      ? [`The connected account is ${their.account}.`]
      : their.problem
      ? [`Connections: ${their.connect}`]
      : [],
    `Then call domain_connect(hostname: '${domain}') again. Nothing has ` +
    'changed. domain_attach lists the records instead, for a person who would ' +
    'rather add them by hand.',
  ].join('\n\n')

/** What domain_connect answers for a domain set up in its owner's own account:
 * the changes to agree to, or where it stands once they are agreed. */
export let theirsText = (
  domain: string,
  where: string,
  their: Their,
  { add, drop }: Proposed,
  c?: Checked,
): string => {
  let lines = (records: Rec[]) => records.map(recLine).join('\n')
  let at = `the ${their.title} account ${their.account}`
  return [
    `${domain} will open ${where}: www.${domain} will serve it and ${domain} ` +
    'will send its visitors there.',
    ...c
      ? [
        sentence(c.said),
        ...add.length || drop.length
          ? [
            'Its last records go in once its certificate is ready. That ' +
            'happens by itself, usually within the hour. ' +
            `domain_status(hostname: '${domain}') says when it is live.`,
          ]
          : [],
      ]
      : [
        add.length
          ? `These records will be added in ${at}:\n\n${lines(add)}`
          : `Every record is already in ${at}.`,
        ...drop.length
          ? [
            'These will be replaced, once the new site is ready to take over, ' +
            `and put back if ${domain} is released from here:\n\n${
              lines(drop)
            }`,
          ]
          : [],
        'A TXT record that proves the certificate may be added as well. ' +
        `Everything else in ${domain}'s DNS stays as it is, its email ` +
        'included, and its nameservers do not change.',
        'Show the person each record and whose account it is. Once they ' +
        `agree, domain_connect(hostname: '${domain}', confirmed: true) makes ` +
        'the changes. Nothing has been changed there yet.',
      ],
  ].join('\n\n')
}

// What the answer that gives the nameservers adds where the host can change
// them in the registrar account the space connected.
let pointing = (domain: string, their: Their, done: boolean): string =>
  done
    ? `The nameservers were changed in the ${their.title} account ` +
      `${their.account}. The person has nothing to do. Seeing the change can ` +
      'take a day.'
    : their.problem ??
      `${domain} is registered in the connected ${their.title} account ` +
        `${their.account}, so the person need not do this themselves. If they ` +
        `agree, domain_connect(hostname: '${domain}', nameservers: true) ` +
        'changes them.'

/** What domain_status answers for a connected domain. */
export let checkedText = (
  domain: string,
  where: string,
  c: Checked,
): string =>
  [
    `${domain} → ${where}. ${sentence(c.said)}`,
    c.theirs
      ? c.stands == 'agree'
        ? `domain_connect(hostname: '${domain}') lists the records to add, ` +
          'for the person to agree to.'
        : 'Its DNS stays with the provider its owner uses.'
      : c.nameservers.length
      ? (['switch', 'finishing', 'live'].includes(c.stands)
        ? `Nameservers to set: ${c.nameservers.join(', ')}.`
        : c.stands == 'confirm' || c.stands == 'prepare'
        ? `domain_connect(hostname: '${domain}') lists the records found, to ` +
          `go over with the person. ${held(domain, c)}`
        : held(domain, c)) + ` Seen now: ${c.seen.join(', ') || 'none'}.`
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

/** The implementations of the tools ./vocab.json declares. */
export let runs = <
  S extends Named,
  A extends Named,
  K,
  R extends Attached = Attached,
>(
  _host: unknown,
  { reach }: { reach: Reach<S, A, K, R> },
): Runs => ({
  domain_connect: async (call) => {
    let args = argsOf(call)
    let typed = hostname(args.hostname)
    let domain = bareOf(typed) ?? typed
    let www = `www.${domain}`
    let p = await reach.domains(args, 'owner', args.app != null)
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
        refusalWords(
          `${typed} is a name below a domain. `,
          commandRef('domain_connect'),
          ' takes the whole domain, herbusiness.com; ',
          commandRef('domain_attach'),
          ' puts one name below a domain here and leaves the rest of its DNS alone',
        ),
      )
    }
    let rows = await p.hosts()
    let gated = p.gated(others(rows, www))
    if (gated) return saying(gated)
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
          refusalWords(
            `${name} is attached to another space on this platform. If it `,
            "is the person's domain, whoever attached it has to release it through ",
            commandRef('domain_detach', { hostname: name, purge: true }),
            ' and an owner’s confirmation page first',
          ),
        )
      }
    }
    p.reachable()
    // The hostnames the domain will have, written now so the place it
    // opens is kept: one serving, and the other sending to it.
    let naming = async (bare: boolean) => {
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
      await p.apply(
        bare
          ? [row(domain, null, held[1]), row(www, domain, held[0])]
          : [row(www, null, held[0]), row(domain, www, held[1])],
      )
    }
    let unprepared = (e: unknown): never => {
      failing(p, 'domain_connect')(e)
      throw refuse(
        'unavailable',
        `${domain} could not be prepared right now. Try again in a few ` +
          'minutes.',
      )
    }
    let their = await p.their(domain).catch(unprepared)
    let [claim] = await p.connecting.graph.read(
      line`.domain_zone.name=${domain}&.domain_zone.space=${space.eid}&?trashed`,
    )
    let kept = (claim?.domain_zone as { connection?: unknown } | undefined)
      ?.connection
    if (kept && !their?.here) {
      throw refuse(
        'conflict',
        refusalWords(
          `${domain} was set up where its owner keeps its DNS, and its `,
          'nameservers have changed since. Release it with ',
          commandRef('domain_detach', { hostname: domain }),
          ', then connect it again.',
        ),
      )
    }
    if (their?.here && (kept || !claim)) {
      if (!their.zones) return saying(unreached(domain, their))
      let ports = { ...p.connecting, zones: their.zones, resolve: p.resolve }
      let of = { name: domain, space: space.eid }
      let agreed = await claimed(ports, {
        ...of,
        where: their.where!,
        confirmed: args.confirmed === true,
      }).catch(unprepared)
      await naming(false)
      let c = agreed ? await checked(ports, of).catch(unprepared) : undefined
      let change = await proposed(ports, of).catch(unprepared)
      return saying(theirsText(domain, place(space, app), their, change, c))
    }
    let serving = www
    let zones = p.zones(domain)
    let c = await connected(
      { ...p.connecting, zones, resolve: p.resolve },
      {
        name: domain,
        space: space.eid,
        confirmed: args.confirmed === true,
      },
    ).catch((e) => {
      failing(p, 'domain_connect')(e)
      throw refuse(
        'unavailable',
        e instanceof Full
          ? refusalWords(
            `${domain} cannot be connected this way right now: too many `,
            'domains here are still waiting for their nameservers to ',
            `change. That has been reported, and nothing about ${domain} `,
            'has changed. ',
            commandRef('domain_attach'),
            ` still serves ${www} for an owner who adds its records.`,
          )
          : `${domain} could not be prepared right now. Try again in a ` +
            'few minutes.',
      )
    })
    if (c.stands != 'held') {
      // A domain that sends www to the bare name keeps that direction:
      // browsers remember the redirect, so the other one would loop.
      let base = `https://${www}/`
      let sent = await p.connecting.sends(base)
      // Where the bare name can only be sent on, www serves whatever it did.
      let bare = !(await zones.redirects?.())?.length &&
        (held[0]?.to == domain ||
          !!sent && URL.canParse(sent, base) &&
            new URL(sent, base).hostname == domain)
      serving = bare ? domain : www
      await naming(bare)
    }
    let text = connectedText(domain, place(space, app), c, serving)
    if (c.stands != 'switch' || !their?.point && !their?.problem) {
      return saying(text)
    }
    let point = args.nameservers === true ? their.point : undefined
    if (point) await point(c.nameservers).catch(unprepared)
    return saying(`${text}\n\n${pointing(domain, their, !!point)}`)
  },
  domain_attach: async (call) => {
    let args = argsOf(call)
    let name = hostname(args.hostname)
    let to = args.to == null || args.to === '' ? null : hostname(args.to)
    // The app is the whole difference between the two forms, so it is
    // the one argument that says which: named, the domain is that app's;
    // left out, it is the space's (T-34596).
    let p = await reach.domains(args, 'owner', args.app != null)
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
    if (gated) return saying(gated)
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
          refusalWords(
            `${to} is not a domain of ${place(space, app)} — use `,
            commandRef('domain_attach'),
            ' there first, then this one with to',
          ),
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
    if (!mine && taken) {
      throw refuse(
        'conflict',
        rows.some((h) => h.name == name)
          ? `${name} already serves another address in this space — move it from Domains`
          : refusalWords(
            `${name} is attached to another space on this platform. If it `,
            "is the person's domain, whoever attached it has to release it through ",
            commandRef('domain_detach', { hostname: name, purge: true }),
            ' and an owner’s confirmation page first',
          ),
      )
    }
    // What attaching a bare name says: what it opens and, while it or its
    // mail waits, the one thing its owner does, then its records where its
    // DNS provider takes one there. One bought here waits on nothing of
    // theirs, and one connected by its nameservers has its DNS here, so
    // neither has a record to list.
    let bought = apex(name) && await p.bought(name)
    let zoned = apex(name) && !bought && (await p.connecting.graph.read(
          line`.domain_zone.name=${name}&.domain_zone.space=${space.eid}&!trashed`,
        )).length > 0
    let bare = async (
      stands: string,
      live: boolean,
      mail: MailDomain | null,
      m: Mail | null,
      look?: () => Promise<Reading | null>,
    ) => {
      let view = bought || zoned || !look
        ? null
        : await byHand(p, name, { live, mail, m, look })
      let listed = view && (view.records || view.hint) ? byHandText(view) : null
      return saying([
        `${name} is attached to ${place(space, app)}. ${stands}`,
        ...mail
          ? [
            `${mailAt(name, mail.name)} ${
              mailboxes(mail.name, space, app, await p.apps())
            }`,
          ]
          : [],
        ...bought || (live && (!m || ready(m))) ? [] : [bareWay(name, !!view)],
        ...listed ? [listed] : [],
        ...view && mail && m && !ready(m) && !m.records.length
          ? [unready(name, mail.name, m)]
          : [],
        ...bought || live ? [] : [STEPPED(name)],
      ].join('\n\n'))
    }
    let staged = (eid: string, mail: MailDomain | null = null): Bundle => ({
      entity: { eid },
      hostname: {
        serves: aim,
        to,
        ...mine ? {} : {
          name,
          stage: 'pending',
          verification: {},
          at: new Date().toISOString(),
        },
      },
      ...mine?.trashed ? { trashed: null } : {},
      ...mail ? { mail_domain: mail } : {},
    })
    // The nameserver path reserves the name and its destination, without
    // buying a custom hostname or setting up mail nobody can configure yet.
    if (
      apex(name) && !bought && !(mine && established(mine)) &&
      (zoned || !await p.bareType(name))
    ) {
      await p.apply([staged(mine?.eid ?? mint())])
      let mail = mine?.mail ?? null
      return await bare(
        to ? unpointed(name, to) : bareServing(name, app, to, false, reached),
        false,
        mail,
        null,
      )
    }
    // An attachment on the records path gets any mail it was missing.
    if (mine) {
      let lost = (mine.stage == 'error' || mine.trashed ||
        (mine.to && mine.stage != 'active') ||
        (apex(name) && !established(mine) && !mine.verification?.value)) &&
        !await asked(p.custom(name))
      let custom = lost ? await asked(p.provision(name)) : null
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
          ...custom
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
      return saying(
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
      )
    }
    p.reachable()
    let mail = takesMail(name) ? await p.mail.place(name) : null
    // Reserve the name before spending a custom hostname on it. If the
    // provider refuses the attachment, return its reservation.
    let eid = mint()
    await p.apply([staged(eid, mail)])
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
    return saying(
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
    )
  },
  domain_status: async (call) => {
    let args = argsOf(call)
    let p = await reach.domains(args, 'read', false)
    let { space } = p
    let want = args.hostname == null ? null : hostname(args.hostname)
    let all = await p.hosts()
    let rows = all.filter((h) => !want || h.name == want)
    if (want && !rows.length) {
      throw refuse(
        'missing',
        refusalWords(
          `${space.slug} has no domain ${want} — use `,
          commandRef(apex(want) ? 'domain_connect' : 'domain_attach'),
          ', or ',
          commandRef('domain_status'),
          ' with no hostname for the ones it has',
        ),
      )
    }
    if (!rows.length) {
      return saying(
        `${space.slug} has no custom domain. It answers at ` +
          `https://${p.spaceHost}/; domain_connect puts the space, ` +
          'or one of its apps, on a domain the person owns.',
      )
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
        return ours
          ? `… mail at ${mail.name} is still being set up. ${them}`
          : `… mail at ${mail.name} is not set up yet: it comes with the ` +
            `nameserver change. ${them}`
      }
      if (!m.records.length) {
        return `${m.absent ? '✗' : '…'} mail: ${unready(name, mail.name, m)}`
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
          { ...p.connecting, zones: p.zones(domain), resolve: p.resolve },
          { name: domain, space: space.eid },
        ).catch((e) => {
          // An owner who took back the use of their account is told so, and
          // the space's other domains are still read.
          if (!(e instanceof CallError) || e.code != 'access') {
            return failing(p, 'domain_status')(e)
          }
          lines.push(`${domain} → ${place(space, app)}. ${e.message}`)
          return undefined
        })
        if (c === undefined) continue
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
      let listed = view && (view.records || view.hint) ? byHandText(view) : null
      let stands = bare && !live && !ours && !view && row.to
        ? unpointed(row.name, row.to)
        : (bare ? bareServing : serving)(row.name, app, row.to, live, reached)
      lines.push(
        [
          `${row.name} → ${place(space, app)}${
            live ? ' — live.' : '.'
          } ${stands}`,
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
    return saying(lines.join('\n\n'))
  },
  domain_detach: async (call) => {
    let args = argsOf(call)
    let name = hostname(args.hostname)
    let p = await reach.domains(args, 'write', false)
    let { space } = p
    let row = (await p.hosts()).find((h) => h.name == name)
    if (!row) {
      throw refuse(
        'missing',
        refusalWords(
          `${space.slug} has no domain ${name} — `,
          commandRef('domain_status'),
          ' says which domains it has',
        ),
      )
    }
    if (args.purge === true) {
      if (!row.trashed) {
        throw refuse('arguments', 'Move the domain to the trash first.')
      }
      return saying(await p.purge(row))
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
    return saying(await p.trash(row))
  },
  domain_search: async (call) => {
    let args = argsOf(call)
    let query = text(args.query, 'query').trim()
    let p = await reach.domains(args, 'owner', false)
    let offers = await p.offers(query).catch((e) => {
      failing(p, 'domain_search')(e)
      throw refuse(
        'unavailable',
        'Domain search is unavailable right now. Try again in a few ' +
          'minutes.',
      )
    })
    return saying(
      (offers.length
        ? offers.map(offerLine).join('\n')
        : `No names found for ${query}.`) +
        '\n\n' +
        `Search and manage domains at ${p.manage}. ` +
        'Domains come with the Plus plan. You pay the registrar’s price ' +
        'for the first year, with no markup. ' + p.renewal +
        ' The space owns the domain and can attach it to an app at any time.',
    )
  },
})
