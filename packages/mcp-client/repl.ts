/**
 * A REPL for an MCP server, drawn in a page: its tools, resources and prompts,
 * each called by hand. A tool's arguments are one value shown two ways, a form
 * from its input schema beside the JSON; the JSON-RPC request is shown before
 * it is sent; a call that can change or remove data is confirmed first; and
 * the session's calls are listed, to run again or edit.
 *
 * The host gives it the client (`./rpc.ts`), a desk that keeps what is typed,
 * storage for the session's calls, the address within the page (a URL hash)
 * and where to sign in.
 *
 * @module
 */
import {
  createElement as h,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  Body,
  Button,
  Card,
  Copy,
  Empty,
  Field,
  Form,
  Loading,
  More,
  Notice,
  Rows,
  State,
  Tabs,
} from '@yaks/ui/parts'
import { type Schema, SchemaFields } from '@yaks/ux/schema-fields'
import {
  type Answer,
  destroys,
  type Listed,
  outcome,
  request,
  type Rpc,
  type RpcClient,
} from './rpc.ts'

/** A resource as `resources/list` says it. */
export type Resource = {
  uri: string
  name?: string
  title?: string
  description?: string
  mimeType?: string
}

/** A prompt as `prompts/list` says it. */
export type Prompt = {
  name: string
  title?: string
  description?: string
  arguments?: { name: string; description?: string; required?: boolean }[]
}

/** What keeps the typed arguments, by place: @yaks/draft's desk is one. */
export type Desk = {
  text: (place: string) => string
  type: (place: string, text: string) => void
  follow: (fn: () => void) => () => void
}

/** One call made this session. */
export type Call = {
  id: string
  /** where it was sent from, whose arguments it was made with */
  place: string
  at: number
  answer: Answer
}

export type ReplProps = {
  client: RpcClient
  desk: Desk
  /** keeps this session's calls, under `slot` */
  storage: Pick<Storage, 'getItem' | 'setItem'>
  slot: string
  /** the address within the page: `tools/graph_query`, `history/…` */
  at: string
  /** where to send a person whose session ended */
  signIn: (at: string) => string
  /** leave for another address */
  leave: (to: string) => void
  now?: () => number
  report?: (error: unknown) => void
}

let TABS = ['tools', 'resources', 'prompts', 'history'] as const
type Tab = typeof TABS[number]

/** The most calls kept, and the most of a reply kept with one. */
export let KEPT = 50
export let KEPT_TEXT = 200_000

/** The calls as storage keeps them: the newest `KEPT`, a long reply cut, and
 * the oldest dropped while the storage is full. */
export let keep = (
  storage: ReplProps['storage'],
  key: string,
  calls: Call[],
): void => {
  let kept = calls.slice(0, KEPT).map((c) =>
    c.answer.text.length <= KEPT_TEXT ? c : {
      ...c,
      answer: {
        ...c.answer,
        response: undefined,
        text: c.answer.text.slice(0, KEPT_TEXT) + '…',
      },
    }
  )
  for (; kept.length; kept.pop()) {
    try {
      return storage.setItem(key, JSON.stringify(kept))
    } catch { /* Full: drop the oldest. */ }
  }
}

let held = (storage: ReplProps['storage'], key: string): Call[] => {
  try {
    return JSON.parse(storage.getItem(key) ?? '[]')
  } catch {
    return []
  }
}

let pretty = (value: unknown) => JSON.stringify(value, null, 2)

/** Typed arguments as an object, or why they are not one. */
export let argsOf = (
  text: string,
): { args: Record<string, unknown> } | { wrong: string } => {
  if (!text.trim()) return { args: {} }
  try {
    let args = JSON.parse(text)
    return args && typeof args == 'object' && !Array.isArray(args)
      ? { args }
      : { wrong: 'Arguments are a JSON object, in { } braces.' }
  } catch (error) {
    return { wrong: (error as Error).message }
  }
}

// What a place names: a tool's, a prompt's or a resource's own call.
type Item = {
  method: 'tools/call' | 'prompts/get' | 'resources/read'
  name: string
  title?: string
  description?: string
  schema?: Schema
  tool?: Listed
}

