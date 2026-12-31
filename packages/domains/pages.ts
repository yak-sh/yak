import { createElement as h, Fragment, type ReactNode } from 'react'
import {
  Button,
  Card,
  type El,
  Field,
  Form,
  type Making,
  More,
  Notice,
  Pairs,
  Rows,
  Select,
  Stack,
} from '@yaks/ui/parts'
import { Answer } from '@yaks/ux'
import type { Choice, Links } from './connect.ts'
import { type DnsView, dnsView } from './dns-view.ts'
import { emailChoices } from './email-view.ts'
import { foundWords, MAIL_TOO, type MailUse } from './setup.ts'
import { copyable, type PageSection, section } from '@yaks/ui/page-section'
import { amount } from '@yaks/text/money'
import { type SpaceChoice, spacePick } from '@yaks/ui/space-pick'

/** What a space's domain pages take from their host: where they link to, and
 * what its plans say of renewal. */
export type DomainHost = {
  /** the space's Domains page, which its forms post to */
  domains: string
  /** where its plans are compared */
  billing: string
  /** the door a name to connect is sent to */
  operator: string
  /** the Operator's conversation */
  chat: string
  /** which domain's renewal a plan includes, in a sentence or two */
  renewalTerms: string
}

/** The field of the Operator's door that holds a domain to connect. */
export let CONNECT = 'connect_domain'

/** The field beside it naming the connected account a domain was picked from. */
export let CONNECT_IN = 'connect_in'

export let domainSections: {
  owned: PageSection
  attach: PageSection
  find: PageSection
} = {
  owned: section('owned-domains', 'Your domains', 'renew transfer'),
  attach: section(
    'domain-attach',
    'Use a domain you own',
    'attach custom connect',
  ),
  find: section('domain-search', 'Find a domain', 'buy register'),
}

/** What the Domains page's title bar offers to make. */
export let domainsNew: Making = {
  label: 'New domain',
  href: `#${domainSections.find.id}`,
}

export type Domain = {
  name: string
  destination: string
  renewal?: string
  chosen?: boolean
  canChoose?: boolean
  payment?: { expires: string; cents: number; extra: number }
  /** Where it stands, in one plain line, in place of what it opens. */
  status?: string
  canPoint?: boolean
  canTransfer?: boolean
  /** How far its setup has come: serving, waiting on a step, or stuck. */
  stage?: 'active' | 'pending' | 'error'
  /** For a domain whose owner keeps its DNS, the records left to add where
   * that DNS is managed, until it serves and its mail flows
   * (@yaks/domains/setup `toAdd`). A bare name has them only where its DNS
   * provider takes a record at it, and one connected by its nameservers has
   * none. */
  records?: DnsRecord[]
  /** What is wrong, in a sentence, while it is stuck. */
  problem?: string
  /** Which record to leave alone for now, in a sentence. */
  hint?: string
  /** Why its mail has no records to add yet, in a sentence. */
  mail?: string
  /** Sending from it and receiving at it, each turned on by itself. */
  email?: MailUse[]
  /** Where its owner approves the records left to add, at a DNS provider that
   * can add them itself (./connect.ts). */
  connect?: Links
}

/** One DNS record to add or change, and whether it has arrived. */
export type DnsRecord = {
  type: string
  name: string
  value: string
  priority?: number
  arrived?: boolean
  /** What it is for, or the change to make, in one sentence
   * (@yaks/domains/setup `lineOf`). */
  purpose?: string
  /** One of the records its mail needs, which the web does not. */
  mail?: boolean
}

export type DomainOffer = {
  name: string
  first?: string
  renewal?: string
  cents?: number
  renews?: number
  unavailable?: string
}

export type DomainApp = { eid: string; title: string; slug: string }

/** What came of a press on the page, said where it was pressed. */
export type Note = { words: string; refused?: boolean; dns?: DnsView }

/** What came of each press, by the form it was in: `point:<name>`,
 * `transfer:<name>`, `choose:<name>`, `email:<name>`, and `search` for the search and its
 * checkouts. */
export type Notes = Record<string, Note>

// Where a form says what came of it: hidden until something did.
let noted = (note: Note | undefined, attr: string) =>
  h(Notice, {
    role: 'status',
    [attr]: '',
    hidden: !note,
    mod: note?.refused ? 'negative' : undefined,
  }, note?.words)

let hidden = (name: string, value: string | number) =>
  h(Form.Hidden, { name, value })

