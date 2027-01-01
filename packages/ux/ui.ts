/** The base UX kit, also the browser-safe ./ui plugin facet. Specimens own
 * a page graph; their values are examples, never a person's stored data.
 * @module
 */

import {
  createElement as h,
  type JSX,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { client } from '@yaks/client'
import type { Part as Spec } from '@yaks/markdown'
import { parse } from '@yaks/query/core'
import { type HostRegistry, Registry } from '@yaks/react'
import { views } from '@yaks/render/views'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { Conversation, conversationAt } from './Conversation.ts'
import { Disclosure, disclosureAt } from './Disclosure.ts'
import { DropField } from './DropField.ts'
import { Edit } from './Edit.ts'
import { Order, orderAt } from './Order.ts'
import { Submit, submitAt, type SubmitProps } from './Submit.ts'
import { Fields, type FieldSpec } from './Fields.ts'
import { put } from './field-values.ts'
import { Text } from './Text.ts'
import { Part } from './Part.ts'
import { Refine, refineAt, type Refined } from './Refine.ts'
import { meeting } from './refine-rows.ts'
import { Save } from './Save.ts'
import { SignIn, signInAt, type SignInState } from './SignIn.ts'
import { Sort, sortAt } from './Sort.ts'
import { Button, Field, Form, Notice, Table, Transcript } from '@yaks/ui/parts'
import { heldDrafts, type Host, Ux } from './host.ts'
import { defineKit, type Kit } from './kit.ts'
import { uxDoc } from './vocab.ts'

let value = { entity: { eid: 'sample' }, Sample: { title: 'Draw the map' } }
let domain = {
  $defs: {
    Sample: { component: true, properties: { title: { type: 'string' } } },
  },
}

let DisclosureSample = ({ open }: { open: boolean }): JSX.Element => {
  let front = useMemo(
    () => client(loadVocab([uxDoc]), [], { vault: false, wireVault: false }),
    [],
  )
  let [row, setRow] = useState<Bundle>({
    entity: { eid: disclosureAt(`guide/${open}`) },
    Disclosure: { open },
  })
  useEffect(() => {
    front.mutate([row])
    let watch = front.watch('.Disclosure', { remote: false })
    let off = watch.subscribe((rows) => {
      if (rows[0]) setRow(rows[0])
    })
    return () => {
      off()
      watch.close()
      front.close()
    }
  }, [])
  return h(Disclosure, {
    e: row,
    onChange: (b) => void front.mutate([b]),
    summary: 'Completed',
  }, h('p', {}, 'The village is safe.'))
}

// A conversation in the specimen's own page graph.
let ConversationSample = (
  { count, compact, flow }: {
    count: number
    compact?: boolean
    flow?: boolean
  },
): JSX.Element => {
  let front = useMemo(
    () => client(loadVocab([uxDoc]), [], { vault: false, wireVault: false }),
    [],
  )
  let [row, setRow] = useState<Bundle>({
    entity: {
      eid: conversationAt('guide', `sample-${count}${flow ? '-flow' : ''}`),
    },
  })
  useEffect(() => {
    front.mutate([row])
    let watch = front.watch('.Conversation', { remote: false })
    let off = watch.subscribe((rows) => {
      if (rows[0]) setRow(rows[0])
    })
    return () => {
      off()
      watch.close()
      front.close()
    }
  }, [])
  // What is sent from its box joins it, and Stop ends what it is doing.
  let [said, setSaid] = useState(() =>
    Array.from(
      { length: count },
      (_, i) =>
        i % 2 == 0
          ? h(Transcript.Bubble, {}, 'Can you find the recipe from last week?')
          : h(Transcript.Reply, {}, 'It is the lentil soup, saved on Tuesday.'),
    )
  )
  let [now, setNow] = useState(count == 2 ? 'Writing…' : '')
  let drafts = useMemo(heldDrafts, [])
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '16rem' } },
    h(
      Transcript.History,
      {},
      h(Conversation, {
        e: row,
        onChange: (b) => void front.mutate([b]),
        lines: said.map((node, i) => ({ id: `sample-${count}-${i}`, node })),
        now: now || undefined,
        reserveActivity: !compact,
        flow,
      }),
    ),
    h(Conversation.Box, {
      mod: 'inline',
      place: 'guide',
      drafts,
      session: 'sample',
      busy: !!now,
      placeholder: 'Write a message',
      words: (body) => ({ entity: { eid: 'sample' }, content: { body } }),
      onSend: (b) => {
        let body = String((b.content as { body: string }).body)
        setSaid((was) => [...was, h(Transcript.Bubble, {}, body)])
        drafts.spend('guide')
      },
      onStop: () => setNow(''),
    }),
  )
}

