// The Domains page's DNS records: a list grouped by what each record does,
// one form to add or edit a record, and the history, over the tool's preview.
import { createElement as h } from 'react'
import {
  Button,
  Composer,
  type El,
  Field,
  Form,
  More,
  Notice,
  Rows,
  Select,
} from '@yaks/ui/parts'
import type { Dns } from './dns.ts'
import { DNS_GROUPS, dnsGroup, dnsLines, dnsWarnings } from './dns.ts'
import { relative } from './dns-hosts.ts'
import { unquoted } from './doh.ts'
import type { Rec } from './mod.ts'

export type DnsView = Dns & {
  review?: string
  writers?: Record<string, string>
}

/** Where the view's forms go: the Domains page, and the Operator's door. */
export type DnsDoors = { domains: string; operator: string }

/** Each type a person picks from, what it is in plain words, and what its
 * value holds. */
export let DNS_TYPES: [type: string, says: string, value: string][] = [
  ['A', 'Website address', 'The address the service gave, like 203.0.113.10.'],
  [
    'CNAME',
    'Another name to follow',
    'The hostname the service gave, like shops.example.net.',
  ],
  [
    'TXT',
    'Text or verification code',
    'The text the service gave, exactly as written.',
  ],
  ['MX', 'Mail server', 'The mail server’s hostname, like mx.example.net.'],
  [
    'AAAA',
    'Website address, IPv6',
    'The IPv6 address the service gave, like 2001:db8::10.',
  ],
  ['SRV', 'Service location', 'Priority, weight, port and target, in order.'],
  [
    'CAA',
    'Certificate authority',
    'Flags, tag and value, like 0 issue "letsencrypt.org".',
  ],
  ['NS', 'Nameserver for a name below', 'The nameserver’s hostname.'],
]

let hidden = (name: string, value: string) => h(Form.Hidden, { name, value })
let ask = (
  at: DnsDoors,
  domain: string,
  op: string,
  props: Record<string, unknown>,
  ...parts: (El | false | undefined)[]
) =>
  h(
    Form,
    { method: 'post', action: at.domains, ...props },
    hidden('dns_domain', domain),
    hidden('op', op),
    ...parts,
  )

let shown = (r: Rec) =>
  `${r.priority == null ? '' : `Priority ${r.priority} · `}${
    r.type == 'TXT' ? unquoted(r.content) : r.content
  }`