export let offers = (
  path: string,
  found: DomainOffer[],
  checkout: boolean,
  error?: string,
): ReactNode | (ReactNode | null)[] =>
  error ? h(Notice, { mod: 'negative' }, error) : [
    found.some((o) => o.first) ? null : h(
      Rows.Note,
      null,
      'No available domains match this search. Try another name.',
    ),
    h(
      Rows,
      { as: 'ul' },
      found.map((offer) =>
        h(
          Rows.Item,
          {
            as: 'li',
            key: offer.name,
            'data-available': offer.first ? '' : undefined,
          },
          h(
            Rows.Main,
            null,
            h(Rows.Name, null, offer.name),
            offer.first
              ? h(
                Rows.Meta,
                null,
                `${offer.first} first year · ${offer.renewal} per year to renew.`,
              )
              : h(Rows.Meta, null, offer.unavailable),
          ),
          offer.first && checkout
            ? h(
              Rows.Actions,
              {
                as: 'form',
                mod: 'compact',
                method: 'post',
                action: path,
                'data-domain-buy': '',
              },
              hidden('billing', 'domain'),
              hidden('domain', offer.name),
              hidden('cents', offer.cents!),
              offer.renews == null ? null : hidden('renews', offer.renews),
              h(Button, {
                mod: 'go',
                type: 'submit',
                'aria-label': `Buy ${offer.name} for ${offer.first}`,
              }, `Buy · ${offer.first}`),
            )
            : null,
        )
      ),
    ),
  ]

// Domains made from the space's name and its apps', in a place as tall as a
// handful of them from the start, so what loads into it moves nothing.
let suggestions = (
  path: string,
  suggested: NonNullable<DomainPage['suggested']>,
  checkout: boolean,
) =>
  h(
    'div',
    { 'data-domain-suggested': '' },
    h(
      Rows,
      { as: 'div', mod: 'held' },
      h(Rows.Note, null, 'Available for this space'),
      h(Answer<DomainOffer>, {
        answered: {
          rows: suggested.found,
          ready: suggested.ready,
          refused: suggested.error,
        },
        empty:
          'Nothing available from this space’s names. Search for one above.',
        loading: 'Finding domains for this space…',
        name: 'domain suggestions',
        failed: 'Suggestions could not load.',
        children: (rows) => offers(path, rows, checkout),
      }),
    ),
  )

let option = (id: string, name: string, current: string) =>
  h('option', { value: id, selected: id == current }, name)

let transfer = (
  path: string,
  name: string,
  spaces: SpaceChoice[],
  note?: Note,
) =>
  h(
    More,
    { mod: 'quiet' },
    h(More.Summary, { 'aria-label': `Transfer ${name}` }, 'Transfer…'),
    h(
      More.Body,
      null,
      h(
        Form,
        { method: 'post', action: path, 'data-domain-transfer': '' },
        hidden('transfer_domain', name),
        spacePick({
          id: `transfer-${name}`,
          name: 'receiving_space',
          label: 'Space to receive it',
          spaces,
          by: 'slug',
          hint:
            'An owner of that space can accept in Updates. The domain and its renewal then move to their space.',
          empty:
            'You have no other space to move it to yet. Make one, or add a friend on yaks.app.',
        }),
        spaces.length ? h(Button, { type: 'submit' }, 'Offer transfer') : null,
        noted(note, 'data-domain-message'),
      ),
    ),
  )

let pair = (key: string, value: ReactNode) =>
  h(Fragment, null, h(Pairs.Key, null, key), h(Pairs.Value, null, value))

// What a copy button calls a record: its type, or what it does where the
// type is a word only DNS uses.
let called = (r: DnsRecord) =>
  !['CNAME', 'ALIAS', 'ANAME'].includes(r.type)
    ? r.type
    : r.mail
    ? 'mail'
    : 'site'

// Each record to add, its name and value copied apart, since a registrar
// asks for them in separate boxes.
let dnsRecords = (all: DnsRecord[]) =>
  h(
    Stack,
    { 'data-domain-records': '' },
    all.map((r) =>
      h(
        Pairs,
        { key: `${r.type} ${r.name} ${r.value}` },
        r.purpose && pair('For', r.purpose),
        pair(
          'Type',
          r.priority == null ? r.type : `${r.type} · priority ${r.priority}`,
        ),
        pair('Name', copyable(r.name, `the ${called(r)} record’s name`)),
        pair('Value', copyable(r.value, `the ${called(r)} record’s value`)),
        pair('Status', foundWords(r.arrived)),
      )
    ),
  )

