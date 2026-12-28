// The Operator chat app's own script, run over linkedom with its fetches answered
// by operatorAnswer, loaded again and again over one localStorage.

import { readingAsked } from '@yaks/operator/operator-reading'
import { cleanup, tick, until } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import * as yaml from 'yaml'
import type { Stash } from '@yaks/draft'
import { directoryOf } from './directory.ts'
import { preparedPlatform as platform } from './testing.ts'
import { type Beside } from '@yaks/operator/talk-side'
import { chatPage, operatorAnswer, storeAnswer } from './operator-page.ts'
import { type StoreDoor } from '@yaks/platform/routes'
import { REACH } from '@yaks/dashboard/page-graph'
import { talkAsked, talkRow, type Told } from '@yaks/operator/operator-talk'
import {
  installPair,
  made as pairs,
  type Pair,
} from '../../packages/workerd/testing.ts'
import { reachDoor } from './reach-door.ts'
import type { Frame } from '@yaks/api'
import { clock } from '@yaks/workerd/timing'
import type { Wire } from '@yaks/durable-object'
import type { Who } from '@yaks/platform/caller'
import { pageModule } from '../../packages/cli/page-module_testing.ts'
import { sourceModules } from '../../packages/cli/page-source_testing.ts'
import { operatorVocab } from './operator-store.ts'
import { pageDocs } from '@yaks/operator/page-words'
import { LEAVE, sources, swap } from '@yaks/ui/navigate'
import { TOOLS } from './tools.ts'
import { released } from './directory-fixture.ts'

/** Opens the Operator's chat page on a kernel of its own, named `name`, for
 * the tests of one file. */
