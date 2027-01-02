import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { createElement as h, type ReactNode as ComponentChild } from 'react'
import { useState } from 'react'
import {
  Button,
  Card,
  Check,
  Composer,
  discord,
  Field,
  Icon,
  Menu,
  Rows,
  Select,
  Stack,
  Tabs,
} from '@yaks/ui/parts'
import { kit } from '@yaks/ui'
import {
  type Box,
  type Look,
  mount,
  type Node,
  partIn,
  type Run,
  type Sheet,
  type Text,
} from './mod.ts'

let settle = () => new Promise((r) => setTimeout(r))

let look: Look = {
  tags: { h2: { fontSize: 20 }, p: { color: 'grey' } },
  classes: {
    Card: { padding: 16, color: 'ink' },
    'Button-go': { color: 'bg' },
  },
}

// Mount a tree and read its latest paint: the root's one child.
let painted = async (node: ComponentChild) => {
  let last: Node | null = null
  let free = mount(node, look, (n) => last = n)
  await settle()
  return { free, now: () => (last as unknown as Box).children[0] }
}

let said = (runs: Run[]) =>
  runs.map((r) => typeof r == 'string' ? r : words(r)).join('')

let words = (n: Node): string =>
  n.kind == 'text'
    ? said(n.runs)
    : n.kind == 'box'
    ? n.children.map(words).join('|')
    : n.kind == 'toggle'
    ? `[${n.on ? 'x' : ' '}]` + said(n.label)
    : n.kind == 'field' || n.kind == 'pick'
    ? `<${n.value}>`
    : `{${n.kind}}`

test('a part paints as a box of words, its look from its tag and classes', async () => {
  let { now, free } = await painted(
    h(Card, {}, h('h2', {}, 'Trip'), h('p', {}, 'Two ', h('b', {}, 'days'))),
  )
  let card = now() as Box
  assertEquals(card.style, { padding: 16, color: 'ink' })
  assertEquals(words(card), 'Trip|Two days')
  // Words take the ink of the box around them; their own tag's look wins.
  assertEquals((card.children[0] as Text).style, {
    color: 'ink',
    fontSize: 20,
  })
  assertEquals((card.children[1] as Text).style, { color: 'grey' })
  free()
})

test('a span its look sets apart paints on its own line, and none is hidden', async () => {
  let last: Node | null = null
  let free = mount(
    h(
      'a',
      { href: '/trip' },
      h('strong', { className: 'Name' }, 'Trip'),
      h('span', { className: 'Meta' }, 'Two ', h('b', {}, 'days')),
      h('span', { className: 'Gone' }, 'Menu'),
    ),
    {
      tags: {},
      classes: {
        Name: { display: 'flex' },
        Meta: { display: 'flex' },
        Gone: { display: 'none' },
      },
    },
    (n) => last = n,
  )
  await settle()
  assertEquals(words((last as unknown as Box).children[0]), 'Trip|Two days')
  free()
})

test('empty containers disappear through the stack and native paints the applicable fallback', async () => {
  let section = (title: string) =>
    h(Card.Head, null, h(Card.Title, null, title))
  let fallback = h('p', null, 'No tasks')
  let { now, free } = await painted(h(
    'main',
    null,
    h(Stack, null, h(Card, null, section('Helpers'), h(Rows, null))),
    h(Card, { empty: fallback }, section('Tasks')),
    h(Card, { empty: fallback }, section('Saved'), h('p', null, 'First task')),
  ))
  try {
    assertEquals(words(now()), 'Tasks|No tasks|Saved|First task')
  } finally {
    free()
  }
})

