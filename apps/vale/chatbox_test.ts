// Exercise chat's DOM boundary with the real local graphs and command grammar.
import {
  assert,
  assertEquals,
  assertObjectMatch,
  assertStringIncludes,
} from '@std/assert'
import { client, type Saved, stash } from '@yaks/client'
import { draftDoc, draftEid, drafts, type Stash } from '@yaks/draft'
import { docs as invocationDocs } from '@yaks/tools/vocab'
import { test, tick, until } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { uxDoc } from '@yaks/ux/vocab'
import { parseHTML } from 'linkedom'
import { chatbox } from './chatbox.ts'
import { comp } from './bundle.ts'
import type { CommandFieldOpts } from './command-field.ts'
import { seedDesigns } from './designs_fixture.ts'
import type { overlay } from '@yaks/stage/fx'
import type { Net } from './net.ts'
import type { Frame } from './play.ts'
import type { Command, Tools } from './slash.ts'
import type { Village } from './village.ts'
import words from './vocab.json' with { type: 'json' }
import { pendingSpawns, SPAWN_FAILURES } from './spawn.ts'

seedDesigns()
let player = '11111111-1111-4111-8111-111111111111'
let peerPerson = '22222222-2222-4222-8222-222222222222'

let tools: Tools = Object.fromEntries(
  Object.entries(words.$defs).flatMap(([name, def]) =>
    'tool' in def && def.tool ? [[name, def]] : []
  ),
)
let vocab = loadVocab([draftDoc, uxDoc, ...invocationDocs, {
  $defs: {
    beast_design: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    alias: { component: true, type: 'object', properties: {} },
    key: {
      component: true,
      type: 'object',
      properties: { of: { type: 'string' }, value: { type: 'string' } },
    },
    position: {
      component: true,
      type: 'object',
      properties: { x: { type: 'number' }, z: { type: 'number' } },
    },
    chat: {
      component: true,
      type: 'object',
      properties: { level: { type: 'string' }, player: { type: 'string' } },
    },
    doc: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
    created: {
      component: true,
      type: 'object',
      properties: { at: { type: 'number' }, by: { type: 'string' } },
    },
    build: {
      component: true,
      type: 'object',
      properties: {
        variant: { type: 'string' },
        for: { type: 'string', ref: 'spawned' },
      },
    },
    spawned: {
      component: true,
      type: 'object',
      properties: { x: { type: 'number' }, z: { type: 'number' } },
    },
    failed: {
      component: true,
      type: 'object',
      properties: {
        reason: { type: 'string' },
        at: { type: 'string', format: 'date-time' },
      },
    },
  },
}])
let deferred = <T>() => {
  let resolve!: (value: T) => void
  let promise = new Promise<T>((yes) => resolve = yes)
  return { promise, resolve }
}
let memory = (): Stash => {
  let rows = new Map<string, string>()
  return {
    get length() {
      return rows.size
    },
    key: (i) => [...rows.keys()][i] ?? null,
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => void rows.set(key, value),
    removeItem: (key) => void rows.delete(key),
  }
}

// The tray's chat button, whose marks no test reads.
let opening = (button: HTMLElement) => ({ button, mark: () => {} })