let promptSchema = (p: Prompt): Schema => ({
  type: 'object',
  properties: Object.fromEntries(
    (p.arguments ?? []).map((a) => [
      a.name,
      { type: 'string', description: a.description },
    ]),
  ),
  required: (p.arguments ?? []).filter((a) => a.required).map((a) => a.name),
})

let paramsOf = (item: Item, args: Record<string, unknown>) =>
  item.method == 'resources/read'
    ? { uri: item.name }
    : { name: item.name, arguments: args }

// The name a call's request says.
let named = (rpc: Rpc) => String(rpc.params?.name ?? rpc.params?.uri ?? '')

// JSON or words as they stand, lines kept.
let Source = ({ text }: { text: string }) =>
  h(Body, { mod: 'source' }, h(Body.Source, { mod: 'detail' }, text))

let Copied = ({ text, what }: { text: string; what: string }) =>
  h(Copy, { what, className: 'Repl_Copy' }, text)

let Part = ({ title, children }: { title: string; children?: ReactNode }) =>
  h('section', { 'aria-label': title }, h('h3', null, title), children)

type Block = {
  type?: string
  text?: string
  uri?: string
  role?: string
  content?: Block
}

// The words of a content block, a resource's content or a prompt's message;
// anything else as its JSON.
let words = (b: Block): string => {
  let inner = b.content ?? b
  return typeof inner.text == 'string' ? inner.text : pretty(inner)
}

/** What came back for a call: its text, `structuredContent` and `isError`
 * each on their own, or the refusal. */
export let Reply = (
  { answer, signIn }: { answer: Answer; signIn: string },
): ReactElement => {
  let came = outcome(answer)
  if (came.kind == 'signed-out') {
    return h(
      Notice,
      { mod: 'negative', role: 'alert' },
      'Signed out. ',
      h('a', { href: signIn }, 'Sign in again'),
      '.',
    )
  }
  if (came.kind == 'refused') {
    return h(
      'div',
      { className: 'Repl_Reply' },
      h(State, { mod: 'negative' }, `Refused (${came.code})`),
      h(Source, { text: came.message }),
    )
  }
  let { result } = came
  let blocks = (result.content ?? result.contents ?? result.messages) as
    | Block[]
    | undefined
  let structured = result.structuredContent
  return h(
    'div',
    { className: 'Repl_Reply' },
    h(
      State,
      { mod: came.kind == 'failed' ? 'negative' : 'positive' },
      came.kind == 'failed' ? 'The tool failed (isError: true)' : 'Answered',
    ),
    ...(blocks ?? []).map((b, i) =>
      h(
        Part,
        {
          key: i,
          title: b.role ?? b.uri ??
            (b.type && b.type != 'text' ? b.type : 'Text'),
        },
        h(Source, { text: words(b) }),
      )
    ),
    structured === undefined ? null : h(
      Part,
      { title: 'structuredContent' },
      h(Source, { text: pretty(structured) }),
    ),
    h(
      More,
      null,
      h(More.Summary, null, 'Whole reply'),
      h(
        More.Body,
        null,
        h(Copied, { text: pretty(answer.response), what: 'the reply' }),
      ),
    ),
  )
}

type CallerProps = {
  item: Item
  place: string
  /** what an empty place starts with: a past call's arguments */
  seed?: string
  desk: Desk
  client: RpcClient
  sending: boolean
  send: (params: Record<string, unknown>) => void
  /** what came of sending, drawn under the button */
  children?: ReactNode
}