// Rows put in order by dragging, in the specimen's own page graph.
let OrderSample = (): JSX.Element => {
  let front = useMemo(
    () => client(loadVocab([uxDoc]), [], { vault: false, wireVault: false }),
    [],
  )
  let entity = { eid: orderAt('guide/order') }
  let [state, setState] = useState<Bundle>({ entity })
  let [ids, setIds] = useState(['signal over noise', 'the map', 'the one idea'])
  useEffect(() => {
    let watch = front.watch('.Order', { remote: false })
    let off = watch.subscribe((rows) => setState(rows[0] ?? { entity }))
    return () => {
      off()
      watch.close()
      front.close()
    }
  }, [])
  return h(Order, {
    e: state,
    onChange: (b) => void front.mutate([b]),
    ids,
    row: (id) => h('p', {}, id),
    onPlace: (id, at) =>
      setIds((was) => {
        let rest = was.filter((x) => x != id)
        return [...rest.slice(0, at), id, ...rest.slice(at)]
      }),
  })
}

let SortSample = (): JSX.Element => {
  let [state, setState] = useState<Bundle>({
    entity: { eid: sortAt('guide/sort') },
  })
  let rows = [['Apple', 12], ['Pear', 3], ['Orange', 90]] as [string, number][]
  return h(Sort, {
    e: state,
    onChange: setState,
    cols: [null, 'num'],
    heads: ['Name', 'Count'],
    rows: rows.map(([name, n]) => ({
      values: [name, n],
      content: h(
        Table.Row,
        null,
        h(Table.Cell, null, name),
        h(Table.Cell, { mod: 'num' }, n),
      ),
    })),
  })
}

// Apps as a list's rows carry them, for the Refine specimens.
let APPS: Bundle[] = ([
  ['Recipe box', 'public', true],
  ['Trip planner', 'private', false],
  ['Chore chart', 'private', false],
  ['Field notes', 'public', true],
  ['Reading log', 'public', false],
] as const).map(([title, access, published], i) => ({
  entity: { eid: `app-${i}` },
  doc: { title },
  app: { access },
  created: { at: `2026-12-${20 - i}T12:00:00Z` },
  ...published ? { published: { at: '2026-12-21T12:00:00Z' } } : {},
}))

let RefineSample = (
  { name, start, status }: { name: string; start: Refined; status?: string },
): JSX.Element => {
  let [state, setState] = useState<Bundle>({
    entity: { eid: refineAt(`guide/${name}`) },
    Refine: start,
  })
  let { q = '' } = state.Refine as Refined
  return h(Refine, {
    e: state,
    onChange: setState,
    id: `guide-refine-${name}`,
    label: 'Filter apps',
    orders: [
      { key: 'newest', label: 'Newest', by: '-created.at' },
      { key: 'name', label: 'Name', by: 'doc.title' },
    ],
    rows: meeting(q, APPS),
    status,
  })
}

let controls: FieldSpec[] = [
  { path: ['first'], label: 'First name', kind: 'text', required: true },
  { path: ['last'], label: 'Last name', kind: 'text', beside: true },
  {
    path: ['layout'],
    label: 'Layout',
    kind: 'choice',
    options: ['Compact', 'Comfortable'],
  },
  { path: ['notes'], label: 'Notes', kind: 'lines' },
]