// One form for a record: new, or `was` with what is there filled in.
let recordForm = (at: DnsDoors, domain: string, key: string, was?: Rec) => {
  let id = (name: string) => `dns-${domain}-${key}-${name}`
  let types = was && !DNS_TYPES.some(([t]) => t == was.type)
    ? [...DNS_TYPES, [was.type, 'Other', ''] as (typeof DNS_TYPES)[number]]
    : DNS_TYPES
  let name = was ? relative(was.name, domain) : ''
  return ask(
    at,
    domain,
    was ? 'replace' : 'add',
    { 'data-dns-form': '' },
    was && hidden('record', JSON.stringify(was)),
    !was && h(
      Form.Field,
      null,
      h(
        Form.Label,
        { for: id('pasted') },
        'Paste what the service gave you ',
        h(Form.Optional, null, '(optional)'),
      ),
      h(Field, {
        id: id('pasted'),
        name: 'pasted',
        lines: true,
        maxLength: 4096,
        placeholder: 'e.g. Add this TXT record: google-site-verification=…',
        'data-dns-paste': '',
        'aria-describedby': id('pasted-hint'),
      }),
      h(
        Form.Hint,
        { id: id('pasted-hint') },
        'The boxes below fill in from it. Check them before continuing.',
      ),
    ),
    h(
      Form.Field,
      null,
      h(Form.Label, { for: id('type') }, 'Type'),
      h(
        Select,
        { id: id('type'), name: 'add_type', 'data-dns-type': '' },
        types.map(([type, says]) =>
          h('option', {
            key: type,
            value: type,
            selected: type == (was?.type ?? 'TXT'),
          }, `${says} (${type})`)
        ),
      ),
    ),
    h(
      Form.Field,
      null,
      h(
        Form.Label,
        { for: id('name') },
        'Name ',
        h(Form.Optional, null, '(optional)'),
      ),
      h(Field, {
        id: id('name'),
        name: 'add_name',
        value: name == '@' ? '' : name,
        maxLength: 253,
        placeholder: 'e.g. www or shop',
        autocomplete: 'off',
        spellcheck: false,
        'aria-describedby': id('name-hint'),
      }),
      h(
        Form.Hint,
        { id: id('name-hint') },
        `What comes before ${domain}. Leave empty, or type @, for ${domain} itself.`,
      ),
    ),
    h(
      Form.Field,
      null,
      h(Form.Label, { for: id('content') }, 'Value'),
      h(Field, {
        id: id('content'),
        name: 'add_content',
        value: was
          ? was.type == 'TXT' ? unquoted(was.content) : was.content
          : '',
        maxLength: 4096,
        required: true,
        placeholder: 'What the service gave you',
        autocomplete: 'off',
        spellcheck: false,
      }),
      types.filter(([, , hint]) => hint).map(([type, , hint]) =>
        h(Form.Hint, { key: type, 'data-dns-for': type }, hint)
      ),
    ),
    h(
      Form.Field,
      { 'data-dns-for': 'MX' },
      h(Form.Label, { for: id('priority') }, 'Priority'),
      h(Field, {
        id: id('priority'),
        name: 'add_priority',
        type: 'number',
        value: was?.priority == null ? '' : String(was.priority),
        placeholder: '10',
        'aria-describedby': id('priority-hint'),
      }),
      h(
        Form.Hint,
        { id: id('priority-hint') },
        'The number beside the mail server. Lower is tried first.',
      ),
    ),
    h(
      More,
      { mod: 'quiet' },
      h(More.Summary, null, 'Advanced options'),
      h(
        More.Body,
        null,
        h(
          Form.Field,
          null,
          h(Form.Label, { for: id('ttl') }, 'TTL in seconds'),
          h(Field, {
            id: id('ttl'),
            name: 'add_ttl',
            type: 'number',
            value: was?.ttl == null ? '' : String(was.ttl),
            placeholder: 'Automatic',
            'aria-describedby': id('ttl-hint'),
          }),
          h(
            Form.Hint,
            { id: id('ttl-hint') },
            'How long others remember this record. Leave empty unless the service names one.',
          ),
        ),
      ),
    ),
    h(
      Form.Actions,
      null,
      h(Button, { type: 'submit', mod: 'go' }, 'Review change'),
    ),
  )
}

let recordRow = (
  at: DnsDoors,
  domain: string,
  r: Rec,
  i: number,
  edits: boolean,
) =>
  h(
    Rows.Item,
    { as: 'li', key: i, 'data-dns-record': r.type },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { mod: 'wrap' }, r.name),
      h(Rows.Meta, { mod: 'wrap' }, shown(r)),
    ),
    h(Rows.Status, null, r.type),
    edits && h(
      Rows.Detail,
      { mod: 'plain' },
      h(
        Form.Actions,
        null,
        h(
          More,
          { mod: 'quiet', 'data-dns-edit': '' },
          h(
            More.Summary,
            { 'aria-label': `Edit the ${r.type} record at ${r.name}` },
            'Edit',
          ),
          h(More.Body, null, recordForm(at, domain, `r${i}`, r)),
        ),
        ask(
          at,
          domain,
          'remove',
          { 'data-dns-remove': '' },
          hidden('record', JSON.stringify(r)),
          h(Button, {
            type: 'submit',
            'aria-label': `Remove the ${r.type} record at ${r.name}`,
          }, 'Remove'),
        ),
      ),
    ),
  )

// The records, under what each does.
let grouped = (at: DnsDoors, domain: string, records: Rec[], edits: boolean) =>
  h(
    Rows,
    { as: 'ul', 'data-dns-records': '' },
    DNS_GROUPS.flatMap(([group, says]) => {
      let mine = records.map((r, i) => [r, i] as const)
        .filter(([r]) => dnsGroup(r) == group)
      return mine.length
        ? [
          h(Rows.Kind, { as: 'li', key: group, 'data-dns-group': group }, says),
          ...mine.map(([r, i]) => recordRow(at, domain, r, i, edits)),
        ]
        : []
    }),
  )