// Where a domain's setup stands, until it serves: what is wrong when
// something is, and the records left to add.
let setup = (domain: Domain) => [
  domain.stage == 'pending' && web(domain).length > 0 && h(
    Rows.Meta,
    { 'data-domain-stage': 'pending' },
    'Setting up. Make the changes below where this domain’s DNS is managed. DNS usually takes minutes and can take a day. Reload the page to check again. A daily check also puts the domain live once the changes arrive.',
  ),
  domain.problem && h(
    Notice,
    { mod: 'negative', 'data-domain-stage': 'error' },
    `${domain.problem} Check that the records below match exactly.`,
  ),
  domain.hint && h(Rows.Meta, null, domain.hint),
  web(domain).length > 0 && dnsRecords(web(domain)),
]

// The links that have a domain's DNS provider add the records of `choices`, once
// its owner approves them there.
let ADDS: Record<Choice, string> = {
  website: 'Add records',
  send: 'Add sending records',
  receive: 'Add receiving records',
}
let approve = ({ name, connect }: Domain, choices: Choice[]) => {
  let can = choices.filter((c) => connect?.urls[c])
  return can.length > 0 && h(
    Stack,
    { 'data-domain-approve': '' },
    h(
      Rows.Meta,
      { mod: 'wrap' },
      `Sign in at ${connect!.title} and approve the records. ${
        connect!.title
      } adds them for you.`,
    ),
    h(
      Form.Line,
      null,
      can.map((c) =>
        h(Button, {
          key: c,
          href: connect!.urls[c],
          mod: 'go',
          'aria-label': `${ADDS[c]} for ${name} at ${connect!.title}`,
        }, ADDS[c])
      ),
    ),
  )
}

// The email choices of a domain, folded under how each stands, and the records
// the ones turned on still wait for.
let email = (path: string, domain: Domain, note?: Note) => {
  let uses = domain.email ?? []
  if (!uses.length && !mailed(domain).length && !domain.mail) return null
  let on = uses.filter((u) => u.on).map((u) =>
    u.use == 'send' ? 'sending' : 'receiving'
  )
  return h(
    More,
    { mod: 'quiet', 'data-domain-mailing': '' },
    h(
      More.Summary,
      { 'aria-label': `Email for ${domain.name}` },
      uses.length
        ? `Email · ${on.length ? `${on.join(' and ')} on` : 'off'}`
        : 'Email',
    ),
    h(
      More.Body,
      null,
      uses.length > 0 &&
        emailChoices({ name: domain.name, email: uses, action: path, note }),
      mailed(domain).length > 0 && h(Rows.Meta, null, MAIL_TOO),
      approve(domain, ['send', 'receive']),
      mailed(domain).length > 0 && dnsRecords(mailed(domain)),
      domain.mail && h(Rows.Meta, { 'data-domain-mail': '' }, domain.mail),
    ),
  )
}

let web = (domain: Domain) => (domain.records ?? []).filter((r) => !r.mail)
let mailed = (domain: Domain) => (domain.records ?? []).filter((r) => r.mail)

// What a person who keeps their own DNS does, folded away: every record the
// website needs. A domain with nothing to
// add has no fold.
let byHand = (domain: Domain) =>
  web(domain).length || domain.problem || domain.hint
    ? h(
      More,
      { mod: 'quiet', 'data-domain-self': '' },
      h(
        More.Summary,
        { 'aria-label': `Set up ${domain.name} myself` },
        'Set it up myself',
      ),
      h(More.Body, null, ...setup(domain)),
    )
    : null

/** A domain's row on a space's Domains page: its name, where it stands in one
 * plain line, and until it is live the way back to the Operator's
 * conversation. */