// One thing's arguments, request and send.
let Caller = (
  { item, place, seed = '', desk, client, sending, send, children }:
    CallerProps,
) => {
  let [touched, setTouched] = useState(false)
  let [asked, setAsked] = useState('')
  // Reading the place's words here follows them: typed now, or synced in.
  let [, setTyped] = useState(0)
  useEffect(() =>
    desk.follow(() => {
      desk.text(place)
      setTyped((n) => n + 1)
    }), [desk, place])
  let text = desk.text(place) || (touched ? '' : seed)
  let type = (next: string) => {
    setTouched(true)
    desk.type(place, next)
  }
  let read = argsOf(text)
  let args = 'args' in read ? read.args : undefined
  let params = args && paramsOf(item, args)
  let rpc = params && request(client.next(), item.method, params)
  let dangerous = !!args && item.method == 'tools/call' &&
    destroys(item.tool, args)
  let now = JSON.stringify(params)
  let confirming = !!params && asked == now
  let fire = () => {
    setAsked('')
    send(params!)
  }
  let filled = item.schema &&
    Object.keys(item.schema.properties ?? {}).length > 0
  return h(
    Form,
    {
      onSubmit: (e: { preventDefault: () => void }) => e.preventDefault(),
      className: 'Repl_Form',
    },
    // The form, and beside it the wire: the JSON, the request, the send and
    // the reply, in reach however long the form is.
    h(
      'div',
      { className: 'Repl_Views' },
      item.method == 'resources/read' ? null : h(
        'div',
        { className: 'Repl_Fields' },
        !filled
          ? h(Empty, null, 'No arguments to fill in.')
          : !args
          ? h(Notice, null, 'Fix the JSON to use the form.')
          : h(SchemaFields, {
            at: `repl-${place.replace(/\W/g, '-')}`,
            schema: item.schema!,
            value: args,
            onChange: (next) =>
              type(Object.keys(next).length ? pretty(next) : ''),
          }),
      ),
      h(
        'div',
        { className: 'Repl_Wire' },
        item.method == 'resources/read' ? null : h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: 'repl-json' }, 'Arguments as JSON'),
          h(Field, {
            id: 'repl-json',
            lines: true,
            placeholder: '{}',
            className: 'Repl_Json',
            spellCheck: false,
            autoCapitalize: 'off',
            value: text,
            onInput: (
              { currentTarget }: { currentTarget: { value: string } },
            ) => type(currentTarget.value),
          }),
          'wrong' in read
            ? h(Notice, { mod: 'negative', role: 'status' }, read.wrong)
            : null,
        ),
        rpc
          ? h(
            Part,
            { title: 'Request' },
            h(Copied, { text: pretty(rpc), what: 'the request' }),
          )
          : null,
        confirming
          ? h(
            'div',
            {
              className: 'Repl_Confirm',
              role: 'alertdialog',
              'aria-label': 'Confirm the call',
            },
            h(
              Notice,
              { mod: 'negative' },
              `${item.name} can change or remove data. Send the request above?`,
            ),
            h(
              Form.Actions,
              null,
              h(
                Button,
                { type: 'button', mod: ['go', 'danger'], onClick: fire },
                'Send anyway',
              ),
              h(
                Button,
                { type: 'button', onClick: () => setAsked('') },
                'Cancel',
              ),
            ),
          )
          : h(
            Form.Actions,
            null,
            h(
              Button,
              {
                type: 'button',
                mod: 'go',
                disabled: !params || sending,
                onClick: () => dangerous ? setAsked(now) : fire(),
              },
              sending
                ? 'Sending…'
                : item.method == 'resources/read'
                ? 'Read'
                : 'Send',
            ),
          ),
        children,
      ),
    ),
  )
}

type Lists = {
  tools: Listed[]
  resources: Resource[]
  prompts: Prompt[]
}

let METHODS = {
  tools: 'tools/list',
  resources: 'resources/list',
  prompts: 'prompts/list',
} as const

let itemsOf = (lists: Partial<Lists>) => ({
  tools: (lists.tools ?? []).map((t): Item => ({
    method: 'tools/call',
    name: t.name,
    title: t.title,
    description: t.description,
    schema: t.inputSchema as Schema,
    tool: t,
  })),
  resources: (lists.resources ?? []).map((r): Item => ({
    method: 'resources/read',
    name: r.uri,
    title: r.title ?? r.name,
    description: r.description,
  })),
  prompts: (lists.prompts ?? []).map((p): Item => ({
    method: 'prompts/get',
    name: p.name,
    title: p.title,
    description: p.description,
    schema: promptSchema(p),
  })),
})

