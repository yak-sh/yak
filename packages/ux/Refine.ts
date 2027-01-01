/**
 * What narrows and orders a list: a field whose conditions are pills inside
 * it and whose words search the text, and the list's named orders beside it.
 * It is controlled by `Refine{q, sort}` and emits the same: `q` is a query in
 * the one grammar, `sort` the key of one of `orders`. Its suggestions come
 * from `rows` (./refining.ts) and float over the page.
 *
 * Drawn on a server it is a form that sends `q` and `sort`, so a page works
 * before its script does; ./refine-page.ts binds it.
 *
 * @module
 */
import {
  createElement as h,
  type FormEvent,
  type JSX,
  type ReactNode,
  useMemo,
  useState,
} from 'react'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Form, Search, Select } from '@yaks/ui/parts'
import {
  asked,
  asking,
  conditionsOf,
  labelOf,
  type Names,
  offers,
  type Order,
  searching,
} from './refining.ts'
import { type Token, TokenPicker } from './TokenPicker.ts'

/** What a list is narrowed by and the key of its order. */
export type Refined = { q?: string; sort?: string }
/** The page entity for one list's refinement. */
export let refineAt = (list: string): string => derivedEid(`Refine|${list}`)
/** What a bundle says of its list. */
export let refinedOf = (e?: Bundle): Refined => (e?.Refine ?? {}) as Refined

/** The refinement an address keeps. A form sent without its script sends each
 * condition as a `q` of its own. */
export let refinedAt = (params: URLSearchParams): Refined => ({
  q: params.getAll('q').filter(Boolean).join(' '),
  sort: params.get('sort') ?? undefined,
})

export type RefineProps = {
  e: Bundle
  onChange?: (b: Bundle) => void
  /** what the field is called, such as `Filter apps` */
  label: string
  id: string
  /** the orders the list offers, its own first */
  orders?: readonly Order[]
  /** rows the suggestions are read from: all of the list, or a good part */
  rows?: Bundle[]
  names?: Names
  /** said under the field: nothing matches, or why a query was refused */
  status?: string
  /** the field was reached, so its rows are wanted */
  onReach?: () => void
  action?: string
  children?: ReactNode
}

export let Refine = (
  {
    e,
    onChange = () => {},
    label,
    id,
    orders = [],
    rows = [],
    names = {},
    status,
    onReach,
    action,
    children,
  }: RefineProps,
): JSX.Element => {
  let { q = '', sort } = refinedOf(e)
  let { conditions, words } = asked(q)
  let [text, setText] = useState(words)
  let suggested = useMemo(() => conditionsOf(rows, names), [rows, names])
  let emit = (next: Refined) =>
    onChange({ entity: e.entity, Refine: { q, sort, ...next } })
  let type = (text: string) => {
    setText(text)
    let words = searching(text)
    let next = asking(conditions, words ?? '')
    if (next != q) emit({ q: next })
  }
  // A typed line may hold several conditions, and words beside them.
  let take = (tokens: Token[], left: string) => {
    let all = tokens.map((t) => asked(t.value))
    let text = [left, ...all.map((a) => a.words)].filter(Boolean).join(' ')
    setText(text)
    emit({
      q: asking(all.flatMap((a) => a.conditions), searching(text) ?? ''),
    })
    return text
  }
  return h(
    Search,
    {
      mod: 'refine',
      label,
      action,
      status,
      onFocus: onReach,
      onSubmit: (event: FormEvent) => event.preventDefault(),
      field: h(TokenPicker, {
        id,
        name: 'q',
        label,
        initial: words,
        placeholder: 'Filter or search',
        text,
        eager: true,
        choices: [],
        find: (_, typed) => offers(typed, suggested, rows, conditions, names),
        tokens: conditions.map((value) => ({
          value,
          label: labelOf(value, names),
        })),
        onTokens: take,
        onText: type,
        typed: () => undefined,
      }),
    },
    conditions.map((value) => h(Form.Hidden, { key: value, name: 'q', value })),
    orders.length > 1
      ? h(
        Select,
        {
          name: 'sort',
          'aria-label': 'Order',
          value: sort ?? orders[0].key,
          onChange: (event: FormEvent<HTMLSelectElement>) =>
            emit({
              // The list's own order is the one left unsaid.
              sort: event.currentTarget.value == orders[0].key
                ? undefined
                : event.currentTarget.value,
            }),
        },
        orders.map((o) => h('option', { key: o.key, value: o.key }, o.label)),
      )
      : null,
    children,
  )
}

/** A list's refinement as a page draws it: what the field and orders are, and
 * where its rows are. With `from`, the server answers the query at `action`
 * and `from` answers the rows its suggestions are read from; with `items`,
 * the rows are those on the page, each saying what it carries in `data-row`
 * (`carries`), or a table's, read by their headings. */
export type RefineView = {
  list: string
  label: string
  orders?: readonly Order[]
  names?: Names
  action?: string
  from?: string
  items?: string
  groups?: string
  /** query parameters of the page the form sends on */
  keep?: Record<string, string>
}

/** What a drawn row carries, for the element that draws it. */
export let carries = (
  row: Record<string, unknown>,
): { 'data-row': string } => ({ 'data-row': JSON.stringify(row) })

/** What `view` and its state draw, the same on a server and in its page. */
export let refineOf = (
  view: RefineView,
  state: Refined,
  more: Partial<RefineProps> = {},
): JSX.Element =>
  h(
    Refine,
    {
      e: { entity: { eid: refineAt(view.list) }, Refine: state },
      id: `refine-${view.list}-q`,
      label: view.label,
      orders: view.orders,
      names: view.names,
      action: view.action,
      ...more,
    },
    Object.entries(view.keep ?? {}).map(([name, value]) =>
      h(Form.Hidden, { key: name, name, value })
    ),
  )

/** A list's `Refine` on a page drawn by a server, which
 * `@yaks/ux/refine-browser` takes over where it stands. */
export let RefineForm = (
  { view, q, sort, controls: _, ...props }: {
    view: RefineView
    controls?: string
    [attribute: string]: unknown
  } & Refined,
): JSX.Element =>
  h(
    'div',
    {
      ...props,
      className: 'Search_Refine',
      id: `refine-${view.list}`,
      'data-refine': JSON.stringify(view),
      'data-kept': '',
    },
    refineOf(view, { q, sort }),
  )
