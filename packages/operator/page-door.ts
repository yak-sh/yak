// A person's conversation page on a host of their own (`yak serve`): the page
// yaks.app draws (./chat-page.ts), over that host's graph. The page, its store's
// doors and its tab's page graph are answered to the person the host's config
// names, and to nobody else. What the kernel vouches for on yaks.app is said
// here by the host itself, to the same doors (./operator-person-door.ts).
import {
  attach,
  denoUpgrade,
  type Listening,
  type Passing,
  refusal,
} from '@yaks/api'
import { queryMemory } from '@yaks/durable-object'
import { openedIn, type Put, stage } from '@yaks/blob'
import { attachedTo } from '@yaks/blob/attachment'
import { contentType } from '@yaks/blob/identify'
import { sentType } from '@yaks/blob/upload'
import type { Host as Machine } from '@yaks/host'
import type { Bundle } from '@yaks/graph'
import { nobody, type Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { calledOf, REACH, TAB_PERSON } from '@yaks/platform/names'
import { chatPath, managePath, manifestPath } from '@yaks/platform/routes'
import { BROWSER_ZONE, timeZone } from '@yaks/dashboard/local-time'
import { cardsSpace } from '@yaks/dashboard/update-rows'
import { boxLists } from './box-lists.ts'
import { boxSpace, boxStore, heeding } from './box-conversation.ts'
import { fileAnswer, formSent } from './chat-files.ts'
import { choicePressed } from './lists-reader.ts'
import { listRows, listsSpace } from './operator-lists.ts'
import { wordsSent } from './chat-form.ts'
import { chatPages, type Conversation } from './chat-page.ts'
import { storeDoor } from './operator-api.ts'
import { draftsSpace, operatorWrite } from './operator-drafts.ts'
import type { File as Kept } from './operator-files.ts'
import { conversationRead, operatorFrames } from './operator-host.ts'
import { KEPT } from './operator-kernel-marks.ts'
import { personDoor } from './operator-person-door.ts'
import { operatorReading, readingOf } from './operator-reading.ts'
import { seated } from './operator-seat.ts'
import { operatorSend } from './operator-send.ts'
import { talkAsked } from './operator-talk.ts'
import { installing } from './talk-page.ts'
import { BOX, type PageOptions } from './page-options.ts'
import { waitingWords } from './waiting-words.ts'

type Env = Host

let refused = (status: number, message: string) =>
  Response.json({ error: 'Refused', message }, { status })

// The page names its space's own host below this one, and an IP address has
// nothing below it, so a page opened at one names them below `localhost`.
let apexOf = ({ hostname, host, port }: URL): string =>
  /^[\d.]+$|^\[/.test(hostname) ? `localhost${port && ':' + port}` : host

let envOf = (url: URL): Env => ({ ORIGIN: url.origin, APEX: apexOf(url) })

/** The lines of a tab's page graph the Operator's store answers. */
let ours = (line: string) =>
  talkAsked(line)?.space ?? draftsSpace(line) ?? cardsSpace(line)

export let pageDoor = (
  host: Machine,
  { slug = BOX, title = 'This box', operator, upgrade = denoUpgrade }:
    PageOptions = {},
): Passing[] => {
  let said = host.config.person
  if (!said) return []
  let { graph } = host
  let eid = boxSpace(said)
  let space = {
    eid,
    slug,
    store: slug,
    title,
    operator: operator ?? calledOf({ entity: { eid } }),
    tier: null,
    plan: null,
    seller: null,
    budget: null,
    meter: null,
  } as Space

  // Only the config's person, or this process for them, is let in: the rule
  // the box's apps are served by (@yaks/serving/routes).
  let asking = async (req: Request): Promise<Who> => {
    let actor = await host.who(req)
    if (!actor) return nobody
    let person = (await graph.address([said])).get(said) ?? said
    let own = actor.by ? actor.by == person : actor.via == host.me
    return own ? { person, role: 'owner' } : nobody
  }

  let store = boxStore(host, eid)
  let named = async (person: string) => {
    let [row] = await graph.get([person], ['doc'])
    return (row?.doc as { title?: string } | undefined)?.title ?? null
  }
  let frames = operatorFrames(
    store,
    named,
    () =>
      Promise.resolve({
        called: space.operator,
        slug,
        opens: managePath('operator', slug),
      }),
  )
  let door = storeDoor(store, { talks: frames.talks })
  let unheed = heeding(host, frames)
  if (unheed) host.defer(unheed)
  let lists = boxLists(host)
  let memory = {}
  let later = () =>
    Promise.reject(new Error('No Operator is at work on this host'))
  let people = personDoor({
    open: () => Promise.resolve({ store, named, door }),
    work: later,
    give: later,
    armed: () => undefined,
    seat: () => ({ space, role: 'owner' }),
    reads: queryMemory(() => memory, (answer, release) => {
      release()
      return answer
    }),
    threaded: () => false,
    draw: conversationRead,
    // Drawn in this process: there is no other renderer to ask.
    assets: {
      fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    },
    update: async (...asked) =>
      (await import('./operator-updates-act.ts')).acting(
        ...asked,
        () => Promise.resolve(() => undefined),
      ),
    mentions: (person, at) => lists.mentionsOf({}, person, at),
    took: () => {},
  })

  // A request to the store's own `/api`, vouched as the kernel would.
  let ask = (
    who: Who,
    path: string,
    init: RequestInit,
    marks: Record<string, string> = {},
  ) =>
    people.answer(
      new Request(`https://operator/api/${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          ...seated(space, who),
          ...marks,
        },
      }),
      { arrived: Date.now(), cold: false },
    )
  let written = (who: Who, bundles: Bundle[], marks = {}) =>
    ask(who, 'apply', {
      method: 'POST',
      body: JSON.stringify(bundles),
    }, marks)

  let conversation = async (
    who: Who,
    open: string,
    asked: Record<string, unknown>,
  ): Promise<Conversation> => {
    let answer = await ask(who, 'query', {
      method: 'POST',
      body: JSON.stringify({
        q: operatorReading({
          ...asked,
          mentions: asked.mentions as string | undefined,
          open,
          space: eid,
          page: true,
        }),
      }),
    }, { [KEPT]: '1' })
    if (!answer.ok) throw new Error(`The conversation: ${await answer.text()}`)
    let read = readingOf(await answer.json())
    return {
      root: read?.root ?? '',
      task: read?.task ?? '',
      begun: read?.begun ?? '',
      title: read?.title ?? '',
      html: (read?.html ?? '') + waitingWords(read?.waiting ?? []),
      standing: read?.standing ?? '',
      updates: read?.updates,
      aside: read?.aside,
      helper: read?.helper as Conversation['helper'],
      record: read?.record,
      activity: read?.activity,
    }
  }

  let pages = chatPages<Env>({
    conversation: (_env, _space, who, open, asked) =>
      conversation(who, open, asked),
    lists: lists.listingOf,
    standing: () =>
      Promise.resolve({ newcomer: false, alerting: null, declined: false }),
  })

  // The person's lists, where a page asks for them after it is drawn.
  let listed = async (person: string) =>
    listRows(person, eid, (await lists.listsOf({}, person, eid)).lists)

  let listening = (person: string): Listening => ({
    open: (sink, id, query, read, writer) =>
      typeof query == 'string' && listsSpace(query) == eid
        ? void listed(person).then(
          (bundles) => sink({ id, bundles, reset: true }),
          (error) => {
            void host.report?.(error, { tags: { request: 'lists' } })
            sink({ id, refused: refusal(error) })
          },
        )
        : typeof query == 'string' && ours(query) == eid
        ? door.subs.open(sink, id, query, read, writer)
        // What a directory answers on yaks.app, this host has none of.
        : sink({ id, bundles: [], reset: true }),
    close: (sink, id) => door.subs.close(sink, id),
    drop: (sink) => door.subs.drop(sink),
    relay: () => {},
  })
  let live = (req: Request, who: Who) => {
    if (req.headers.get('upgrade')?.toLowerCase() != 'websocket') {
      return refused(426, 'This is a WebSocket.')
    }
    let { socket, response } = upgrade(req)
    let read = door.sees({ person: who.person!, space: eid })
    attach(listening(who.person!), socket, undefined, undefined, read)
    return response
  }

  // A sent file kept as an artifact of this host's, its type read off its
  // first bytes, which is what a model is told it is.
  let keepFile = async (
    name: string,
    type: string,
    sent: Put,
  ): Promise<Kept> => {
    let { sha, size, head, keep, drop } = await stage(host.artifacts, sent)
    try {
      let mime = await contentType(
        head,
        sentType(type, name),
        size <= head.length,
      )
      await keep()
      return { name, mime, key: sha, size }
    } finally {
      await drop()
    }
  }

  // The file a message carried, as the conversation's links name it
  // (`?attachment=<message>&file=<i>`). Every row here is the person's own.
  let attachment = async (url: URL) => {
    let q = url.searchParams, message = q.get('attachment')!
    let file = (await attachedTo(graph, [message])).get(message)
      ?.[Number(q.get('file'))]
    if (!file) return refused(404, 'The requested attachment is missing.')
    let kept = await openedIn(host.artifacts, file.address)
    if (!kept) throw new Error('Attachment is missing: ' + file.name)
    return fileAnswer(
      file,
      { size: kept.size, body: await kept.read() },
      q.has('shown'),
    )
  }

  let sent = async (req: Request, who: Who, url: URL) => {
    let { form, files } = await formSent(req, keepFile)
    let request = String(form.get('request') || crypto.randomUUID())
    let { sending } = wordsSent(form, {
      space,
      url,
      zone: timeZone(req.headers.get(BROWSER_ZONE)),
    })
    let answer = await written(
      who,
      operatorSend(who.person!, sending(request, files)),
      { [KEPT]: '1' },
    )
    if (!answer.ok) return answer
    let [, ...bundles] = await answer.json() as Bundle[]
    if (form.has('draft')) return Response.json({ request, bundles })
    let to = chatPath(slug, request)
    return req.headers.get('accept')?.includes('application/json')
      ? Response.json({ request, to })
      : new Response(null, { status: 303, headers: { location: to } })
  }

  // Each path answered to the person alone. A page of another site is no
  // hand of theirs, whoever's browser it is in.
  let theirs =
    (answer: (req: Request, who: Who, url: URL) => unknown) =>
    async (req: Request): Promise<Response> => {
      let url = new URL(req.url)
      let from = req.headers.get('origin')
      let cross = from &&
        (!URL.canParse(from) || new URL(from).host != url.host)
      let who = cross ? nobody : await asking(req)
      let tab = req.headers.get(TAB_PERSON) ?? url.searchParams.get(TAB_PERSON)
      if (!who.person || tab && tab != who.person) {
        return refused(401, 'This page is its owner’s.')
      }
      return await answer(req, who, url) as Response
    }

  let page = async (_req: Request, who: Who, url: URL) => {
    if (url.searchParams.has('attachment')) return attachment(url)
    let base = chatPath(slug)
    let open = decodeURIComponent(url.pathname.slice(base.length + 1)) || 'new'
    let from = Number(url.searchParams.get('from') ?? NaN)
    return await pages.chatPage(
      envOf(url),
      space,
      who,
      open,
      { name: await named(who.person!) },
      undefined,
      Number.isFinite(from) ? from : undefined,
    )
  }
  let carried = (path: 'query' | 'apply') => async (req: Request, who: Who) =>
    path == 'query' && req.method == 'GET'
      ? ask(who, path + new URL(req.url).search, {})
      : ask(who, path, { method: 'POST', body: await req.text() })

  let at = managePath('operator', slug)
  return [
    { method: 'GET', path: chatPath(slug), handle: theirs(page) },
    { method: 'GET', path: `${chatPath(slug)}/*`, handle: theirs(page) },
    {
      method: 'GET',
      path: manifestPath(slug),
      handle: theirs(() => installing(space)),
    },
    {
      method: 'POST',
      path: at,
      handle: theirs((req, who, url) =>
        url.searchParams.has('turn-timing')
          ? new Response(null, { status: 204 })
          : url.searchParams.has('asks')
          ? choicePressed(lists.answered, req, envOf(url), space, who.person!)
          : url.search
          ? refused(404, 'Not here.')
          : sent(req, who, url)
      ),
    },
    { method: '*', path: `${at}/query`, handle: theirs(carried('query')) },
    { method: 'POST', path: `${at}/apply`, handle: theirs(carried('apply')) },
    { method: 'GET', path: `${at}/ws`, handle: theirs(live) },
    { method: 'GET', path: `${REACH}/ws`, handle: theirs(live) },
    {
      method: 'GET',
      path: `${REACH}/query`,
      handle: theirs(async (req, who, url) => {
        let q = url.searchParams.get('q') ?? ''
        return listsSpace(q) == eid
          ? Response.json(await listed(who.person!))
          : ours(q) == eid
          ? carried('query')(req, who)
          : Response.json([])
      }),
    },
    {
      method: 'POST',
      path: `${REACH}/apply`,
      handle: theirs(async (req, who) => {
        let write = operatorWrite(await req.json())
        return write?.space == eid
          ? written(who, write.bundles)
          : refused(403, 'This host keeps no such row.')
      }),
    },
  ]
}
