import { createElement as h, Fragment, type ReactNode } from 'react'
import {
  Button,
  Card,
  Field,
  Form,
  More,
  Notice,
  Pairs,
  Rows,
  Select,
  Stack,
} from '@yaks/ui/parts'
import { Answer } from '@yaks/ux'
import { copyable, section } from './page-parts.ts'
import { DOMAIN_RENEWAL } from './plans.ts'
import { amount } from './price.ts'
import { chatPath, managePath } from './routes.ts'
import { type SpaceChoice, spacePick } from './space-pick.ts'

/** The field of the Operator's door that holds a domain to connect. */
export let CONNECT = 'connect_domain'

export let domainSections = {
  owned: section('owned-domains', 'Your domains', 'renew transfer'),
  attach: section(
    'domain-attach',
    'Use a domain you own',
    'attach custom connect',
  ),
  find: section('domain-search', 'Find a domain', 'buy register'),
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
   * that DNS is managed, until it serves and its mail flows. One connected by
   * its nameservers has none. */
  records?: DnsRecord[]
  /** What is wrong, in a sentence, while it is stuck. */
  problem?: string
  /** What to do at a bare domain, in a sentence, or which record to leave
   * alone for now. */
  hint?: string
  /** Why its mail has no records to add yet, in a sentence. */
  mail?: string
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
  /** The bare domain's own record. Only the advanced records view shows it. */
  bare?: boolean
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
export type Note = { words: string; refused?: boolean }

/** What came of each press, by the form it was in: `point:<name>`,
 * `transfer:<name>`, `choose:<name>`, and `search` for the search and its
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
) =>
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
  r.type != 'CNAME' ? r.type : r.mail ? 'mail' : 'site'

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
        pair('Status', r.arrived ? 'Found' : 'Not found yet'),
      )
    ),
  )

// Where a domain's setup stands, until it serves: what is wrong when
// something is, and the records left to add.
let setup = (domain: Domain) => [
  domain.stage == 'pending' && web(domain).length > 0 && h(
    Rows.Meta,
    { 'data-domain-stage': 'pending' },
    'Setting up. Make the changes below where this domain’s DNS is managed; this updates as each arrives. DNS usually takes minutes and can take a day.',
  ),
  domain.problem && h(
    Notice,
    { mod: 'negative', 'data-domain-stage': 'error' },
    `${domain.problem} Check that the records below match exactly.`,
  ),
  domain.hint && h(Rows.Meta, null, domain.hint),
  web(domain).length > 0 && dnsRecords(web(domain)),
  mailed(domain).length > 0 && h(
    Rows.Meta,
    null,
    'To send and receive mail at this domain, add these records too.',
  ),
  mailed(domain).length > 0 && dnsRecords(mailed(domain)),
  domain.mail && h(Rows.Meta, { 'data-domain-mail': '' }, domain.mail),
]

let web = (domain: Domain) =>
  (domain.records ?? []).filter((r) => !r.mail && !r.bare)
let bareRecords = (domain: Domain) =>
  (domain.records ?? []).filter((r) => r.bare)
let mailed = (domain: Domain) => (domain.records ?? []).filter((r) => r.mail)

// The bare domain's own record, folded under the records. It is the escape
// hatch for someone who knows their DNS: the default flow never shows it.
let advancedRecords = (domain: Domain) =>
  bareRecords(domain).length > 0 && h(
    More,
    { mod: 'quiet', 'data-domain-advanced': '' },
    h(
      More.Summary,
      { 'aria-label': `Advanced records for ${domain.name}` },
      'Advanced records',
    ),
    h(
      More.Body,
      null,
      h(
        Rows.Meta,
        null,
        'Only for DNS you manage yourself, where your provider takes a record at the bare domain name.',
      ),
      dnsRecords(bareRecords(domain)),
    ),
  )

// What a person who keeps their own DNS does, folded away: every record to
// add. It is the only place a record appears, and a domain with nothing to
// add has no fold.
let byHand = (domain: Domain) =>
  domain.records?.length || domain.problem || domain.hint || domain.mail
    ? h(
      More,
      { mod: 'quiet', 'data-domain-self': '' },
      h(
        More.Summary,
        { 'aria-label': `Set up ${domain.name} myself` },
        'Set it up myself',
      ),
      h(More.Body, null, ...setup(domain), advancedRecords(domain)),
    )
    : null

/** A domain's row for the space `space`: its name, where it stands in one
 * plain line, and until it is live the way back to the Operator's
 * conversation. */
export let ownedDomain = (
  space: string,
  domain: Domain,
  apps: DomainApp[],
  checkout = false,
  notes: Notes = {},
  spaces: SpaceChoice[] = [],
) => {
  let path = managePath('domains', space)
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
          { href: chatPath(space), 'data-domain-continue': '' },
          'Continue with the Operator',
        ),
      ),
    ),
    h(
      Rows.Detail,
      { mod: 'plain' },
      byHand(domain),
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
          Select,
          {
            name: 'destination',
            'aria-label': `App for ${domain.name}`,
          },
          option('', 'Unattached', domain.destination),
          domain.destination == 'space' &&
            option('space', 'This space', domain.destination),
          apps.map((a) => option(a.eid, a.title || a.slug, domain.destination)),
        ),
        h(Button, {
          type: 'submit',
          'aria-label': `Save destination for ${domain.name}`,
        }, 'Save'),
        noted(notes[`point:${domain.name}`], 'data-domain-message'),
      )
      : null,
  )
}

export type DomainPage = {
  domains: Domain[]
  search?: string
  found?: DomainOffer[]
  error?: string
  /** The domains suggested for the space, from its name and its apps'. */
  suggested?: { found: DomainOffer[]; error?: string; ready: boolean }
  checkout: boolean
  canBuy: boolean
  renewed?: string
  ordered?: string
  /** What came of each press. */
  notes?: Notes
  /** The spaces a domain can be offered to. */
  spaces?: SpaceChoice[]
}

// A domain bought elsewhere: its name begins the person's conversation with
// the space's Operator, which connects it. The form is sent to the door the
// dashboard's ask box uses (./dashboard-view.ts), and that
// door makes the name a request (./domain-settings.ts `connectAsk`).
let attachCard = (space: string, page: DomainPage) =>
  h(
    Card,
    {
      id: domainSections.attach.id,
      title: domainSections.attach.title,
    },
    page.canBuy
      ? h(
        Form,
        {
          method: 'post',
          action: managePath('operator', space),
          enctype: 'multipart/form-data',
          'data-operator-start': '',
          'data-domain-connect': '',
        },
        hidden('page', managePath('domains', space)),
        h(
          Form.Field,
          null,
          h(Form.Label, { for: 'attach-domain' }, 'Domain'),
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
        h('a', { href: managePath('billing', space) }, 'Compare plans'),
        '.',
      ),
  )

export let domainsPage = (
  space: string,
  apps: DomainApp[],
  page: DomainPage,
) => {
  let path = managePath('domains', space)
  return [
    h(
      Card,
      {
        id: domainSections.owned.id,
        title: domainSections.owned.title,
        subtitle: DOMAIN_RENEWAL,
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
              space,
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
    attachCard(space, page),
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
        h('a', { href: managePath('billing', space) }, 'Compare plans'),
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

export let domainRenewals = (space: string, domains: Domain[]) =>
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
                href: `${managePath('domains', space)}#${
                  encodeURIComponent(domain.name)
                }`,
              }, domain.name),
            ),
            h(Rows.Meta, null, domain.renewal),
          ),
        )
      ),
    ),
  )