export let operatorPages = async (name: string) => {
  // What a test makes of the network, and what it heard. While `slow` is set, a
  // read of the conversation is answered as the store stood when it was asked,
  // but reaches the page only once that settles. While `refused`, the page's
  // door refuses what is sent to it. `posted` is every address a page posted
  // to, in order.
  let net: {
    slow?: Promise<void>
    refused: boolean
    posted: string[]
    delayDraft?: {
      started?: boolean
      release: PromiseWithResolvers<void>
      landed?: Response
      sent?: Response
    }
  } = { refused: false, posted: [] }
  let p = platform(name)

  let person = crypto.randomUUID(), eid = crypto.randomUUID()
  await directoryOf(p.env.STORE).apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid },
        space: { slug: 'clerk', store: 'clerk' },
        doc: { title: 'Township' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space: eid, role: 'owner' },
      },
    ],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person, role: 'owner' as const, space: eid }
  // The one of their apps the person opens beside the chat.
  await released(
    { env: p.env, dir: directoryOf(p.env.STORE), person },
    'notes',
    'Notes',
  )
  let base = 'https://yaks.app/manage/clerk/operator'
  // The lines the page graph watches the person's drafts and conversation in a
  // space on.
  let DRAFTS = '.operatorDraft.space='
  let TALK = '.operatorTalk.space='
  // What the kernel answers the page at its address: the tab's page graph's
  // door (reach-door.ts), a door of its store (operator-api.ts), or the
  // Operator's own.
  // Whether `url` is a page's read of its conversation again.
  let rereads = (url: string) =>
    !!readingAsked(new URL(url, base).searchParams.get('q') ?? '')

  let serve = async (url: string | URL, init?: RequestInit, as: Who = who) => {
    let req = new Request(new URL(url, base), init)
    let { pathname } = new URL(req.url)
    if (pathname.startsWith(REACH)) {
      return await reachDoor(req, p.env, directoryOf(p.env.STORE), as, clock())
    }
    let door = /\/operator\/(apply|query|ws)$/.exec(pathname)
    return door
      ? await storeAnswer(req, p.env, space, as, door[1] as StoreDoor)
      : (await operatorAnswer(req, p.env, space, as))!
  }

  // The runtime's socket pairs, for the page graph's socket and the sockets
  // its door opens onto the Builder object (reach.ts `watching`), each Builder
  // socket carried to the object as the runtime carries it.
  installPair()
  let linked = new Set<Pair>()
  let builders = p.env.BUILDER
  p.env.BUILDER = {
    idFromName: builders.idFromName,
    get: (id, options) => ({
      fetch: async (req: Request) => {
        let res = await builders.get(id, options).fetch(req)
        let accepted = p.sockets.get(`builder ${id}`) ?? []
        let pair = pairs.findLast((pair) =>
          !linked.has(pair) && accepted.includes(pair[1] as unknown as Wire)
        )
        if (res.status != 101 || !pair) return res
        linked.add(pair)
        let [client, server] = [pair[0], pair[1]]
        let object = p.builder(String(id))
        client.send = (data) => p.hold(object.webSocketMessage(server, data))
        // What the object says reaches the client half once it is accepted,
        // as the runtime holds a socket's messages until then: first what the
        // object said as it took the socket.
        let held: string[] | undefined = server.taken().map((f) =>
          JSON.stringify(f)
        )
        server.send = (data) =>
          held ? void held.push(data) : client.emit('message', data)
        let accept = client.accept.bind(client)
        client.accept = () => {
          accept()
          queueMicrotask(() => {
            for (let data of held?.splice(0) ?? []) client.emit('message', data)
            held = undefined
          })
        }
        client.close = () => {
          if (client.readyState == 3) return
          client.readyState = server.readyState = 3
          p.hold(object.webSocketClose(server))
          client.emit('close')
        }
        server.close = () => {
          if (server.readyState == 3) return
          server.readyState = 3
          client.readyState = 3
          client.emit('close')
        }
        return Object.assign(res, { webSocket: client, pair })
      },
    }),
  } as typeof builders

  // One browser's localStorage, kept across loads of the page.
  let storage = (): Stash => {
    let items = new Map<string, string>()
    return {
      get length() {
        return items.size
      },
      key: (i) => [...items.keys()][i] ?? null,
      getItem: (k) => items.get(k) ?? null,
      setItem: (k, v) => void items.set(k, v),
      removeItem: (k) => void items.delete(k),
    }
  }

  // A load of the page: its script run as served. `cut` holds every save that
  // leaves while the person is on it, as a page that is left before they land.
  // `network` 'held' leaves the first handshake of its store's socket (where its
  // drafts are read) and of its Operator's socket unanswered, as a network can,
  // until the page gives each up; 'deploying' answers the first read of each
  // address 502, and the store's first handshake as failed, as the edge does
  // while a deploy replaces the Worker; 'down' fails every handshake of the
  // store's socket. 'held' and 'down' give the page a clock the test holds: its
  // time passes only by `pass`. Under the others, the page's waits run a
  // thousand times faster.
  let scripts = sourceModules(base, {
    yaml,
    '/follow.js': new URL('../../packages/operator/follow.js', import.meta.url),
    '/frames.js': new URL('../../packages/operator/frames.js', import.meta.url),
    '/voice.js': new URL(
      '../../packages/operator/operator-voice-browser.ts',
      import.meta.url,
    ),
    '/_talk.js': new URL(import.meta.resolve('@yaks/operator/operator-rows')),
    '/_words.js': { default: pageDocs(operatorVocab.docs) },
  })

  // Timers from the client and its socket and presence code belong to the tab.
  let fromTab = () =>
    /\/packages\/(client\/|notify\/tab\.ts|sync\/(socket|sync)\.ts)/.test(
      new Error().stack ?? '',
    )

  // A tab: its page graph, kept on the tab's global as @yaks/client `shared`
  // keeps it, the page graph's sockets, and how many frames they have heard.
  type Tab = {
    graphs: Map<string, { close: () => void }>
    stores: { readyState: number; close: () => void; sent: string[] }[]
    /** the frames answering its drafts subscriptions */
    frames: number
    /** the subscriptions its page graph holds open, by id */
    live: Map<string, string>
    /** the drafts packets sent it, not yet taken in */
    acks: Set<string>
    /** each conversation subscription's answer and steps as the page holds
     * them, by id */
    talks: Map<
      string,
      {
        opened: string
        n: number
        typing?: string
        seq?: number
        writing?: boolean
      }
    >
    /** every conversation row it was sent, as the page took it */
    told: Told[]
  }
  type View = Pick<ReturnType<typeof parseHTML>, 'document'> & {
    windowEvents: EventTarget
    tab: Tab
  }
  // linkedom supports once but needs the browser's removal on abort.
  let bound = new WeakSet<EventTarget>()
  let signals = (target: EventTarget) => {
    if (bound.has(target)) return
    bound.add(target)
    let add = target.addEventListener.bind(target)
    target.addEventListener = (type, listener, options) => {
      let signal = typeof options == 'object' && options.signal
      if (signal && signal.aborted) return
      add(type, listener, options)
      if (signal) {
        signal.addEventListener('abort', () => {
          target.removeEventListener(type, listener, options)
        }, { once: true })
      }
    }
  }

  let load = async (
    stash: Stash,
    cut = false,
    open = 'new',
    beside: Beside = {},
    app?: string,
    network?: 'held' | 'deploying' | 'down',
    as: Who = who,
    { view, holdTimers = false, report }: {
      view?: View
      holdTimers?: boolean
      report?: (
        error: Error,
        place: string,
        tags: Record<string, string>,
      ) => void
    } = {},
  ) => {
    let html = await (await chatPage(p.env, space, as, open, beside, app))
      .text()
    let { document: next, Event, CustomEvent, HTMLIFrameElement } = parseHTML(
      html,
    )
    // The side drawn live from the tab's page graph is reach-door_test.ts's:
    // here the page holds its conversation alone.
    next.querySelector('[data-side-view]')?.removeAttribute('data-side-view')
    let { document, windowEvents, tab } = view ?? {
      document: next,
      windowEvents: next.createElement('div'),
      tab: {
        graphs: new Map(),
        stores: [],
        frames: 0,
        live: new Map(),
        acks: new Set(),
        talks: new Map(),
        told: [],
      } as Tab,
    }
    // The frames the tab's page graph heard before this page: one after them
    // answers this page's drafts.
    let before = tab.frames
    if (view) {
      let doc = document as unknown as Document
      swap(doc, next as unknown as Document, sources(doc, base), () => {}, base)
    }
    signals(document)
    signals(windowEvents)
    document.hasFocus = () => true
    Object.defineProperty(document, 'oninput', {
      value: null,
      configurable: true,
    })
    Object.defineProperty(document, 'visibilityState', { value: 'visible' })
    for (
      let part of document.querySelectorAll(
        '#content, #ask, [data-voice]',
      )
    ) {
      signals(part)
    }
    for (
      let trigger of document.querySelectorAll<HTMLElement>(
        '[data-menu-trigger]',
      )
    ) {
      trigger.getBoundingClientRect =
        () => ({ left: 20, top: 20, bottom: 40, width: 80 } as DOMRect)
    }
    // What linkedom's forms lack: their fields by name, their action, and a
    // FormData of them.
    for (let form of document.querySelectorAll('form')) {
      let named = (name: string) => form.querySelector(`[name="${name}"]`)
      Object.defineProperty(form, 'elements', {
        configurable: true,
        value: new Proxy({}, { get: (_, name) => named(String(name)) }),
      })
      Object.defineProperty(form, 'action', {
        configurable: true,
        value: form.getAttribute('action'),
      })
      Object.defineProperty(form, 'requestSubmit', {
        configurable: true,
        value: () =>
          form.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          ),
      })
    }
    class FormOf extends FormData {
      constructor(form: Element) {
        super()
        for (let field of form.querySelectorAll('[name]')) {
          let { name, value, type } = field as HTMLInputElement
          if (type != 'file') this.set(name, value)
        }
      }
    }
    let left = false
    let timers = new Map<number, ReturnType<typeof setTimeout>>()
    // The tab's graph timers and the renderer's after-paint callbacks can
    // outlive an individual page.
    let tabTimers = new Set<number>()
    // The page's waits on the held clock: each runs once `pass` reaches its
    // moment, `now`, which the page reads as `performance.now()`.
    let held = holdTimers || network == 'held' || network == 'down'
    let now = 0, n = 0
    let waits = new Map<number, { at: number; fn: () => void }>()
    let after = (fn: () => void, ms: number) => {
      if (left) return 0
      let id = ++n
      if (fromTab() || /\/page-renderer\.js/.test(new Error().stack ?? '')) {
        tabTimers.add(id)
      }
      if (held) waits.set(id, { at: now + ms, fn })
      else {
        timers.set(
          id,
          setTimeout(
            () => (timers.delete(id), fn()),
            network || ms < 1000 ? ms / 1000 : ms,
          ),
        )
      }
      return id
    }
    let cancel = (id: number) => {
      if (held) waits.delete(id)
      else {
        clearTimeout(timers.get(id))
        timers.delete(id)
      }
    }
    let intervals = new Set<number>()
    // The page's beats: the tab's page graph's outlive it, and are not its.
    let every = () => {
      ++n
      if (!fromTab()) intervals.add(n)
      return n
    }
    // Lets `ms` of the held clock pass, the page's waits running in the order
    // they fall due, each once what the last set going has landed; or less, once
    // `done`, which it answers.
    let pass = async (ms: number, done = () => false) => {
      let end = now + ms
      for (;;) {
        await tick()
        if (done()) return true
        let [id, wait] = [...waits].sort(([, a], [, b]) => a.at - b.at)[0] ?? []
        if (!wait || wait.at > end) break
        waits.delete(id!)
        now = wait.at
        wait.fn()
      }
      now = end
      return done()
    }
    // The reads of its drafts the page asked by any way but its page graph,
    // and the page graph's handshakes it tried over HTTP first.
    let asked = 0, probes = 0
    let down = network == 'down'
    let failed = new Set<string>()
    // Each read of the conversation, and the addresses asked.
    let talks = 0, received = 0, reads: string[] = []
    let conversation = (answer: Response) => {
      let json = answer.json.bind(answer)
      answer.json = async () => {
        let value = await json()
        received++
        return value
      }
      return answer
    }
    let fetch = async (input: string | URL | Request, init?: RequestInit) => {
      let url = input instanceof Request ? input.url : String(input)
      if (input instanceof Request) init ??= input
      let door = rereads(url)
        ? null
        : /\/(operator|reach)\/(ws|query|apply)$/.exec(
          new URL(url, base).pathname,
        )
      if (door?.[2] == 'ws') probes++
      if (rereads(url)) reads.push(url)
      if (door && down) throw new TypeError('Network unreachable')
      if (rereads(url) && net.slow) {
        let answer = await serve(url, init, as)
        talks++
        await net.slow
        if (left) return new Promise<Response>(() => {})
        return conversation(answer)
      }
      if (cut && init?.method == 'POST') return new Promise<Response>(() => {})
      if (init?.method == 'POST') net.posted.push(url)
      let delayed = door?.[1] == 'reach' && door[2] == 'apply' && net.delayDraft
      if (delayed) {
        delayed.started = true
        await delayed.release.promise
      }
      if (
        net.refused && init?.method == 'POST' && new URL(url, base).href == base
      ) {
        return new Response('Bad Gateway', { status: 502 })
      }
      if (/\/query/.test(url) && !rereads(url)) asked++
      if (rereads(url)) talks++
      if (network == 'deploying' && !init?.method && !failed.has(url)) {
        failed.add(url)
        return new Response('Bad Gateway', { status: 502 })
      }
      let answer = await serve(url, init, as)
      if (delayed) delayed.landed = answer
      if (init?.body instanceof FormData && net.delayDraft) {
        net.delayDraft.sent = answer.clone()
      }
      if (left) return new Promise<Response>(() => {})
      return rereads(url) ? conversation(answer) : answer
    }
    // linkedom keeps no focus or selection: the box records being given it.
    let say = document.querySelector('#ask [name=say]') as HTMLTextAreaElement
    let focused = false
    say.focus = () => void (focused = true)
    say.setSelectionRange = () => {}
    // Each load of the app beside the chat, and of the page.
    let loads = { app: 0, page: 0 }
    let frame = document.querySelector('iframe[data-frame]')
    if (frame) {
      Object.defineProperty(frame, 'src', {
        get: () => frame.getAttribute('src'),
        set: () => void loads.app++,
      })
    }
    // Any socket the page opens of its own, which it should not, and the tab's
    // page graph's sockets, carried to its door as they open (`reach`).
    let sockets: Page[] = [], stores = tab.stores
    // The open conversation subscription the Operator answered, if any.
    let talking = () =>
      [...tab.live].findLast(([id, q]) =>
        q.startsWith(TALK) && tab.talks.has(id)
      )
        ?.[0]
    let handshakes = 0
    let reach = async (page: Page) => {
      handshakes++
      // Its address says more each time it opens again: the first to its door
      // is the one a deploy fails.
      let at = new URL(page.url).pathname
      let refused = down ||
        network == 'deploying' && !failed.has(at) && !!failed.add(at)
      if (network == 'held' && handshakes == 1) return
      if (refused) return page.emit('close')
      let res = await serve(page.url, { headers: { upgrade: 'websocket' } }, as)
      // The door's half: the pair it accepted, which nothing has carried yet.
      let pair = pairs.findLast((pair) => pair[1].accepted && !linked.has(pair))
      if (res.status != 101 || !pair) return page.emit('close')
      linked.add(pair)
      let door = pair[1]
      door.send = (data) => {
        if (page.readyState != 1) return
        let packet = JSON.parse(data) as
          | Frame
          | { frames: Frame[]; ack?: string }
        let frames = 'frames' in packet ? packet.frames : [packet]
        let drafts = frames.some((f) =>
          !f.refused && tab.live.get(f.id)?.startsWith(DRAFTS)
        )
        // Heard once the page has taken it in, which it says by acking it.
        if (drafts && packet.ack) tab.acks.add(packet.ack)
        // The Operator's conversation rows, numbered with what a test says for
        // it (`hear`), as one sequence.
        for (let f of frames) {
          if (!tab.live.get(f.id)?.startsWith(TALK)) continue
          for (let b of f.bundles ?? []) {
            let told = b.operatorTalk as Told | undefined
            if (!told) continue
            if (f.reset) tab.talks.set(f.id, { opened: told.opened, n: told.n })
            let held = tab.talks.get(f.id)!
            told.opened = held.opened
            told.n = told.step && !f.reset ? ++held.n : held.n
            tab.told.push(told)
          }
        }
        page.emit('message', { data: JSON.stringify(packet) })
      }
      if (page.readyState != 0) return door.emit('close')
      page.door = door
      page.send = (data) => {
        page.sent.push(data)
        let said = JSON.parse(data) as {
          subscribe?: string
          unsubscribe?: string
          id?: string
          ack?: string
        }
        if (typeof said.subscribe == 'string') {
          tab.live.set(said.id!, said.subscribe)
        }
        if (said.unsubscribe) tab.live.delete(said.unsubscribe)
        if (said.ack && tab.acks.delete(said.ack)) tab.frames++
        door.emit('message', data)
      }
      page.emit('open')
    }
    class Page {
      readyState = 0
      door?: Pair[1]
      onopen?: () => void
      onmessage?: (e: { data: string }) => void
      onclose?: () => void
      sent: string[] = []
      #heard: Record<string, ((e: unknown) => void)[]> = {}
      constructor(public url: string) {
        if (new URL(url).pathname != `${REACH}/ws`) sockets.push(this)
        else stores.push(this), queueMicrotask(() => void reach(this))
      }
      send(data: string) {
        this.sent.push(data)
      }
      addEventListener(type: string, fn: (e: unknown) => void) {
        ;(this.#heard[type] ??= []).push(fn)
      }
      emit(type: string, e: Record<string, unknown> = {}) {
        if (type == 'open') this.readyState = 1
        if (type == 'close') this.readyState = 3
        let on = {
          open: this.onopen,
          message: this.onmessage,
          close: this.onclose,
        }
        ;(on[type as keyof typeof on] as ((e: unknown) => void) | undefined)?.(
          e,
        )
        for (let fn of this.#heard[type] ?? []) fn(e)
      }
      close() {
        if (this.readyState == 3) return
        this.readyState = 3
        this.door?.emit('close')
        queueMicrotask(() => this.emit('close'))
      }
    }
    let source = document.querySelector('script[data-operator-chat]')!
      .textContent!
    // Where the page went by its address (`location.assign`).
    let went: string[] = []
    let place = {
      reload: () => void loads.page++,
      assign: (to: URL | string) => void went.push(String(to)),
      origin: 'https://yaks.app',
      href: base + '/' + open,
      pathname: new URL(base + '/' + open).pathname,
      search: new URL(base + '/' + open).search,
      hash: '',
    }
    Object.defineProperty(document, 'defaultView', {
      configurable: true,
      value: Object.create(document.defaultView, {
        location: { value: place },
      }),
    })
    Object.defineProperty(document, 'baseURI', {
      configurable: true,
      get: () =>
        new URL(document.querySelector('base')?.href ?? '', place.href).href,
    })
    let copied: string[] = []
    let leave = () => {
      if (left) return
      document.dispatchEvent(new Event(LEAVE))
      left = true
    }
    cleanup(() => {
      leave()
      for (let t of timers.values()) clearTimeout(t)
      waits.clear()
      // The tab is closed: its page graph goes with it.
      for (let graph of [...tab.graphs.values()]) graph.close()
    })
    // The browser's interfaces belong to this load, including those used inside
    // imported modules: storage, speech, timers and the page's socket.
    let marks = new Map<string, { name: string; startTime: number }>()
    await pageModule(source, {
      at: base,
      ...scripts,
      globals: {
        document,
        fetch,
        [Symbol.for('yaks.report-caught')]: report,
        location: place,
        navigator: {
          clipboard: {
            writeText: (text: string) =>
              Promise.resolve(void copied.push(text)),
          },
        },
        innerWidth: 320,
        innerHeight: 600,
        localStorage: stash,
        setInterval: every,
        clearInterval: (id: number) => void intervals.delete(id),
        setTimeout: after,
        clearTimeout: cancel,
        requestAnimationFrame: (frame: FrameRequestCallback) =>
          after(() => frame(held ? now : performance.now()), 16),
        ...held
          ? {
            performance: {
              now: () => now,
              timeOrigin: performance.timeOrigin,
              mark: (name: string) => marks.set(name, { name, startTime: now }),
              getEntriesByName: (name: string) =>
                marks.has(name) ? [marks.get(name)] : [],
            },
          }
          : {},
        FormData: FormOf,
        DataTransfer: class {
          files: File[] = []
          items = { add: (file: File) => this.files.push(file) }
        },
        Event,
        CustomEvent,
        HTMLIFrameElement,
        DOMRect: class {
          constructor(
            public x: number,
            public y: number,
            public width: number,
            public height: number,
          ) {}
          get top() {
            return this.y
          }
          get bottom() {
            return this.y + this.height
          }
          get left() {
            return this.x
          }
          get right() {
            return this.x + this.width
          }
        },
        scrollTo: () => {},
        addEventListener: windowEvents.addEventListener.bind(windowEvents),
        removeEventListener: windowEvents.removeEventListener.bind(
          windowEvents,
        ),
        dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents),
        WebSocket: Page,
        [Symbol.for('@yaks/client/shared')]: tab.graphs,
      },
    })
    return {
      say,
      focused,
      copied,
      loads,
      document,
      view: { document, windowEvents, tab },
      focus: () => windowEvents.dispatchEvent(new Event('focus')),
      sockets,
      stores,
      intervals,
      // The page's own waits: the tab's page graph's outlive it.
      timeouts: () =>
        [...timers.keys(), ...waits.keys()].filter((id) => !tabTimers.has(id))
          .length,
      // What the page says under its box.
      status: () =>
        document.querySelector('#ask .Composer_Status')!.textContent,
      went,
      failed,
      asked: () => asked,
      // The handshakes its store's sockets made.
      handshakes: () => handshakes,
      probes: () => probes,
      pass,
      talks: () => talks,
      reads,
      received: async () => {
        await until(() => received == talks)
        await tick()
      },
      // Once the Operator answered the page's conversation, through its page
      // graph: what a test says for it (`hear`) comes after.
      answered: () =>
        until(() => talking() != undefined, { label: 'its answer' }),
      // A frame the Operator says of the page's conversation, on its page
      // graph's socket as the door carries it, once the page took it in: a
      // step's (`{operator}`), its watch answered whole again
      // (`{ready, standing}`, with no row when `gone`), and words of a reply
      // written in the conversation `writing` (`{typing}`, the words so far
      // when it is answered whole).
      hear: async (frame: {
        operator?: object
        ready?: true
        standing?: string
        gone?: true
        typing?: string
        writing?: string
      }) => {
        let id = await until(() => talking(), { label: 'its answer' })
        let held = tab.talks.get(id)!
        let page = stores.findLast((s) => s.readyState == 1) as Page
        let talk = talkAsked(tab.live.get(id)!)!
        if (frame.ready) {
          held.opened = crypto.randomUUID(), held.n = 0, held.writing = false
        }
        let row = talkRow(as.person!, talk, {
          opened: held.opened,
          n: frame.operator && !frame.ready ? ++held.n : held.n,
          ...frame.standing == null ? {} : { standing: frame.standing },
          ...frame.operator ? { step: frame.operator as Told['step'] } : {},
          ...frame.writing ? { writing: frame.writing } : {},
        })
        // A reply's words, said whole as it begins and each after on the
        // last; a step ends it.
        let typed = []
        let to = (op: string, text?: string) => ({
          id: held.typing!,
          entity: row.entity.eid,
          component: 'operatorTalk',
          property: 'typing',
          seq: held.seq = op == 'begin' ? 0 : held.seq! + 1,
          op,
          ...text == null ? {} : { text },
        })
        if (frame.operator && held.writing) {
          typed.push(to('end'))
          held.writing = false
        }
        if (frame.typing != null) {
          if (!held.writing) held.typing = crypto.randomUUID()
          typed.push(to(held.writing ? 'append' : 'begin', frame.typing))
          held.writing = true
        }
        let ack = crypto.randomUUID()
        page.emit('message', {
          data: JSON.stringify({
            frames: [{
              id,
              ...frame.gone
                ? { bundles: [] }
                : frame.typing != null && !frame.writing
                ? {}
                : { bundles: [row] },
              ...frame.ready
                ? { reset: true, transientReset: [row.entity.eid] }
                : {},
              ...typed.length ? { transient: typed } : {},
            }],
            ack,
          }),
        })
        await until(() => page.sent.some((d) => d.includes(ack)), {
          label: 'the page took it in',
        })
      },
      // Where the page's conversation stood as the server drew it.
      standing: () =>
        JSON.parse(
          /let standing = ([^\n]*)/.exec(source)?.[1] ?? 'null',
        ) as string | null,
      press: (button: Element) =>
        button.dispatchEvent(new Event('click', { bubbles: true })),
      // A key pressed on the page.
      key: (key: string) =>
        document.dispatchEvent(
          Object.assign(new Event('keydown', { bubbles: true }), { key }),
        ),
      // Whether the page has heard the store's drafts.
      read: () => tab.frames > before,
      // How many drafts subscriptions the tab's page graph holds open.
      drafting: () =>
        [...tab.live.values()].filter((q) => q.startsWith(DRAFTS)).length,
      // The conversation rows its page graph was sent.
      told: () => tab.told,
      // How many conversation subscriptions it holds open.
      conversing: () =>
        [...tab.live.values()].filter((q) => q.startsWith(TALK)).length,
      // Once the page has heard the store's drafts.
      heard: async () => {
        await until(() => tab.frames > before, { label: 'the store’s draft' })
      },
      type: (text: string) => {
        say.value = text
        say.dispatchEvent(new Event('input', { bubbles: true }))
      },
      enter: () =>
        say.dispatchEvent(
          Object.assign(new Event('keydown', { bubbles: true }), {
            key: 'Enter',
          }),
        ),
      send: () => {
        let form = document.querySelector('#ask')!
        form.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
      },
      leave,
    }
  }

  let stored = async (place = 'operator:new') =>
    ((await (await serve(`${base}/query?q=.draft`)).json()) as {
      draft: { place: string; text: string }
    }[]).find((b) => b.draft.place == place)?.draft.text ?? ''

  // The side's apps as the directory holds them: Notes released.
  let notes = (await directoryOf(p.env.STORE).apps(space))
    .find((a) => a.slug == 'notes')!
  let apps = {
    apps: [
      { eid: notes.eid, slug: 'notes', title: 'Notes', source: notes.source },
      { eid: 'club', slug: 'club', title: 'Club' },
    ],
  }

  // Two conversations, each begun by a message sent without the page's script
  // and taken up by a session: the builder's alarm, delivered here, drains the
  // work the message owes, which its own nudge only starts, and both go on
  // after they answer, until the platform is settled.
  let begun = async (say: string) => {
    let body = new FormData()
    body.set('say', say)
    let sent = await serve(base, { method: 'POST', body })
    await p.builder(eid).alarm()
    await p.settled()
    return sent.headers.get('location')!.split('/').at(-1)!
  }

  // The sockets of its own a page has open. One a send opened lends the screen
  // at once (@yaks/platform/screen-browser), and that is the only one it opens.
  let opened = (page: { sockets: { url: string; readyState: number }[] }) =>
    page.sockets.filter((s) => s.readyState < 2)
      .map((s) => new URL(s.url).pathname)
  let SCREEN = [new URL(base).pathname + '/ws']

  let changing = (task: string, ...changed: object[]) => ({
    operator: { task, rows: [], now: '', changed },
  })

  // A step that worked on these apps, as the Operator's socket tells it.
  let working = (
    task: string,
    app: string,
    following: 'started' | 'worked',
  ) => ({
    operator: {
      task,
      rows: [],
      now: '',
      go: [{
        turn: crypto.randomUUID(),
        at: task + ':1',
        following,
        to: { kind: 'app', app },
      }],
    },
  })
  let files = (person: string, app: string, ...written: [string, unknown][]) =>
    TOOLS.find((t) => t.name == 'app_files')!.run(
      { env: p.env, dir: directoryOf(p.env.STORE), person },
      {
        app,
        files: written.map(([path, content]) => ({
          path,
          content: typeof content == 'string'
            ? content
            : JSON.stringify(content),
        })),
      },
    )
  return {
    p,
    who,
    person,
    eid,
    space,
    base,
    serve,
    storage,
    load,
    net,
    stored,
    apps,
    begun,
    opened,
    SCREEN,
    changing,
    working,
    files,
  }
}