let setup = (
  opts: CommandFieldOpts = {},
  listing: () => Promise<Tools> = () => Promise.resolve(tools),
  execute?: (cmd: Command) => Promise<string>,
) => {
  let { document, window } = parseHTML('<html><body></body></html>')
  let globals = {
    document,
    HTMLElement: window.HTMLElement,
    addEventListener: window.addEventListener.bind(window),
  }
  let before = Object.keys(globals).map((key) =>
    [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ] as const
  )
  for (let [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  // linkedom has no selection API; completion still uses the native input
  // event boundary, with the browser's caret contract supplied here.
  let proto = window.HTMLInputElement.prototype
  let selection = Object.getOwnPropertyDescriptor(proto, 'setSelectionRange')
  Object.defineProperty(proto, 'setSelectionRange', {
    configurable: true,
    value(this: HTMLInputElement, from: number, to = from) {
      this.selectionStart = from
      this.selectionEnd = to
    },
  })
  // linkedom omits the browser's AbortSignal listener option. Supply that
  // platform contract, so close exercises chat's real abort/unbind lifecycle.
  let events = window.EventTarget.prototype
  let add = events.addEventListener
  events.addEventListener = function (type, listener, options) {
    let signal = typeof options == 'object' ? options?.signal : undefined
    if (signal?.aborted) return
    add.call(this, type, listener, options)
    if (signal) {
      signal.addEventListener('abort', () => {
        this.removeEventListener(type, listener, options)
      }, { once: true })
    }
  }
  // The global handler must bind the adapted method, not the earlier one.
  Object.defineProperty(globalThis, 'addEventListener', {
    configurable: true,
    value: (
      type: string,
      listener: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      if (options?.signal?.aborted) return
      globals.addEventListener(type, listener, options)
      options?.signal?.addEventListener('abort', () => {
        window.removeEventListener(type, listener, options)
      }, { once: true })
    },
  })
  let world = client(vocab, [drafts()], { vault: false, wireVault: false })
  let store = memory()
  let vault = stash()
  let calls: Command[] = []
  let writes: unknown[] = []
  let submitted: unknown[] = []
  let mutate = world.mutate
  world.mutate = (rows) => {
    writes.push(...rows.filter((row) => row.chat))
    submitted.push(...rows.filter((row) => row.call))
    return mutate(rows)
  }
  let plates: unknown[] = []
  let listings = 0
  let glass = document.createElement('div')
  let opener = document.createElement('button')
  document.body.append(glass, opener)
  let net = {
    client: world,
    hero: 'hero',
    now: () => 1,
    commands: () => {
      listings++
      return listing()
    },
    who: () => null,
    about: () => Promise.resolve({ hero: null, by: player }),
    spawnFailures: () => world.read(SPAWN_FAILURES),
    keep: (row: unknown) => writes.push(row),
  } as unknown as Net
  let folk = {
    near: () => null,
    lines: () => [],
    who: () => null,
    to: () => null,
    ready: () => true,
    spent: () => null,
  } as unknown as Village
  let marks = {
    plate: (...args: unknown[]) => plates.push(args),
  } as unknown as ReturnType<typeof overlay>
  let chat = chatbox(
    glass,
    opening(opener),
    net,
    marks,
    folk,
    async (cmd, submit) => {
      calls.push(cmd)
      if (
        !await submit([{
          entity: { eid: crypto.randomUUID() },
          call: { args: cmd.args },
        }])
      ) throw new Error('refused')
      return execute?.(cmd) ?? Promise.resolve('Done.')
    },
    { vault, stash: store, pace: 0, ...opts },
  )
  chat.me({
    person: player,
    via: null,
    name: 'Player',
    role: null,
    reads: true,
    writes: true,
    signIn: null,
  })
  let form = glass.querySelector('form')!
  let input = glass.querySelector('input')!
  let focused = false
  input.focus = () => focused = true
  input.blur = () => focused = false
  let event = (target: EventTarget, type: string, more = {}) => {
    let e = Object.assign(
      new window.Event(type, { bubbles: true, cancelable: true }),
      more,
    )
    target.dispatchEvent(e)
    return e
  }
  let press = (target: EventTarget, key: string, mods = {}) =>
    event(target, 'keydown', { key, ...mods })
  let type = (text: string, caret = text.length) => {
    input.value = text
    input.setSelectionRange(caret, caret)
    event(input, 'input')
  }
  let draw = () => {
    chat.tick({
      level: 'test-level',
      body: { x: 0, z: 0 },
      others: [],
      givers: [],
    } as unknown as Frame, () => null)
    return glass.querySelector('.Chat_Log')!.textContent ?? ''
  }
  return {
    document,
    glass,
    opener,
    world,
    net,
    folk,
    marks,
    writes,
    submitted,
    plates,
    store,
    savedDraft: () =>
      comp(world.ent(draftEid(player, 'mossvale.chat')), 'draft').text,
    chat,
    form,
    input,
    calls,
    event,
    press,
    type,
    draw,
    get focused() {
      return focused
    },
    get listings() {
      return listings
    },
    ready: () => until(() => !input.disabled, { label: 'chat ready' }),
    choices: () => [...glass.querySelectorAll('.Choices_Item')],
    close: async () => {
      chat.close()
      world.close()
      await tick()
      events.addEventListener = add
      if (selection) {
        Object.defineProperty(proto, 'setSelectionRange', selection)
      } else Reflect.deleteProperty(proto, 'setSelectionRange')
      for (let [key, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('chat select-all survives completion and replaces the whole draft', async () => {
  let h = setup()
  try {
    await tick()
    h.press(h.document.body, 'Enter')
    h.type('A line to replace')
    await tick()
    for (let modifier of ['metaKey', 'ctrlKey']) {
      h.input.setSelectionRange(h.input.value.length, h.input.value.length)
      h.event(h.input, 'select')
      await tick()
      let key = h.press(h.input, 'a', { [modifier]: true })
      assertEquals(key.defaultPrevented, false)
      // The browser's select-all default action precedes select and keyup.
      h.input.setSelectionRange(0, h.input.value.length)
      h.event(h.input, 'select')
      h.event(h.input, 'keyup', { key: 'a', [modifier]: true })
      await tick()
      assertEquals(h.input.selectionStart, 0)
      assertEquals(h.input.selectionEnd, h.input.value.length)
    }
    let text = h.input.value
    h.type(
      text.slice(0, h.input.selectionStart!) + 'Replacement' +
        text.slice(h.input.selectionEnd!),
    )
    await tick()
    assertEquals(h.input.value, 'Replacement')
    assertEquals(await h.savedDraft(), 'Replacement')
  } finally {
    await h.close()
  }
})

test('chat shortcuts focus a line without taking another field’s keys', async () => {
  let h = setup()
  try {
    await h.ready()
    assertEquals(h.press(h.document.body, '/').defaultPrevented, true)
    assertEquals(h.form.hidden, false)
    assertEquals(h.focused, true)
    assertEquals(h.input.value, '/')
    assertEquals(h.input.selectionStart, 1)
    assertEquals(h.input.selectionEnd, 1)

    h.type('/help')
    assertEquals(h.press(h.input, '/').defaultPrevented, false)
    assertEquals(h.input.value, '/help')
    h.press(h.input, 'Escape')
    assertEquals(h.form.hidden, true)
    assertEquals(h.focused, false)

    for (let tag of ['input', 'textarea', 'select', 'div']) {
      let field = h.document.createElement(tag)
      if (tag == 'div') field.setAttribute('contenteditable', 'true')
      h.document.body.append(field)
      assertEquals(h.press(field, '/').defaultPrevented, false)
      assertEquals(h.form.hidden, true)
    }
    for (let modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      assertEquals(
        h.press(h.document.body, '/', { [modifier]: true }).defaultPrevented,
        false,
      )
      assertEquals(h.form.hidden, true)
    }
    h.glass.hidden = true
    assertEquals(h.press(h.document.body, '/').defaultPrevented, false)
    h.glass.hidden = false
    h.type('')
    assertEquals(h.press(h.document.body, 'Enter').defaultPrevented, true)
    assertEquals(h.form.hidden, false)
    assertEquals(h.focused, true)
    assertEquals(h.input.value, '')
    h.event(h.opener, 'click')
    assertEquals(h.form.hidden, true)
    h.event(h.opener, 'click')
    assertEquals(h.form.hidden, false)
    assertEquals(h.event(h.opener, 'pointerdown').defaultPrevented, true)
    assertEquals(h.form.hidden, false)
    h.event(h.document.body, 'pointerdown')
    assertEquals(h.form.hidden, true)
  } finally {
    await h.close()
  }
})

test('chat gates typing and submission until its isolated draft vault is ready', async () => {
  let load = deferred<Saved[]>()
  let h = setup({ vault: { ...stash(), load: () => load.promise } })
  try {
    assertEquals(h.input.disabled, true)
    h.press(h.document.body, '/')
    assertEquals(h.form.hidden, false)
    assertEquals(h.input.value, '')
    h.type('attempt before ready') // Cannot overwrite the still-loading draft.
    h.input.value = '/where'
    h.event(h.form, 'submit')
    await tick()
    assertEquals(h.calls, [])
    assertEquals(h.listings, 0)
    assertEquals(h.input.disabled, true)
    load.resolve([{
      eid: draftEid(player, 'mossvale.chat'),
      comps: {
        draft: { by: player, place: 'mossvale.chat', text: 'saved words' },
      },
    }])
    await h.ready()
    await until(() => h.input.value == 'saved words', {
      label: 'restored draft',
    })
    h.type('/where')
    h.event(h.form, 'submit')
    await until(() => h.calls.length == 1, { label: 'ready submission' })
    assertEquals(h.calls, [{ name: 'where', args: {} }])
    assertEquals(h.input.value, '')
  } finally {
    load.resolve([])
    await h.close()
  }
})

test('chat slash choices use graph references and accept through native input', async () => {
  let h = setup()
  try {
    await h.ready()
    await h.world.mutate([{
      entity: { eid: 'test-beast' },
      beast_design: { name: 'Bog Beast' },
    }])
    h.press(h.document.body, 'Enter')
    let inputs: string[] = []
    h.input.addEventListener('input', () => inputs.push(h.input.value))
    h.type('/sp')
    await until(() => h.choices().length == 1, { label: 'command choices' })
    assertStringIncludes(h.choices()[0].textContent!, 'spawn')
    assertEquals(h.press(h.input, 'Tab').defaultPrevented, true)
    assertEquals(h.input.value, '/spawn')
    assertEquals(h.input.selectionStart, 6)
    assertEquals(inputs, ['/sp', '/spawn'])

    h.type('/spawn --beast=B')
    await until(
      () => h.choices().some((c) => c.textContent!.includes('Bog Beast')),
      { label: 'graph reference choices' },
    )
    let candidate = h.choices().find((c) =>
      c.textContent!.includes('Bog Beast')
    )!
    assertEquals(h.event(candidate, 'pointerdown').defaultPrevented, true)
    h.event(candidate, 'click')
    assertEquals(h.input.value, '/spawn --beast="Bog Beast"')
    assertEquals(h.input.selectionStart, h.input.value.length)
    assertEquals(inputs.at(-1), h.input.value)
    h.event(h.form, 'submit')
    await until(() => h.calls.length == 1, {
      label: 'accepted reference executes',
    })
    assertEquals(h.calls, [{ name: 'spawn', args: { beast: 'Bog Beast' } }])

    h.press(h.document.body, 'Enter')
    h.type('/sp')
    await until(() => h.choices().length == 1, { label: 'escape choices' })
    assertEquals(h.press(h.input, 'Escape').defaultPrevented, true)
    assertEquals(h.form.hidden, false)
    await until(() => h.choices().length == 0, { label: 'dismissed choices' })
    h.press(h.input, 'Escape')
    assertEquals(h.form.hidden, true)
  } finally {
    await h.close()
  }
})

test('chat submits declared flag forms and retains drafts on schema errors', async () => {
  let h = setup()
  try {
    await h.ready()
    h.press(h.document.body, 'Enter')
    for (
      let [text, cmd] of [
        ['/teleport --x=-1152 --z 624', {
          name: 'teleport',
          args: { x: -1152, z: 624 },
        }],
        ['/teleport --to "Elder Wren"', {
          name: 'teleport',
          args: { to: 'Elder Wren' },
        }],
        ['/damage --on', { name: 'damage', args: { on: true } }],
        ['/damage --on=false', { name: 'damage', args: { on: false } }],
      ] as const
    ) {
      let count = h.calls.length
      h.type(text)
      assertEquals(h.event(h.form, 'submit').defaultPrevented, true)
      await until(() => h.calls.length == count + 1, { label: text })
      assertEquals(h.calls.at(-1), cmd)
      assertEquals(h.input.value, '')
    }
    h.press(h.document.body, 'Enter')
    for (
      let [text, error] of [
        ['/teleport --x=nope --z=624', '--x wants a number, got nope'],
        ['/damage maybe', '--on wants true or false, got maybe'],
        ['/unknown', 'Unknown command: /unknown'],
      ]
    ) {
      h.type(text)
      h.event(h.form, 'submit')
      await until(() => h.draw().includes(error), { label: error })
      assertEquals(h.input.value, text)
      assertEquals(await h.savedDraft(), text)
      assertEquals(h.calls.length, 4)
      assertEquals(h.form.hidden, false)
    }
  } finally {
    await h.close()
  }
})

test('chat async submission executes its snapshot without spending newer text', async () => {
  let listed = deferred<Tools>()
  let completed = deferred<string>()
  let h = setup({}, () => listed.promise, () => completed.promise)
  try {
    await h.ready()
    h.press(h.document.body, 'Enter')
    h.type('/teleport --x=1 --z 2')
    h.event(h.form, 'submit')
    await until(() => h.listings == 1, { label: 'pending listing' })
    h.type('newer words')
    listed.resolve(tools)
    await until(() => h.calls.length == 1, { label: 'snapshot executes' })
    assertEquals(h.calls, [{ name: 'teleport', args: { x: 1, z: 2 } }])
    assertEquals(h.input.value, 'newer words')
    h.type('newest words')
    completed.resolve('Finished snapshot.')
    await until(() => h.draw().includes('Finished snapshot.'), {
      label: 'async command result',
    })
    assertEquals(h.input.value, 'newest words')
    assertEquals(await h.savedDraft(), 'newest words')
    assertEquals(h.choices().length, 0)
  } finally {
    listed.resolve(tools)
    completed.resolve('Done.')
    await h.close()
  }
})

test('chat close releases watches and all DOM listeners, including pending readiness', async () => {
  let load = deferred<Saved[]>()
  let h = setup({ vault: { ...stash(), load: () => load.promise } })
  try {
    let form = h.form
    let input = h.input
    assert(h.world.watches.size() > 0)
    h.chat.close()
    h.chat.close()
    assertEquals(h.glass.querySelector('.Chat'), null)
    assertEquals(h.world.watches.size(), 0)
    assertEquals(h.press(h.document.body, '/').defaultPrevented, false)
    assertEquals(h.event(h.opener, 'pointerdown').defaultPrevented, false)
    h.event(h.opener, 'click')
    assertEquals(form.hidden, true)
    assertEquals(h.focused, false)
    assertEquals(h.event(form, 'submit').defaultPrevented, false)
    h.type('/sp')
    assertEquals(h.press(input, 'Tab').defaultPrevented, false)
    load.resolve([])
    await tick()
    assertEquals(input.disabled, true)
    assertEquals(h.listings, 0)
    assertEquals(h.calls, [])
    assertEquals(h.world.watches.size(), 0)
  } finally {
    load.resolve([])
    await h.close()
  }
})

test('chat close drops an in-flight submission and completion result', async () => {
  let listed = deferred<Tools>()
  let h = setup({}, () => listed.promise)
  try {
    await h.ready()
    h.press(h.document.body, 'Enter')
    h.type('/where')
    h.event(h.form, 'submit')
    await until(() => h.listings == 1, { label: 'listing before close' })
    // Install the level watch too; close must release it along with refs.
    h.draw()
    assert(h.world.watches.size() > 0)
    h.chat.close()
    assertEquals(h.world.watches.size(), 0)
    listed.resolve(tools)
    await tick()
    assertEquals(h.calls, [])
    assertEquals(h.glass.querySelector('.Chat'), null)
    assertEquals(h.input.value, '/where')
    assertEquals(h.press(h.input, 'Escape').defaultPrevented, false)
    assertEquals(h.form.hidden, false)
    h.event(h.document.body, 'pointerdown')
    assertEquals(h.form.hidden, false)
    assertEquals(h.press(h.document.body, 'Enter').defaultPrevented, false)
    h.type('/sp')
    await tick()
    assertEquals(h.listings, 1)
    assertEquals(h.choices().length, 0)
  } finally {
    listed.resolve(tools)
    await h.close()
  }
})

test('command replies belong only to their caller, while speech goes to the shared chat', async () => {
  let h = setup()
  let glass = h.document.createElement('div')
  let peer = chatbox(
    glass,
    opening(h.document.createElement('button')),
    h.net,
    h.marks,
    h.folk,
    undefined,
    { vault: stash(), stash: memory(), pace: 0 },
  )
  let frame = {
    level: 'test-level',
    body: { x: 0, z: 0 },
    others: [],
    givers: [],
  } as unknown as Frame
  try {
    await h.ready()
    h.draw()
    peer.tick(frame, () => null)
    h.press(h.document.body, 'Enter')
    h.type('/where')
    h.event(h.form, 'submit')
    await until(() => h.draw().includes('Done.'), { label: 'private reply' })
    peer.tick(frame, () => null)
    assertEquals(glass.querySelector('.Chat_Log')!.textContent, '')
    assertEquals(h.writes, [])
    assertObjectMatch(h.submitted[0] as Record<string, unknown>, {
      content: { body: '/where' },
    })
    assertEquals(h.plates, [])

    h.chat.me({
      person: peerPerson,
      via: null,
      name: 'Another player',
      role: null,
      reads: true,
      writes: true,
      signIn: null,
    })
    assertEquals(h.draw(), '')

    h.chat.converse()
    h.type('Hello everyone')
    h.event(h.form, 'submit')
    await until(() => h.draw().includes('Hello everyone'), { label: 'speech' })
    assertEquals(h.writes.length, 1)
    assertObjectMatch(h.writes[0] as Record<string, unknown>, {
      chat: { level: 'test-level', player: 'hero' },
      doc: { body: 'Hello everyone' },
    })
  } finally {
    peer.close()
    await h.close()
  }
})

test('failed creature builds appear only to their spawner and stop shimmering until retry', async () => {
  let h = setup()
  try {
    await h.ready()
    for (
      let [eid, person, variant] of [
        ['own', player, 'main'],
        ['peer', peerPerson, 'main'],
        ['shadow', player, 'shadow'],
      ]
    ) {
      await h.world.mutate([{
        entity: { eid },
        spawned: { x: 1, z: 2 },
        created: { by: person },
        doc: { body: `${eid} bear` },
      }, {
        entity: { eid: `${eid}-build` },
        build: { variant, for: eid },
        failed: {
          reason: 'figure names no creature',
          at: '2026-10-05T00:00:00Z',
        },
      }])
    }
    assertStringIncludes(
      h.draw(),
      'Could not spawn own bear: figure names no creature',
    )
    assertEquals(h.draw().includes('peer bear'), false)
    assertEquals(h.draw().includes('shadow bear'), false)
    let spawn = h.world.ent('own')!
    assertEquals(
      pendingSpawns([spawn], () => false, h.net.spawnFailures()),
      [],
    )
    await h.world.mutate([{ entity: { eid: 'own-build' }, failed: null }])
    assertEquals(h.draw(), '')
    assertEquals(pendingSpawns([spawn], () => false, h.net.spawnFailures()), [
      { eid: 'own', x: 1, z: 2 },
    ])
  } finally {
    await h.close()
  }
})

test('chat commands close the input and return the keyboard to play', async () => {
  let done = deferred<string>()
  let h = setup({}, undefined, () => done.promise)
  try {
    await h.ready()
    h.chat.converse()
    h.type('/where')
    h.event(h.form, 'submit')
    await until(() => h.calls.length == 1, { label: 'command dispatched' })
    assertEquals(h.form.hidden, true)
    assertEquals(h.chat.typing, false)
    assertEquals(h.input.value, '')
    done.resolve('Here you are.')
    await until(() => h.draw().includes('Here you are.'), {
      label: 'command result in compact log',
    })
    assertEquals(h.form.hidden, true)
    h.press(h.document.body, 'Enter')
    h.type('/help')
    h.event(h.form, 'submit')
    await until(() => h.input.value == '', { label: 'help submitted' })
    assertEquals(h.form.hidden, true)
    assertEquals(h.chat.typing, false)
  } finally {
    done.resolve('Done.')
    await h.close()
  }
})

test('a guest talks to a villager they are in conversation with, and nobody else', async () => {
  let h = setup()
  try {
    await h.ready()
    let heard: unknown[] = [], near: string | null = null
    let spent: string | null = null, ready = false
    Object.assign(h.folk, {
      near: () => near,
      spent: () => spent,
      ready: () => ready,
      to: () =>
        near && ((line: { entity: object }) => {
          heard.push(line)
          return [{ entity: line.entity, doc: { body: 'to a villager' } }]
        }),
    })
    h.chat.me({
      person: null,
      name: null,
      role: null,
      reads: true,
      writes: true,
      signIn: '/signin',
      via: 'browser',
    })
    h.draw()
    let ask = () => h.glass.querySelector<HTMLElement>('.Chat_Ask')!
    h.press(h.document.body, 'Enter')
    assertEquals(h.focused, false)
    assertEquals(ask().hidden, false)

    near = 'Elder Wren'
    h.chat.converse()
    assertEquals(h.focused, true)
    h.type('Any work?')
    // Said before the villagers have loaded, it waits, and goes once.
    for (let _ of [1, 2]) {
      h.event(h.form, 'submit')
      await tick()
      h.draw()
    }
    assertEquals(heard, [])
    assertEquals(h.input.value, 'Any work?')
    ready = true
    await until(() => h.draw().includes('Any work?') && heard.length == 1, {
      label: 'said to the villager',
    })
    assertEquals(h.writes, [])
    await until(() => h.input.value == '', { label: 'sent' })
    assertStringIncludes(h.draw(), 'Any work?')

    // Walking off keeps what was typed, and asks them to sign in.
    h.type('Anyone about?')
    near = null
    h.event(h.form, 'submit')
    await tick()
    assertEquals(heard.length, 1)
    assertEquals(h.input.value, 'Anyone about?')

    ask().hidden = true
    spent = 'refused'
    h.draw()
    assertEquals(ask().hidden, false)
    assertEquals(ask().textContent, 'Sign in')
  } finally {
    await h.close()
  }
})