let SubmitSample = (): JSX.Element => {
  let at = 'guide/submit'
  let [row, setRow] = useState<Bundle>({ entity: { eid: submitAt(at) } })
  let props: SubmitProps<object> = {
    at,
    place: at,
    e: row,
    onChange: setRow,
    send: () => Promise.resolve(undefined),
    render: ({ state, change, send }) =>
      state.sent ? h(Notice, { role: 'status' }, 'Saved.') : h(
        Form,
        {
          onSubmit: async (e: Event) => {
            e.preventDefault()
            change({ sending: true })
            let said = await send(at, state.values ?? {})
            change({ sending: false, sent: !said, said })
          },
        },
        h(Fields, {
          at,
          fields: controls,
          values: state.values ?? {},
          disabled: state.sending,
          onChange: (path, value) =>
            change({ values: put(state.values ?? {}, path, value) }),
        }),
        h(
          Form.Actions,
          {},
          h(Button, { type: 'submit', disabled: state.sending }, 'Save'),
        ),
      ),
  }
  return h(Submit<object>, props)
}

// Parts drawn from a page graph of its own: a stored `Note`, and a `Sample`
// that is not stored, whose renderer edits it in place.
let partDomain = {
  $defs: {
    entity: { component: true, type: 'object', wire: false },
    Note: { component: true, properties: { title: { type: 'string' } } },
    Sample: {
      component: true,
      sync: 'none',
      properties: { title: { type: 'string' } },
    },
  },
}

let partRegistry: HostRegistry = {
  renderers: [{
    view: 'Part',
    match: parse('.Sample'),
    description: 'A title to change in place.',
    schema: partDomain.$defs.Sample,
    Render: ({ e }: { e: Bundle }) =>
      h(Edit, { e, comp: 'Sample', prop: 'title' }),
  }, {
    view: 'Title',
    match: parse('.Note'),
    render: (b, el) => el('span', null, (b.Note as { title: string }).title),
  }, ...views.renderers],
}

let NOTE = '5f0c2b1a-7d3e-4c9a-8b21-6e4d9a1f3c70'

let PartSample = ({ part }: { part: Spec }): JSX.Element => {
  let vocab = useMemo(() => loadVocab([uxDoc, partDomain]), [])
  // held before the first draw, so a page drawn on the server shows it
  let front = useMemo(() => {
    let front = client(vocab, [], { vault: false, wireVault: false })
    front.mutate([{ entity: { eid: NOTE }, Note: { title: 'Draw the map' } }])
    return front
  }, [])
  useEffect(() => () => front.close(), [])
  let host = useMemo((): Host => ({
    vocab,
    front,
    drafts: heldDrafts(),
    write: () => {},
    name: (eid) => eid,
    id: () => 'N-1',
    kind: () => 'note',
    link: () => '#Part',
    when: (at) => at,
    find: () => Promise.resolve([]),
  }), [])
  return h(
    Registry.Provider,
    { value: partRegistry },
    h(Ux, { host, at: 'guide/Part' }, h(Part, { part, entry: 'guide' })),
  )
}

let PARTS: [string, Spec][] = [
  ['An entity, by its id', { id: NOTE }],
  ['The rows of a query', { query: '.Note' }],
  ['A query that answers nothing', { query: '.Note .Note.title=none' }],
  ['A bundle not yet stored, changed on the page', {
    bundle: { Sample: { title: 'Name the village' } },
    name: 'village',
  }],
  ['A part the page cannot read, as its words', { app: 'garden', query: '.x' }],
]