// Saying it instead: the words go to the space's Operator.
let operatorAsk = (at: DnsDoors, domain: string) =>
  h(
    Composer,
    {
      as: 'form',
      method: 'post',
      action: at.operator,
      enctype: 'multipart/form-data',
      'data-operator-start': '',
      'data-dns-ask': '',
    },
    hidden('page', at.domains),
    h(Composer.Field, {
      lines: true,
      name: 'say',
      required: true,
      placeholder:
        `Or ask the Operator, e.g. “Add the record Google gave me to ${domain}”`,
      'aria-label': `Ask the Operator about DNS for ${domain}`,
    }),
    h(Composer.Send, { type: 'submit' }, 'Ask'),
  )

let history = (at: DnsDoors, name: string, d: DnsView) => {
  let done = d.changes.filter((c) => c.done)
  return done.length > 0 && h(
    More,
    { mod: 'quiet', 'data-dns-history': '' },
    h(More.Summary, null, 'Recent changes'),
    h(
      More.Body,
      null,
      h(
        Rows,
        { as: 'ul', 'aria-label': 'DNS change history' },
        done.map((c) =>
          h(
            Rows.Item,
            { as: 'li', key: c.id },
            h(
              Rows.Main,
              null,
              h(Rows.Name, { mod: 'wrap' }, dnsLines(c.change).join('; ')),
              h(
                Rows.Meta,
                null,
                [c.by && d.writers?.[c.by], c.at?.slice(0, 10)].filter(Boolean)
                  .join(' · '),
              ),
            ),
            h(
              Rows.Actions,
              { mod: 'compact' },
              ask(
                at,
                name,
                'undo',
                {},
                hidden('undo', c.id),
                h(Button, { type: 'submit' }, 'Review undo'),
              ),
            ),
          )
        ),
      ),
    ),
  )
}

/** A domain's DNS records under one fold. `state` is what its last read or
 * press came to; `copy` is the records still to add where its DNS is managed
 * elsewhere. */
export let dnsView = (
  at: DnsDoors,
  name: string,
  state?: { words: string; refused?: boolean; dns?: DnsView },
  copy?: El,
): El => {
  let d = state?.dns
  let delta = d?.preview?.change
  return h(
    More,
    { mod: 'quiet', open: state ? true : undefined, 'data-domain-dns': name },
    h(More.Summary, { 'aria-label': `DNS for ${name}` }, 'DNS records'),
    h(
      More.Body,
      null,
      state?.words && h(Notice, {
        role: 'status',
        mod: state.refused ? 'negative' : undefined,
        'data-dns-said': '',
      }, state.words),
      !d && (!state?.words || state.refused) &&
        ask(
          at,
          name,
          'list',
          { 'data-dns-list': '' },
          h(Button, { type: 'submit' }, 'Show records'),
        ),
      delta &&
        h(
          Notice,
          { 'data-dns-review': '' },
          h(
            'ul',
            null,
            [...dnsLines(delta), ...dnsWarnings(delta)].map((word) =>
              h('li', { key: word }, word)
            ),
          ),
          d?.review &&
            h(
              Button,
              { as: 'a', mod: 'go', href: d.review },
              'Review and apply',
            ),
        ),
      d?.manual && h(
        Notice,
        { 'data-dns-elsewhere': '' },
        d.where
          ? [
            `DNS for ${d.domain} is managed at ${d.where.title}. Make changes there: `,
            h('a', { key: 'a', href: d.where.page }, `open ${d.where.title}`),
            '.',
          ]
          : `DNS for ${d.domain} is managed where the domain was set up, not on yaks.app. Make changes there.`,
      ),
      d?.manual && copy,
      d && !d.manual && h(
        More,
        { mod: 'quiet', 'data-dns-new': '' },
        h(More.Summary, null, 'New record'),
        h(More.Body, null, recordForm(at, d.domain, 'new')),
      ),
      d && d.manual && d.records.length > 0 &&
        h(Rows.Note, null, `What ${name} answers with now:`),
      d && (d.records.length ? grouped(at, d.domain, d.records, !d.manual) : h(
        Rows.Note,
        { 'data-dns-none': '' },
        d.manual ? `No records found at ${name}.` : 'No DNS records yet.',
      )),
      d && operatorAsk(at, name),
      d && history(at, name, d),
    ),
  )
}
