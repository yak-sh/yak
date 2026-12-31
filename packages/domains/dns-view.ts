// The Domains page's DNS list, editor and history, using the same preview as the tool.
import { createElement as h } from 'react'
import {
  Button,
  type El,
  Field,
  Form,
  More,
  Notice,
  Rows,
} from '@yaks/ui/parts'
import type { Dns } from './dns.ts'
import { dnsLine, dnsLines, dnsWarnings } from './dns.ts'

export type DnsView = Dns & {
  review?: string
  writers?: Record<string, string>
}

let hidden = (name: string, value: string) => h(Form.Hidden, { name, value })
let button = (label: string) => h(Button, { type: 'submit' }, label)
let ask = (
  path: string,
  domain: string,
  op: string,
  ...parts: (El | false)[]
) =>
  h(
    Form,
    { method: 'post', action: path },
    hidden('dns_domain', domain),
    hidden('op', op),
    ...parts,
  )

let record = (domain: string, key: string, required: boolean) => {
  let field = (
    name: string,
    label: string,
    placeholder: string,
    type = 'text',
  ) => {
    let id = `${domain}-${key}-${name}`
    return h(
      Form.Field,
      null,
      h(Form.Label, { for: id }, label),
      h(Field, {
        id,
        name: `${key}_${name}`,
        placeholder,
        type,
        maxLength: name == 'content' ? 4096 : 253,
        required: required && name != 'priority' && name != 'ttl',
      }),
    )
  }
  return h(
    Form.Field,
    { as: 'fieldset' },
    h(
      Form.Label,
      { as: 'legend' },
      required ? 'New DNS record' : 'Current DNS record to replace (optional)',
    ),
    field('type', 'Type', 'A, TXT, CNAME, MX…'),
    field('name', 'Name', `@, shop, or shop.${domain}`),
    field('content', 'Value', 'DNS record value'),
    field('priority', 'MX priority', '10', 'number'),
    field('ttl', 'TTL in seconds', 'Provider default', 'number'),
  )
}

export let dnsView = (
  path: string,
  name: string,
  state?: { words: string; refused?: boolean; dns?: DnsView },
): El => {
  let d = state?.dns
  let delta = d?.preview?.change ?? d?.instructions
  return h(
    More,
    { mod: 'quiet', open: state ? true : undefined, 'data-domain-dns': '' },
    h(More.Summary, { 'aria-label': `DNS for ${name}` }, 'DNS records'),
    h(
      More.Body,
      null,
      ask(path, name, 'list', button(d ? 'Refresh records' : 'Show records')),
      state?.words && h(Notice, null, state.words),
      d?.manual &&
        h(
          Notice,
          null,
          'Only public records at this name are shown. Make changes at the DNS provider.',
        ),
      delta &&
        h(
          Notice,
          null,
          h(
            'ul',
            null,
            [...dnsLines(delta), ...dnsWarnings(delta)].map((word) =>
              h('li', { key: word }, word)
            ),
          ),
          d?.review &&
            h(Button, { as: 'a', href: d.review }, 'Review and apply'),
        ),
      d && (!d.records.length ? h(Rows.Meta, null, 'No DNS records found.') : h(
        Rows,
        { as: 'ul' },
        d.records.map((r, i) =>
          h(
            Rows.Item,
            { as: 'li', key: i },
            h(Rows.Main, null, h(Rows.Name, { mod: 'wrap' }, dnsLine(r))),
            ask(
              path,
              name,
              'remove',
              hidden('record', JSON.stringify(r)),
              button('Review removal'),
            ),
          )
        ),
      )),
      ask(
        path,
        name,
        'add',
        record(name, 'add', true),
        record(name, 'old', false),
        button('Preview changes'),
      ),
      d && d.changes.some((c) => c.done) &&
        h(
          Rows,
          { as: 'ul', 'aria-label': 'DNS change history' },
          d.changes.filter((c) => c.done).map((c) =>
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
                  [c.by && d.writers?.[c.by], c.at?.slice(0, 10)].filter(
                    Boolean,
                  ).join(' · '),
                ),
              ),
              ask(
                path,
                name,
                'undo',
                hidden('undo', c.id),
                button('Review undo'),
              ),
            )
          ),
        ),
    ),
  )
}