// Specimen drafts belong to the guide; an app supplies its persistent desk.
let Sample = (
  { part }: { part: 'Edit' | 'Text' | 'Submit' },
): JSX.Element => {
  let front = useMemo(
    () => client(loadVocab([uxDoc]), [], { vault: false, wireVault: false }),
    [],
  )
  let host = useMemo((): Host => {
    return {
      vocab: loadVocab([domain]),
      front,
      drafts: heldDrafts(),
      write: () => {},
      name: (eid) => eid,
      id: (e) => e.entity.eid,
      kind: () => 'sample',
      when: (at) => at,
      find: () => Promise.resolve([]),
    }
  }, [])
  useEffect(() => () => front.close(), [])
  let node = part == 'Submit'
    ? h(SubmitSample, {})
    : part == 'Edit'
    ? h(Edit, { e: value, comp: 'Sample', prop: 'title' })
    : h(Text, { e: value, comp: 'Sample', prop: 'title', readOnly: true })
  return h(Ux, { host, at: `guide/${part}` }, node)
}

// A sign-in whose door answers at once: the guide sends no code.
let SignInSample = ({ start }: { start: SignInState }): JSX.Element => {
  let [row, setRow] = useState<Bundle>({
    entity: { eid: signInAt('guide/' + JSON.stringify(start)) },
    SignIn: start,
  })
  return h(SignIn, {
    e: row,
    onChange: setRow,
    texts: true,
    door: {
      ask: () => Promise.resolve(undefined),
      spend: () => Promise.resolve(undefined),
    },
  })
}

let SIGN_INS: [string, SignInState][] = [
  ['An address to send a code to', {}],
  ['The code, once sent', {
    address: 'a.very.long.name.of.somebody@a-long-domain.example.com',
    asked: true,
  }],
  ['A code refused', {
    address: 'ada@example.com',
    asked: true,
    code: '000000',
    said:
      'The sign-in code expired or was mistyped. Re-enter the code or request a new one.',
  }],
  ['Signed in', { address: 'ada@example.com', asked: true, done: true }],
]