test('a new look repaints a draft in place and stays on its next edit', async () => {
  let Draft = () => {
    let [value, change] = useState('')
    return h(Field, {
      value,
      placeholder: 'Draft…',
      onInput: (e: Event) => change((e.target as HTMLInputElement).value),
    })
  }
  let { now, free } = await painted(h(Draft, {}))
  let field = now()
  if (field.kind != 'field') throw new Error('no draft')
  field.type('Keep')
  await settle()
  free.wear({ tags: {}, classes: { Field: { color: 'clay' } } })
  assertEquals(words(now()), '<Keep>')
  assertEquals(now().style.color, 'clay')
  field.type('Keep typing')
  await settle()
  assertEquals(words(now()), '<Keep typing>')
  assertEquals(now().style.color, 'clay')
  free()
})

test('a press, a field and a toggle deliver what the person did to the app', async () => {
  let App = () => {
    let [typed, setTyped] = useState('')
    let [items, setItems] = useState<{ t: string; on: boolean }[]>([])
    return h(
      'div',
      {},
      h(
        'form',
        {
          onSubmit: (e: Event) => {
            e.preventDefault()
            setItems([...items, { t: typed, on: false }])
            setTyped('')
          },
        },
        h(Field, {
          placeholder: 'Write a note…',
          value: typed,
          onInput: (e: Event) => setTyped((e.target as HTMLInputElement).value),
        }),
        h(Button, { type: 'submit', mod: 'go' }, 'Add'),
      ),
      items.map((item, i) =>
        h(
          Check,
          { key: i },
          h(Check.Input, {
            type: 'checkbox',
            checked: item.on,
            onChange: () =>
              setItems(items.map((x) => x == item ? { ...x, on: !x.on } : x)),
          }),
          item.t,
        )
      ),
    )
  }
  let { now, free } = await painted(h(App, {}))
  let [form] = (now() as Box).children as Box[]
  let [field, add] = form.children
  if (field.kind != 'field' || add.kind != 'text') throw new Error('unpainted')
  assertEquals(add.style, { color: 'bg' })
  field.type('Socks')
  await settle()
  add.press!()
  await settle()
  assertEquals(words(now()), '<>|Add|[ ]Socks')
  let check = (now() as Box).children[1]
  if (check.kind != 'toggle') throw new Error('no toggle')
  check.flip()
  await settle()
  assertEquals(words(now()), '<>|Add|[x]Socks')
  free()
})

test('a details shows its summary until pressed, then what it holds, and closes again', async () => {
  let { now, free } = await painted(
    h('details', {}, h('summary', {}, 'Read notes'), h('p', {}, 'It asked')),
  )
  let shown = () => words(now())
  assertEquals(shown(), 'Read notes')
  let press = () => ((now() as Box).children[0] as Text).press!()
  press()
  await settle()
  assertEquals(shown(), 'Read notes|It asked')
  press()
  await settle()
  assertEquals(shown(), 'Read notes')
  free()
})

test('a field brings up the keyboard its entry takes', async () => {
  let traitsOf = async (node: ComponentChild) => {
    let { now, free } = await painted(node)
    let n = now()
    free()
    let field = n.kind == 'box' ? n.children[0] : n
    if (field.kind != 'field') throw new Error('no field')
    return field.traits
  }
  assertEquals(
    await traitsOf(h(Field, { type: 'email', placeholder: 'you@example.com' })),
    {
      keyboardType: 'email-address',
      returnKeyType: 'done',
      autoCapitalize: 'none',
      autoCorrect: false,
      submitBehavior: 'blurAndSubmit',
    },
  )
  assertEquals(
    await traitsOf(
      h(Field, { type: 'password', placeholder: 'Enter your password' }),
    ),
    {
      secureTextEntry: true,
      returnKeyType: 'done',
      autoCapitalize: 'none',
      autoCorrect: false,
      submitBehavior: 'blurAndSubmit',
    },
  )
  // A form's "add" keeps the keyboard up, so one entry follows another.
  assertEquals(
    await traitsOf(
      h(
        'form',
        {},
        h(Field, { placeholder: 'Enter a name' }),
        h(Button, {}, 'Add'),
      ),
    ),
    { returnKeyType: 'done', submitBehavior: 'submit' },
  )
  assertEquals(
    await traitsOf(
      h(Field, { lines: true, autofocus: true, placeholder: 'Write a note…' }),
    ),
    {
      returnKeyType: 'done',
      autoFocus: true,
      submitBehavior: 'newline',
    },
  )
})