export let ownedDomain = (
  at: DomainHost,
  domain: Domain,
  apps: DomainApp[],
  checkout = false,
  notes: Notes = {},
  spaces: SpaceChoice[] = [],
): El => {
  let path = at.domains
  let app = apps.find((a) => a.eid == domain.destination)
  let destination = domain.destination == 'space'
    ? 'Opens this space'
    : app
    ? app.title || app.slug
    : 'Unattached'
  let waiting = domain.stage == 'pending' || domain.stage == 'error'
  return h(
    Rows.Item,
    { as: 'li', id: domain.name, 'data-owned-domain': '' },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { mod: 'wrap' }, domain.name),
      h(
        Rows.Meta,
        { mod: 'wrap', 'data-domain-standing': '' },
        domain.status || (waiting ? 'Not live yet.' : destination),
      ),
      waiting && h(
        Rows.Meta,
        null,
        h(
          'a',
          { href: at.chat, 'data-domain-continue': '' },
          'Continue with the Operator',
        ),
      ),
    ),
    h(
      Rows.Detail,
      { mod: 'plain' },
      approve(domain, ['website']),
      byHand(domain),
      dnsView(
        at,
        domain.name,
        notes[`dns:${domain.name}`],
        domain.records?.length ? dnsRecords(domain.records) : undefined,
      ),
      email(path, domain, notes[`email:${domain.name}`]),
      domain.renewal && h(Rows.Meta, null, domain.renewal),
      domain.chosen && h(Rows.Meta, null, 'Included domain'),
      domain.canChoose && h(
        Rows.Form,
        { method: 'post', action: path, 'data-domain-choose': '' },
        hidden('choose_domain', domain.name),
        h(
          Form.Line,
          null,
          h(Button, {
            type: 'submit',
            'aria-label': `Include renewal for ${domain.name}`,
          }, 'Make included domain'),
        ),
        noted(notes[`choose:${domain.name}`], 'data-domain-message'),
      ),
      checkout && domain.payment && h(
        Rows.Form,
        { method: 'post', action: path },
        hidden('renew_domain', domain.name),
        hidden('cents', domain.payment.cents),
        hidden('expires', domain.payment.expires),
        h(
          Form.Line,
          null,
          h(
            Button,
            { type: 'submit', mod: 'go' },
            `Renew · ${amount(domain.payment.cents)}`,
          ),
        ),
      ),
      checkout && domain.payment && domain.payment.extra > 0 && h(
        Rows.Meta,
        null,
        `Checkout charges ${
          amount(domain.payment.cents + domain.payment.extra)
        } and automatically refunds ${amount(domain.payment.extra)}.`,
      ),
      domain.canTransfer
        ? transfer(
          path,
          domain.name,
          spaces,
          notes[`transfer:${domain.name}`],
        )
        : null,
    ),
    domain.canPoint
      ? h(
        Rows.Actions,
        {
          as: 'form',
          method: 'post',
          action: path,
          'data-domain-target': '',
        },
        hidden('point_domain', domain.name),
        h(
          Form.Line,
          { 'data-domain-target-line': '' },
          h(
            Select,
            {
              name: 'destination',
              'aria-label': `App for ${domain.name}`,
            },
            option('', 'Unattached', domain.destination),
            domain.destination == 'space' &&
              option('space', 'This space', domain.destination),
            apps.map((a) =>
              option(a.eid, a.title || a.slug, domain.destination)
            ),
          ),
          h(Button, {
            type: 'submit',
            'aria-label': `Save destination for ${domain.name}`,
          }, 'Save'),
        ),
        noted(notes[`point:${domain.name}`], 'data-domain-message'),
      )
      : null,
  )
}

/** An account at a registrar the space connected: the service, whose account
 * it is, and the domains in it. */
export type DomainAccount = {
  title: string
  account: string
  domains: { name: string }[]
}

export type DomainPage = {
  domains: Domain[]
  search?: string
  found?: DomainOffer[]
  error?: string
  /** The domains suggested for the space, from its name and its apps'. */
  suggested?: { found: DomainOffer[]; error?: string; ready: boolean }
  /** The registrar accounts the space connected, to pick a domain from. */
  accounts?: DomainAccount[]
  checkout: boolean
  canBuy: boolean
  renewed?: string
  ordered?: string
  /** What came of each press. */
  notes?: Notes
  /** The spaces a domain can be offered to. */
  spaces?: SpaceChoice[]
}

// The domains of an account the space connected, less those it has already,
// sent as a typed one is.
let accountPick = (
  at: DomainHost,
  { title, account, domains }: DomainAccount,
  had: Domain[],
  index: number,
) => {
  let left = domains.filter((d) => !had.some((h) => h.name == d.name))
  let id = `account-domain-${index}`
  return left.length
    ? h(
      Form,
      {
        key: id,
        method: 'post',
        action: at.operator,
        enctype: 'multipart/form-data',
        'data-operator-start': '',
        'data-domain-pick': '',
      },
      hidden('page', at.domains),
      hidden(CONNECT_IN, title),
      h(
        Form.Field,
        null,
        h(Form.Label, { for: id }, `From the ${title} account ${account}`),
        h(
          Form.Line,
          null,
          h(
            Select,
            { id, name: CONNECT, required: true },
            left.map((d) =>
              h(
                'option',
                { key: d.name, value: d.name },
                d.name,
              )
            ),
          ),
          h(Button, { type: 'submit', mod: 'go' }, 'Connect'),
        ),
      ),
    )
    : null
}