/** Edit and Text share Edit state; Refused is an event, never stored. */
export let kit: Kit = defineKit({
  description: 'Controlled editing and navigation in the page graph',
  vocab: uxDoc,
  components: {
    Sort: {
      Component: Sort,
      description:
        'A table sorted by raw column values, with accessible header buttons',
      state: ['Sort'],
      specimens: () => [[
        'Press a column to sort; press again to reverse',
        h(SortSample, {}),
      ]],
    },
    Refine: {
      Component: Refine,
      description:
        'What narrows and orders a list: suggested conditions as pills, words to search for, and named orders',
      state: ['Refine'],
      specimens: () =>
        ([
          ['Empty; its conditions are offered on focus', 'empty', {}],
          ['Two conditions and a word', 'chosen', {
            q: '.app.access=public .published recipe',
            sort: 'name',
          }],
          ['A condition that wraps', 'long', {
            q: '.doc.title~="a very long title somebody gave an app about everything in the garden" .app.access=private !published',
          }],
          ['Nothing matches', 'none', { q: 'zebra' }, 'No matches.'],
        ] as [string, string, Refined, string?][]).map((
          [said, name, start, status],
        ) => [said, h('div', {}, h(RefineSample, { name, start, status }))]),
    },
    Save: {
      Component: Save,
      description:
        'Changed fields and one viewport bar to save or discard them together',
      state: [],
      specimens: () => [[
        'Two pending changes',
        h(
          'div',
          {},
          h(Save, {
            count: 2,
            mod: 'sample',
            onSave: () => {},
            onDiscard: () => {},
          }),
        ),
      ]],
    },
    Part: {
      Component: Part,
      description:
        'A part of a reply, drawn in place: an entity, a query’s rows, or a bundle not yet stored.',
      specimens: () =>
        PARTS.map(([said, part]) => [
          said,
          h('div', {}, h(PartSample, { part })),
        ]),
      state: [],
    },
    SignIn: {
      Component: SignIn,
      description:
        'Signing in where the person is: an address, then the code sent to it, calling a supplied door',
      state: ['SignIn', 'SignedIn'],
      specimens: () =>
        SIGN_INS.map(([said, start]) => [
          said,
          h('div', {}, h(SignInSample, { start })),
        ]),
    },
    Disclosure: {
      Component: Disclosure,
      description:
        'The kit’s fold, its summary opening consumer-supplied content, emitting a page bundle',
      state: ['Disclosure'],
      specimens: () => [
        [
          'Closed; press the summary to show content',
          h('div', {}, h(DisclosureSample, { open: false })),
        ],
        [
          'Open; press the summary to hide content',
          h('div', {}, h(DisclosureSample, { open: true })),
        ],
      ],
    },
    Conversation: {
      Component: Conversation,
      description:
        'The lines of a conversation, followed at the newest until the reader scrolls up, and its box to write in',
      state: ['Conversation'],
      specimens: () => [
        [
          'Empty conversation',
          h('div', {}, h(ConversationSample, { count: 0 })),
        ],
        [
          'Short conversation',
          h('div', {}, h(ConversationSample, { count: 2 })),
        ],
        [
          'Compact conversation',
          h('div', {}, h(ConversationSample, { count: 4, compact: true })),
        ],
        [
          'Scrollable conversation',
          h('div', {}, h(ConversationSample, { count: 12 })),
        ],
        [
          'Conversation among a page’s parts, earlier messages on a press',
          h('div', {}, h(ConversationSample, { count: 44, flow: true })),
        ],
      ],
    },
    Order: {
      Component: Order,
      description:
        'Rows put in order by dragging, taking an entity dragged from elsewhere',
      state: ['Order'],
      specimens: () => [[
        'Drag a row between two others',
        h('div', {}, h(OrderSample, {})),
      ]],
    },
    DropField: {
      Component: DropField,
      description:
        'A value pasted, chosen as a file or dropped, given to the form as text or as the file',
      state: [],
      specimens: () => [
        [
          'A key, its file’s name filling the Key ID',
          h(
            Form,
            {},
            h(
              Form.Field,
              {},
              h(Form.Label, { htmlFor: 'drop-key-id' }, 'Key ID'),
              h(Field, {
                id: 'drop-key-id',
                name: 'key_id',
                placeholder: '2X9R4HXF34',
              }),
            ),
            h(
              Form.Field,
              {},
              h(Form.Label, { htmlFor: 'drop-key' }, 'Private key'),
              h(DropField, {
                id: 'drop-key',
                secret: true,
                fills: 'AuthKey_{key_id}.p8',
              }),
            ),
          ),
        ],
        [
          'Text in the open',
          h(
            'div',
            {},
            h(DropField, {
              placeholder: 'Paste rows from a spreadsheet',
              'aria-label': 'Guests',
            }),
          ),
        ],
        [
          'The file itself',
          h('div', {}, h(DropField, { wants: 'file', 'aria-label': 'Photo' })),
        ],
      ],
    },
    Fields: {
      Component: Fields,
      description: 'Controlled typed inputs, choices and repeat groups',
      state: [],
      specimens: () => [[
        'Typed inputs and choices',
        h(
          Form,
          {},
          h(Fields, {
            at: 'guide/fields',
            fields: controls,
            values: {},
            onChange: () => {},
          }),
        ),
      ]],
    },
    Submit: {
      Component: Submit,
      description: 'Loading, durable drafts and submission feedback',
      state: ['Submit'],
      specimens: () => [[
        'Fill and submit',
        h('div', {}, h(Sample, { part: 'Submit' })),
      ]],
    },
    Edit: {
      Component: Edit,
      description:
        'A property changed where it stands, with its control chosen by the vocabulary',
      state: ['Edit', 'Refused'],
      specimens: () => [[
        'A property at rest (read-only)',
        h('div', {}, h(Sample, { part: 'Edit' })),
      ]],
    },
    Text: {
      Component: Text,
      description:
        'Text edited in place, with persistent drafts kept by the host',
      state: ['Edit', 'Refused'],
      specimens: () => [[
        'Text at rest (read-only)',
        h('div', {}, h(Sample, { part: 'Text' })),
      ]],
    },
  },
})

/** Installed plugins contribute named kits; a page chooses its composition. */
export let ux: { base: Kit } = { base: kit }