test('a select is a pick of its options, and choosing tells the app', async () => {
  let App = () => {
    let [v, setV] = useState('done')
    return h(
      Field,
      {
        choose: true,
        value: v,
        onChange: (e: Event) => setV((e.target as HTMLSelectElement).value),
      },
      h('option', { value: 'open' }, 'Open'),
      h('option', { value: 'done' }, 'Done'),
    )
  }
  let { now, free } = await painted(h(App, {}))
  // the Select's box holds the pick and its caret
  let picked = () => (now() as Box).children[0]
  let pick = picked()
  if (pick.kind != 'pick') throw new Error('no pick')
  assertEquals([pick.value, pick.options], ['done', [
    { value: 'open', label: 'Open' },
    { value: 'done', label: 'Done' },
  ]])
  pick.choose('open')
  await settle()
  assertEquals((picked() as typeof pick).value, 'open')
  free()
})

test('an icon is a drawing of its shapes, in the colour of its words', async () => {
  let { now, free } = await painted(
    h(Card, {}, h('svg', { viewBox: '0 0 24 24' }, h('path', { d: 'M1 1' }))),
  )
  assertEquals((now() as Box).children[0], {
    kind: 'drawing',
    key: (now() as Box).children[0].key,
    style: { color: 'ink' },
    attrs: { viewbox: '0 0 24 24' },
    shapes: [{ tag: 'path', attrs: { d: 'M1 1' }, style: {}, shapes: [] }],
  })
  free()
})

test('what only a browser draws, and a view that throws, paint as a notice', async () => {
  let shown = async (node: ComponentChild) => {
    let last: Node | null = null
    let free = mount(node, look, (n) => last = n, { fell: () => {} })
    await settle()
    free()
    let n = last as Node | null
    return n?.kind == 'box' ? n.children[0] : n
  }
  for (
    let [node, label] of [
      [h('canvas', { 'aria-label': 'A map' }), 'A map'],
      [h('iframe', { title: 'Page preview' }), 'Page preview'],
    ] as const
  ) {
    let web = await shown(node)
    assertEquals([web?.kind, (web as { words: string }).words], ['web', label])
  }
  let Throws = () => {
    throw new Error('no store')
  }
  let fell = await shown(h(Throws, {}))
  assertEquals([fell?.kind, (fell as { words: string }).words], [
    'web',
    'no store',
  ])
})

test('a pressed link is followed', async () => {
  let followed: string[] = []
  let last: Node | null = null
  let free = mount(
    h('p', {}, 'See ', h('a', { href: '/trips' }, 'trips')),
    look,
    (n) => last = n,
    { follow: (href) => followed.push(href) },
  )
  await settle()
  let p = (last as unknown as Box).children[0] as Text
  ;(p.runs[1] as Text).press!()
  free()
  assertEquals(followed, ['/trips'])
})

test('a line break runs inside the words', async () => {
  let { now, free } = await painted(h('p', {}, 'one', h('br', {}), 'two'))
  assertEquals((now() as Text).runs, ['one', '\n', 'two'])
  free()
})

test('every part of the kit paints without a render fault', async () => {
  let unpainted: string[] = []
  for (let [name, piece] of Object.entries(kit)) {
    for (let [label, node] of piece.specimens()) {
      let last: Node | null = null
      let fault: unknown
      let free = mount(node, look, (n) => last = n, {
        fell: (e) => fault = e,
      })
      await settle()
      free()
      if (fault || !last) {
        unpainted.push(`${name}: ${label}`)
      }
    }
  }
  assertEquals(unpainted, [])
})