let TAB_OF = {
  'tools/call': 'tools',
  'resources/read': 'resources',
  'prompts/get': 'prompts',
} as const

let found = (item: Item, filter: string) =>
  `${item.name} ${item.title ?? ''} ${item.description ?? ''}`.toLowerCase()
    .includes(filter.trim().toLowerCase())

let SendingFailed = 'The reply did not arrive, and the call may have run. ' +
  'Check before sending again.'

/** The whole page's view. */
export let Repl = (
  {
    client,
    desk,
    storage,
    slot,
    at,
    signIn,
    leave,
    now = Date.now,
    report = (e) =>
      queueMicrotask(() => {
        throw e
      }),
  }: ReplProps,
): ReactElement => {
  let [lists, setLists] = useState<Partial<Lists>>({})
  let [wrong, setWrong] = useState<Partial<Record<Tab, string>>>({})
  let [filter, setFilter] = useState('')
  let [calls, setCalls] = useState(() => held(storage, slot))
  let log = useRef(calls)
  let [sending, setSending] = useState<Record<string, boolean>>({})
  let [failed, setFailed] = useState<Record<string, boolean>>({})
  let load = async (tab: keyof typeof METHODS) => {
    setWrong((w) => ({ ...w, [tab]: undefined }))
    try {
      let { items, answer } = await client.list(METHODS[tab], tab)
      let came = outcome(answer)
      if (came.kind == 'signed-out') return leave(signIn(at))
      if (came.kind == 'refused') {
        return setWrong((w) => ({ ...w, [tab]: came.message }))
      }
      setLists((l) => ({ ...l, [tab]: items }))
    } catch (error) {
      setWrong((w) => ({ ...w, [tab]: 'The list did not load.' }))
      report(error)
    }
  }
  useEffect(() => {
    for (let tab of Object.keys(METHODS) as (keyof typeof METHODS)[]) {
      void load(tab)
    }
  }, [client])

  let send = async (
    place: string,
    method: string,
    params: Record<string, unknown>,
  ) => {
    setSending((s) => ({ ...s, [place]: true }))
    setFailed((f) => ({ ...f, [place]: false }))
    try {
      let answer = await client.send(method, params)
      let t = now()
      log.current = [
        { id: `${t.toString(36)}-${answer.request.id}`, place, at: t, answer },
        ...log.current,
      ].slice(0, KEPT)
      keep(storage, slot, log.current)
      setCalls(log.current)
    } catch (error) {
      setFailed((f) => ({ ...f, [place]: true }))
      report(error)
    }
    setSending((s) => ({ ...s, [place]: false }))
  }

  let [head, ...rest] = at.split('/')
  let tab: Tab = TABS.includes(head as Tab) ? head as Tab : 'tools'
  let picked = rest.length ? decodeURIComponent(rest.join('/')) : ''
  let items = itemsOf(lists)

  // What the main pane calls: a listed thing, or a past call's to edit.
  let past = tab == 'history' ? calls.find((c) => c.id == picked) : undefined
  let item: Item | undefined
  let place = ''
  let seed: string | undefined
  if (past) {
    let { method, params } = past.answer.request
    let kind = TAB_OF[method as keyof typeof TAB_OF]
    let name = named(past.answer.request)
    item = items[kind].find((i) => i.name == name) ??
      { method: method as Item['method'], name }
    place = `history/${past.id}`
    seed = params?.arguments && Object.keys(params.arguments).length
      ? pretty(params.arguments)
      : ''
  } else if (tab != 'history' && picked) {
    item = items[tab].find((i) => i.name == picked)
    place = `${tab}/${picked}`
  }
  let last = calls.find((c) => c.place == place) ?? past

  let href = (t: Tab, name?: string) =>
    `#${t}${name == null ? '' : '/' + encodeURIComponent(name)}`

  let row = (
    id: string,
    to: string,
    name: string,
    meta: ReactNode,
    on: boolean,
  ) =>
    h(
      Rows.Item,
      { key: id },
      h(
        Rows.Main,
        null,
        h(
          Rows.Name,
          null,
          h(
            Rows.Open,
            { href: to, 'aria-current': on ? 'true' : undefined },
            name,
          ),
        ),
        meta ? h(Rows.Meta, null, meta) : null,
      ),
    )

  let list = () => {
    if (tab == 'history') {
      return h(
        Rows,
        {
          empty: h(Empty, null, 'No calls yet. Sent calls are listed here.'),
        },
        calls.map((c) =>
          row(
            c.id,
            href('history', c.id),
            named(c.answer.request),
            [
              new Date(c.at).toLocaleTimeString(),
              c.answer.request.method,
              outcome(c.answer).kind == 'ok' ? null : 'failed',
              c.answer.request.params?.arguments
                ? JSON.stringify(c.answer.request.params.arguments)
                : null,
            ].filter(Boolean).join(' · '),
            c.id == picked,
          )
        ),
      )
    }
    if (wrong[tab]) {
      return h(
        'div',
        null,
        h(Notice, { mod: 'negative', role: 'alert' }, wrong[tab]),
        h(
          Button,
          { type: 'button', onClick: () => void load(tab) },
          'Try again',
        ),
      )
    }
    if (!lists[tab]) return h(Loading, null)
    let shown = items[tab].filter((i) => found(i, filter))
    return h(
      Rows,
      {
        empty: h(
          Empty,
          null,
          filter ? `No ${tab} match the filter.` : `The server has no ${tab}.`,
        ),
      },
      shown.map((i) =>
        row(
          i.name,
          href(tab, i.name),
          i.name,
          i.tool?.annotations?.readOnlyHint ? 'Read only' : i.title,
          i.name == picked,
        )
      ),
    )
  }

  let detail = () => {
    if (!item) {
      return h(
        Empty,
        null,
        picked && (tab == 'history' || lists[tab])
          ? `Nothing here is named ${picked}.`
          : picked
          ? h(Loading, null)
          : tab == 'history'
          ? 'Pick a past call to run again or edit.'
          : `Pick from the ${tab} to call.`,
      )
    }
    return h(
      Card,
      { key: place, title: item.name, subtitle: item.title },
      item.description
        ? h(
          More,
          { open: item.description.length < 300 },
          h(More.Summary, null, 'Description'),
          h(More.Body, null, h(Source, { text: item.description })),
        )
        : null,
      h(
        Caller,
        {
          // Each place keeps its own confirm and its own words.
          key: place,
          item,
          place,
          seed,
          desk,
          client,
          sending: !!sending[place],
          send: (params) => void send(place, item.method, params),
        },
        failed[place]
          ? h(Notice, { mod: 'negative', role: 'alert' }, SendingFailed)
          : null,
        last && !sending[place]
          ? h(
            Part,
            { title: `Reply at ${new Date(last.at).toLocaleTimeString()}` },
            h(Reply, { answer: last.answer, signIn: signIn(at) }),
          )
          : null,
      ),
    )
  }

  return h(
    'div',
    { className: picked ? 'Repl Repl-picked' : 'Repl' },
    h(
      'nav',
      { className: 'Repl_Side', 'aria-label': 'What the server offers' },
      h(
        Tabs,
        { mod: ['page', 'row'] },
        TABS.map((t) =>
          h(
            Tabs.Tab,
            {
              key: t,
              as: 'a',
              href: href(t),
              mod: t == tab && 'on',
              'aria-current': t == tab ? 'page' : undefined,
            },
            t[0].toUpperCase() + t.slice(1),
            t != 'history' && lists[t] ? ` ${lists[t].length}` : '',
          )
        ),
      ),
      tab == 'history' ? null : h(Field, {
        type: 'search',
        placeholder: `Filter ${tab}`,
        'aria-label': `Filter ${tab}`,
        value: filter,
        onInput: (
          { currentTarget }: { currentTarget: { value: string } },
        ) => setFilter(currentTarget.value),
      }),
      h('div', { className: 'Repl_List' }, list()),
    ),
    h(
      'div',
      { className: 'Repl_Detail' },
      picked
        ? h('a', { className: 'Repl_Back', href: href(tab) }, `← All ${tab}`)
        : null,
      detail(),
    ),
  )
}