// A domain bought elsewhere: its name begins the person's conversation with
// the space's Operator, which connects it. The form is sent to the door the
// dashboard's ask box uses (@yaks/dashboard/dashboard-view), and that
// door makes the name a request (./settings.ts `connectAsk`).
let attachCard = (at: DomainHost, page: DomainPage) =>
  h(
    Card,
    {
      id: domainSections.attach.id,
      title: domainSections.attach.title,
    },
    page.canBuy
      ? (page.accounts ?? []).map((a, i) => accountPick(at, a, page.domains, i))
      : null,
    page.canBuy
      ? h(
        Form,
        {
          method: 'post',
          action: at.operator,
          enctype: 'multipart/form-data',
          'data-operator-start': '',
          'data-domain-connect': '',
        },
        hidden('page', at.domains),
        h(
          Form.Field,
          null,
          h(
            Form.Label,
            { for: 'attach-domain' },
            page.accounts?.length ? 'Another domain' : 'Domain',
          ),
          h(
            Form.Line,
            null,
            h(Field, {
              id: 'attach-domain',
              name: CONNECT,
              placeholder: 'e.g. oakmeadow.com',
              autocomplete: 'off',
              maxLength: 253,
              spellcheck: false,
              required: true,
            }),
            h(Button, { type: 'submit', mod: 'go' }, 'Connect'),
          ),
        ),
      )
      : h(
        Notice,
        null,
        'Using a domain you own comes with the Plus plan. ',
        h('a', { href: at.billing }, 'Compare plans'),
        '.',
      ),
  )

export let domainsPage = (
  at: DomainHost,
  apps: DomainApp[],
  page: DomainPage,
): El[] => {
  let path = at.domains
  return [
    h(
      Card,
      {
        id: domainSections.owned.id,
        title: domainSections.owned.title,
        subtitle: at.renewalTerms,
      },
      page.renewed && h(
        Notice,
        { role: 'status' },
        `Checkout finished for ${page.renewed}. Renewal updates once payment is confirmed.`,
      ),
      page.ordered &&
        h(
          Notice,
          { role: 'status' },
          `Checkout finished for ${page.ordered}. Registration can take a few minutes.`,
        ),
      page.domains.length
        ? h(
          Rows,
          { as: 'ul' },
          page.domains.map((d) =>
            ownedDomain(
              at,
              d,
              apps,
              page.checkout,
              page.notes,
              page.spaces,
            )
          ),
        )
        : h(Card.Sub, null, 'This space has no domains yet.'),
    ),
    attachCard(at, page),
    h(
      Card,
      {
        id: domainSections.find.id,
        title: domainSections.find.title,
        subtitle:
          'Pay the registrar’s price for the first year, with no markup.',
      },
      page.canBuy ? null : h(
        Notice,
        null,
        'Buying a domain comes with the Plus plan. ',
        h('a', { href: at.billing }, 'Compare plans'),
        '.',
      ),
      page.canBuy && !page.checkout
        ? h(Notice, null, 'Checkout is currently unavailable.')
        : null,
      h(
        Form,
        {
          method: 'get',
          action: path,
          'data-domain-search': '',
        },
        h(
          Form.Field,
          null,
          h(Form.Label, { for: 'domain-query' }, 'Domain name or keywords'),
          h(Field, {
            id: 'domain-query',
            name: 'q',
            type: 'text',
            value: page.search ?? '',
            placeholder: 'e.g. oak meadow or oakmeadow.com',
            autocomplete: 'off',
            maxLength: 253,
            spellcheck: false,
          }),
        ),
      ),
      noted(page.notes?.search, 'data-search-status'),
      h(
        'div',
        { 'data-domain-results': '' },
        page.found
          ? offers(path, page.found, page.canBuy && page.checkout, page.error)
          : null,
      ),
      page.search || !page.suggested
        ? null
        : suggestions(path, page.suggested, page.canBuy && page.checkout),
    ),
  ]
}

/** The renewals due on a space's domains, each a link to it on the space's
 * Domains page at `path`. */
export let domainRenewals = (path: string, domains: Domain[]): El =>
  h(
    Card,
    { title: 'Domain renewals' },
    h(
      Rows,
      { as: 'ul' },
      domains.map((domain) =>
        h(
          Rows.Item,
          { as: 'li' },
          h(
            Rows.Main,
            null,
            h(
              Rows.Name,
              null,
              h(Rows.Open, {
                href: `${path}#${encodeURIComponent(domain.name)}`,
              }, domain.name),
            ),
            h(Rows.Meta, null, domain.renewal),
          ),
        )
      ),
    ),
  )