test('two trees stand at once, each painted and followed on its own', async () => {
  let seen = { page: 0, side: 0 }
  let went: string[] = []
  let held: Record<string, Node | null> = {}
  let up = (name: 'page' | 'side') =>
    mount(
      h(() => {
        let [n, set] = useState(0)
        return h(
          'main',
          {},
          h('button', { type: 'button', onClick: () => set(n + 1) }, `${n}`),
          h('a', { href: `/${name}` }, name),
        )
      }),
      look,
      (node) => {
        held[name] = node
        seen[name]++
      },
      { follow: (href) => went.push(`${name} ${href}`) },
    )
  let kids = (name: string) =>
    ((held[name] as Box).children[0] as Box).children as Text[]
  let page = up('page'), side = up('side')
  await settle()
  let was = { ...seen }
  kids('side')[0].press!()
  await settle()
  assertEquals(seen.page, was.page)
  assertEquals([words(kids('page')[0]), words(kids('side')[0])], ['0', '1'])
  kids('page')[1].press!()
  // The first down leaves the other standing.
  page()
  kids('side')[1].press!()
  kids('side')[0].press!()
  await settle()
  assertEquals(words(kids('side')[0]), '2')
  assertEquals(went, ['page /page', 'side /side'])
  side()
})

test('a fold opens its floating list as a sheet, and a pick closes it', async () => {
  let went: string[] = []
  let last: Node | null = null
  let free = mount(
    h(
      Menu.Fold,
      {},
      h(Select.Button, {}, 'Ada'),
      h(
        Select.List,
        { 'aria-label': 'Which space?' },
        h(Menu.Ask, {}, 'Which space?'),
        h(Select.Option, { href: '/ada', 'aria-selected': 'true' }, 'Ada'),
        h(Select.Option, { href: '/club', 'aria-selected': 'false' }, 'Club'),
      ),
    ),
    look,
    (n) => last = n,
    { follow: (href) => went.push(href) },
  )
  await settle()
  let fold = () => ((last as unknown as Box).children[0] as Box).children
  let sheet = () => fold().find((n) => n.kind == 'sheet') as Sheet
  assertEquals([sheet().open, sheet().choices], [false, []])
  ;(fold()[0] as Box).press!()
  await settle()
  assertEquals(sheet().label, 'Which space?')
  assertEquals(
    sheet().choices.map((c) => [c.words, c.chosen]),
    [['Ada', true], ['Club', false]],
  )
  ;(sheet().choices[1].node as Box).press!()
  await settle()
  assertEquals([sheet().open, went], [false, ['/club']])
  free()
})

test('a part the host claims says so on its node, found wherever it is painted', async () => {
  let last: Node | null = null
  let free = mount(
    h(Card, {}, h(Button, { type: 'button', mod: 'go' }, 'Send')),
    { ...look, claims: ['Button', 'Rows'] },
    (n) => last = n,
  )
  await settle()
  let send = partIn(last, 'Button-go')
  assertEquals(send?.kind == 'text' && send.runs, ['Send'])
  assertEquals(partIn(last, 'Rows'), undefined)
  assertEquals(((last as unknown as Box).children[0] as Node).parts, undefined)
  free()
})

test('a claimed part names its elements, and its entry may keep it painted or leave it out', async () => {
  let drawn = async (classes: Look['classes']) => {
    let last: Node | null = null
    let free = mount(
      h(
        Composer,
        {},
        h(Composer.Field, { lines: true, placeholder: 'Message' }),
        h(Composer.Send, { type: 'button' }, 'Send'),
      ),
      { tags: {}, classes, claims: ['Button', 'Composer'] },
      (n) => last = n,
    )
    await settle()
    free()
    return last
  }
  let own = await drawn({})
  assertEquals(partIn(own, 'Composer')?.as, 'Composer')
  // Send is a Button the Composer names, so the host may draw it as either.
  let send = partIn(own, 'Composer_Send')
  assertEquals([send?.as, send == partIn(own, 'Button-go')], ['Button', true])

  let kept = partIn(
    await drawn({ Composer: { drawn: 'painted', gap: 8 } }),
    'Composer',
  )
  assertEquals([kept?.as, kept?.style], [undefined, { gap: 8 }])
  assertEquals(partIn(kept!, 'Composer_Send')?.as, 'Button')

  let out = await drawn({ Composer: { display: 'none' } })
  assertEquals(partIn(out, 'Composer'), undefined)
})

test('a claimed row of tabs paints each tab as its icon and word, the lit one saying so', async () => {
  let picked: string[] = []
  let last: Node | null = null
  let free = mount(
    h(
      Tabs,
      { mod: 'row' },
      ...['Hazel', 'Apps'].map((t, i) =>
        h(
          Tabs.Tab,
          {
            key: t,
            type: 'button',
            mod: !i && 'on',
            onClick: () => picked.push(t),
          },
          h(Icon, { of: discord }),
          t,
        )
      ),
    ),
    { ...look, claims: ['Tabs'] },
    (n) => last = n,
  )
  await settle()
  let row = partIn(last, 'Tabs') as Box & Node
  assertEquals(row.as, 'Tabs')
  assertEquals(
    row.children.map((t) => [
      !!t.parts?.includes('Tabs_Tab-on'),
      (t as Box).children.map((c) => c.kind),
    ]),
    [[true, ['drawing', 'text']], [false, ['drawing', 'text']]],
  )
  ;(row.children[1] as Box).press!()
  assertEquals(picked, ['Apps'])
  free()
})

test('an input that is a button paints as a press of its words, and a hidden one not at all', async () => {
  let sent = 0
  let { now, free } = await painted(
    h(
      'form',
      { onSubmit: () => sent++ },
      h('input', { type: 'hidden', name: 'id', defaultValue: '7' }),
      h('input', { type: 'submit', value: 'Save changes' }),
    ),
  )
  let form = now() as Box
  assertEquals(form.children.length, 1)
  let save = form.children[0] as Text
  assertEquals([save.kind, save.runs], ['text', ['Save changes']])
  save.press!()
  assertEquals(sent, 1)
  free()
})

test('a page is no press itself, though React hears clicks at its root', async () => {
  let last: Node | null = null
  let free = mount(h('p', {}, 'Trips'), look, (n) => last = n)
  await settle()
  free()
  assertEquals((last as unknown as Box).press, undefined)
})

test('an item’s menu and a dialog paint while open, and a pick closes the menu first', async () => {
  let did: string[] = []
  let { now, free } = await painted(
    h(
      'div',
      {},
      h('button', { type: 'button', popoverTarget: 'menu' }, 'More'),
      h(
        Menu.Context,
        { id: 'menu', 'aria-label': 'Trip' },
        h(Menu.Item, { onClick: () => did.push('copied') }, 'Copy link'),
        h(Menu.Item, { type: 'button', popoverTarget: 'until' }, 'Snooze'),
      ),
      h('div', { id: 'until', popover: 'auto' }, h('p', {}, 'Until when?')),
    ),
  )
  let shown = () => (now() as Box).children
  let more = () => (shown()[0] as Text).press!()
  let menu = () => {
    let found = shown().find((n) => n.kind == 'menu')
    if (found?.kind != 'menu') throw new Error('No menu is open')
    return found
  }
  assertEquals(shown().length, 1)
  // The press says what it opens, for a host whose menu grows out of it.
  assertEquals(
    [shown()[0].offers?.label, shown()[0].offers?.items.map((i) => i.words)],
    ['Trip', ['Copy link', 'Snooze']],
  )
  more()
  await settle()
  assertEquals(menu().label, 'Trip')
  assertEquals(menu().items.map((i) => i.words), ['Copy link', 'Snooze'])
  menu().items[0].press()
  await settle()
  assertEquals([did, shown().length], [['copied'], 1])
  more()
  await settle()
  menu().items[1].press()
  await settle()
  let dialog = shown().find((n) => n.kind == 'dialog')
  assertEquals(shown().length, 2)
  assertEquals(
    dialog?.kind == 'dialog' && dialog.children.map(words),
    ['Until when?'],
  )
  free()
})
