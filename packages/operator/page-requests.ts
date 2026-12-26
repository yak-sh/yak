// What an Operator's page asks beyond its own drawing, over what its host lends
// (`RequestsHost`).
import { calls } from './panel-page.ts'
import { type Panelled, wordsSent } from './chat-form.ts'
import { COUNT } from './chat-page.ts'
import { capturedOf, SNAPSHOT, SNAPSHOT_BYTES } from './operator-panel.ts'
import { approvalPress, pressedOf, type Pressing } from './operator-press.ts'
import { confirmedOf, contactConfirm } from './operator-consent.ts'
import { operatorRetry, retryOf } from './operator-retry.ts'
import { operatorStop } from './operator-stop.ts'
import { attachmentAt } from './operator-attachments.ts'
import { browserPart, browserParts } from './operator-timing.ts'
import { fromOurs } from '@yaks/platform/host'
import { recording, recordTurn } from './operator-measure.ts'
import { wordsPage } from '@yaks/ui/parts'
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import { background, caught } from '@yaks/workerd/defects'
import { attachedOf, type File as Kept } from './operator-files.ts'
import { type Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { backTo, chatPath, managePath, upgrading } from '@yaks/platform/routes'
import { aboutPath } from '@yaks/dashboard/side-parts'
import { BROWSER_ZONE, timeZone } from '@yaks/dashboard/local-time'
import { SLUG } from '@yaks/platform/names'
import { attachmentKey } from '@yaks/serving/space-file'
import { parts } from '@yaks/blob/form'
import { capped } from '@yaks/blob/reader'
import { fromChunks, holding } from '@yaks/blob'
import { refuse } from '@yaks/tools/arguments'
import { emptied } from './operator-box.ts'
import { alertsRow, declinedRow, pushRow } from '@yaks/notify/alerts'
import { ModelError } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import { PICTURES, textual } from '@yaks/session/conversation-data'
import { handledIn } from './operator-updates.ts'
import { ASKED, ownTurn } from './operator-arrival.ts'
import { and, eq, stringify, want } from '@yaks/query/core'
import type { Bucket } from '@yaks/blob'
import type { Put } from '@yaks/blob'
import type { Host } from '@yaks/platform/host'
import type { Directory } from '@yaks/platform/directory-client'
import type { Calling } from './operator-calling.ts'
import type { ConversationRead } from './conversation-read.ts'
import type { ListsReads } from './lists-reader.ts'
import type { Sending } from './operator-send.ts'
import type { StoreAnswers } from './store-answer.ts'

/** The settings of a deployment these requests read. */
export type RequestsEnv =
  & Host
  & Parameters<typeof recordTurn>[0]
  & { BLOBS: Pick<Bucket, 'get' | 'head'> }

/** What the host lends an Operator page's requests. */
export type RequestsHost<E> = {
  directory: (env: E) => Directory
  /** the space's Operator store, read and written as `who` */
  query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
  apply: (
    env: E,
    space: Space,
    who: Who,
    bundles: Bundle[],
  ) => Promise<Bundle[]>
  send: (
    env: E,
    space: Space,
    who: Who,
    sending: Sending,
  ) => Promise<Bundle[]>
  /** one of the Operator's tools, called as `who` */
  call: (
    env: E,
    space: Space,
    who: Who,
    to: string,
    args: Record<string, unknown>,
    beside?: Pick<Calling, 'files' | 'talk'>,
  ) => Promise<unknown>
  socket: StoreAnswers<E>['socketTo']
  conversation: ConversationRead<E>
  answered: ListsReads<E>['answered']
  keepFile: (
    env: E,
    space: Space,
    name: string,
    mime: string,
    sent: Put,
  ) => Promise<Kept>
  /** the room of a chat connection the Operator hears in full */
  choose: (
    env: E,
    who: Who,
    space: string,
    connection: string,
    room: string | null,
  ) => Promise<void>
  /** a voice, heard */
  sampled: (
    env: E,
    space: Space,
    voice: string,
    pace?: string,
  ) => Promise<{ bytes: BodyInit; type: string }>
  /** keeps where the person's browser says they are */
  located: (env: E, person: string, req: Request) => Promise<void>
}

/** An Operator page's request answered, or undefined for one that is not. */
export type PageRequests<E> = (
  req: Request,
  env: E,
  space: Space,
  who: Who,
  panel?: Panelled,
) => Promise<Response | undefined>

/** The most bytes of words drawn in place as a page (`wordsPage`), which
 * reads them whole. */
let WORDS = 1024 * 1024

// Where a page's read of its conversation starts (`from`), or what it ends
// before (`before`), and how many entries it reads (`take`).
let sequences = (q: URLSearchParams) => {
  let at = (key: string) =>
    q.has(key) && Number.isFinite(Number(q.get(key)))
      ? { [key]: Number(q.get(key)) }
      : {}
  return {
    ...at('from'),
    ...at('before'),
    ...Number(q.get('take')) > 0 ? { take: Number(q.get('take')) } : {},
  } as { from?: number; before?: number; take?: number }
}

// What the Operator's requests are answered: an attachment, a texts choice,
// a draft, Stop, a request sent, and its conversations read again. A plain
// read of its settings is none of these; it is the dashboard's to draw,
// around `operatorBody`.
export let pageRequests = <E extends RequestsEnv>(
  host: RequestsHost<E>,
): PageRequests<E> =>
async (
  req: globalThis.Request,
  env: E,
  space: Space,
  who: Who,
  panel?: Panelled,
): Promise<Response | undefined> => {
  let arrived = Date.now()
  let url = new URL(req.url)
  let q = url.searchParams
  let at = managePath('operator', space.slug)
  if (q.has('turn-timing') && req.method == 'POST') {
    let empty = new Response(null, { status: 204 })
    if (!env.ERRORS || !who.person || !req.body || !fromOurs(req, env)) {
      return empty
    }
    let body = await holding({ stream: req.body }, 512)
    if (!(body instanceof Uint8Array)) {
      await body.stream.cancel()
      return empty
    }
    let part
    try {
      part = browserPart(JSON.parse(new TextDecoder().decode(body)))
    } catch {
      return empty
    }
    if (!part || !recording(env)) return empty
    // Only of the person's own words in their chat.
    let [row] = await host.query(
      env,
      space,
      who,
      stringify(and(eq('entity.eid', part.turn), ...ASKED.map((c) => want(c)))),
    ) as Bundle[]
    if (ownTurn(row, who.person)) {
      recordTurn(
        env,
        { turn: part.turn, space: space.eid },
        ...browserParts(part),
      )
    }
    return empty
  }
  // A panel reads its conversation and attachments, sends, and calls by
  // voice.
  if (
    panel && !(req.method == 'GET' &&
        (q.has('talk') &&
            [...q.keys()].every((key) =>
              // `data` is a panel's opened before its reads went to the store.
              ['talk', 'data', 'from', 'before', 'take'].includes(key)
            ) ||
          q.has('attachment') &&
            [...q.keys()].every((key) =>
              ['attachment', 'file'].includes(key)
            ) ||
          q.has('voice') &&
            [...q.keys()].every((key) => ['voice', 'rtc'].includes(key))) ||
      req.method == 'POST' && (!q.size || q.size == 1 && q.has('retry')))
  ) return undefined
  // A conversation's address from before the chat app (`?open=`), sent on
  // to its page there.
  if (q.has('open') && (req.method == 'GET' || req.method == 'HEAD')) {
    return new Response(null, {
      status: 301,
      headers: {
        location: new URL(chatPath(space.slug, q.get('open')!), url).href,
      },
    })
  }
  if (q.has('note') && (req.method == 'GET' || req.method == 'HEAD')) {
    let app = q.get('note')!
    return new Response(null, {
      status: 301,
      headers: {
        location: SLUG.test(app)
          ? aboutPath(space.slug, app)
          : chatPath(space.slug),
      },
    })
  }
  // Kept for pages and phones from before 2026-12-24 (W-524). Workers Logs
  // drops query strings, so each use is said here.
  let old = ['talk', 'retry', 'texts', 'approval', 'stop'].find((k) => q.has(k))
  if (old) console.log(`old operator door ?${old}`)
  if (q.has('attachment')) {
    let file = who.person && await attachmentAt(
      (line) => host.query(env, space, who, line),
      who.person,
      q.get('attachment')!,
      Number(q.get('file')),
      !!who.contentApp,
    )
    if (!file) {
      return new Response('The requested attachment is missing.', {
        status: 404,
      })
    }
    // A picture opens in place, as the conversation draws it, and words as
    // plain text; anything else is saved. None is ever read as a page of
    // yaks.app.
    // Words drawn in place (`&shown`) come as a page of their own in the
    // colors of the conversation around them (@yaks/ui `wordsPage`), read
    // whole to be, so only up to `WORDS`; longer ones stream as plain text.
    let key = attachmentKey(space, file.address)
    let shows = PICTURES.includes(file.media_type)
    let reads = textual(file.media_type)
    let framing = reads && q.has('shown') &&
      (await env.BLOBS.head(key) ?? { size: Infinity }).size <= WORDS
    let kept = await env.BLOBS.get(key)
    if (!kept) throw new Error('Operator attachment is missing: ' + file.name)
    return new Response(
      framing ? wordsPage(await new Response(kept.body).text()) : kept.body,
      {
        headers: {
          'content-type': shows
            ? file.media_type
            : framing
            ? 'text/html; charset=utf-8'
            : reads
            ? 'text/plain; charset=utf-8'
            : 'application/octet-stream',
          'content-disposition': `${
            shows || reads ? 'inline' : 'attachment'
          }; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'x-content-type-options': 'nosniff',
          'content-security-policy': framing
            ? "sandbox; default-src 'none'; style-src 'unsafe-inline'"
            : "sandbox; default-src 'none'",
          'cache-control': 'private, no-store',
        },
      },
    )
  }
  // A number a contact card in the chat agrees to texts at
  // (@yaks/operator/operator-contacts); the settings page writes its own through the
  // page graph (@yaks/operator/operator-settings).
  if (q.has('texts') && req.method == 'POST') {
    let form = await req.formData()
    if (!form.has('contact')) {
      return Response.json({ message: 'Not found' }, { status: 404 })
    }
    // A page's opened before the card's form went to the store.
    let standing = confirmedOf(
      await host.apply(env, space, who, [
        contactConfirm({
          contact: String(form.get('contact')),
          number: String(form.get('number') ?? ''),
          agreed: form.get('agreed') == 'yes',
          code: String(form.get('code') ?? '').trim(),
        }),
      ]),
    )
    return 'refused' in standing
      ? Response.json({ message: standing.refused }, { status: 400 })
      : Response.json(standing)
  }
  // A choice pressed beside a row of their lists (operator-lists.ts), sent on as
  // their own answer; the page it was pressed on is drawn again without it.
  if (q.has('asks') && req.method == 'POST') {
    let form = await req.formData()
    let said = (k: string) => String(form.get(k) ?? '')
    try {
      await host.answered(
        env,
        who.person ?? '',
        space.eid,
        said('server'),
        said('ask'),
        said('choice'),
      )
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      return new Response(`Your answer could not be saved: ${e.message}`, {
        status: 409,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    }
    return new Response(null, {
      status: 303,
      headers: {
        location: backTo(env, said('back'), chatPath(space.slug)),
      },
    })
  }
  if (q.has('alerts') && req.method == 'POST') {
    let form = await req.formData()
    try {
      let person = who.person ?? ''
      let dir = host.directory(env)
      // Not now, said to alerts offered in the conversation.
      if (form.has('declined')) {
        await dir.apply({
          entities: [declinedRow(person, new Date().toISOString())],
        }, vouched(who))
        return Response.json({ declined: await dir.alertsDeclined(person) })
      }
      await dir.apply({
        entities: [alertsRow(person, String(form.get('channel') ?? ''))],
      }, vouched(who))
      return Response.json({ channel: await dir.alerts(person) })
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      return Response.json({ message: e.message }, { status: 400 })
    }
  }
  // A browser the person allowed notifications on, as its
  // `pushManager.subscribe` gave it.
  if (q.has('push') && req.method == 'POST') {
    try {
      let person = who.person ?? ''
      let dir = host.directory(env)
      await dir.apply({
        entities: [pushRow(person, await req.json().catch(() => null))],
      }, vouched(who))
      return Response.json({ browsers: (await dir.pushes(person)).length })
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      return Response.json({ message: e.message }, { status: 400 })
    }
  }
  // Of the rows this device still shows notifications of, those the person
  // read or answered since, which it takes away (alerts-browser.ts).
  if (q.has('handled') && req.method == 'POST') {
    let tags = await req.json().catch(() => null)
    if (!Array.isArray(tags)) {
      return Response.json({ message: 'Send the tags shown.' }, {
        status: 400,
      })
    }
    return Response.json({
      handled: who.person
        ? await handledIn(
          (line) => host.query(env, space, who, line),
          who.person,
          tags,
        )
        : [],
    })
  }
  // The room of a chat server the Operator hears in full, chosen by the
  // space's owner on its chat card (@yaks/chat/ui `ChatCard`), and the page drawn again.
  if (q.has('chat') && req.method == 'POST') {
    let form = await req.formData()
    try {
      if (who.role != 'owner') {
        throw refuse(
          'forbidden',
          'Only the space owner can change the channel settings.',
        )
      }
      await host.choose(
        env,
        who,
        space.eid,
        String(form.get('connection') ?? ''),
        String(form.get('room') ?? '') || null,
      )
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      return new Response(
        `The channel settings could not be saved: ${e.message}`,
        {
          status: 400,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        },
      )
    }
    return new Response(null, { status: 303, headers: { location: at } })
  }
  if (q.has('sample') && req.method == 'GET') {
    try {
      let pace = q.get('pace') ?? undefined
      let { bytes, type } = await host.sampled(
        env,
        space,
        q.get('sample')!,
        pace,
      )
      return new Response(bytes, {
        headers: {
          'content-type': type,
          'cache-control': 'private, max-age=86400',
        },
      })
    } catch (e) {
      if (e instanceof CallError) {
        return Response.json({ message: e.message }, { status: 400 })
      }
      if (e instanceof ModelError) {
        return Response.json({ message: e.message }, {
          status: e.code == 'limit' ? 402 : 503,
        })
      }
      throw e
    }
  }
  if (q.has('voice')) {
    if (req.method != 'GET' || !upgrading(req)) {
      return new Response('This is the Operator’s voice WebSocket.', {
        status: 426,
      })
    }
    if (req.headers.get('origin') != url.origin || !calls(who)) {
      return new Response(null, { status: 403 })
    }
    // An app's panel calls about its app, which its ticket names.
    if (panel?.app) q.set('app', panel.app)
    return host.socket(env, space, req, who, '/operator/voice?' + q, {
      'x-yak-kernel': '1',
    })
  }
  // Approve or Decline on an approval's card
  // (@yaks/operator/operator-approval-card `approvalCard`), pressed by whoever
  // is signed in.
  if (q.has('approval') && req.method == 'POST') {
    // A page's opened before the press went to the store.
    return Response.json(pressedOf(
      await host.apply(env, space, who, [
        approvalPress(await req.json() as Pressing),
      ]),
    ))
  }
  if (q.has('retry') && req.method == 'POST') {
    let { request } = await req.json() as { request?: string }
    // The iOS shell's, and a page's opened before Retry went to the store.
    return Response.json(retryOf(
      await host.apply(env, space, who, [
        operatorRetry(request ?? '', { chat: true }),
      ]),
    ))
  }
  if (q.has('stop') && req.method == 'POST') {
    let { task } = await req.json() as { task?: string }
    // A page opened before Stop went to the store's own door.
    let [row] = await host.apply(env, space, who, [operatorStop(task ?? '')])
    return Response.json({
      task,
      session: row.entity.eid,
      stopped: !!row.stop,
    })
  }
  if (req.method == 'POST') {
    let form = new FormData()
    let files: Kept[] = [], empty: string[] = []
    let snapshot: Uint8Array | undefined
    let stamp = Date.now(), stages: string[] = []
    let stage = (name: string) => {
      let now = Date.now()
      stages.push(`${name};dur=${now - stamp}`)
      stamp = now
    }
    for await (let part of parts(req)) {
      if (
        panel && part.name == 'page_snapshot' && part.filename &&
        part.type == 'image/jpeg'
      ) {
        snapshot = await capped(
          part.body,
          SNAPSHOT_BYTES,
          () => refuse('arguments', 'The page snapshot is too large.'),
        )
        continue
      }
      if (part.filename && files.length == COUNT) {
        throw refuse('arguments', `Send up to ${COUNT} files at a time.`)
      }
      if (part.name == 'file' && part.filename) {
        let bytes = await holding({ stream: fromChunks(part.body) }, 0)
        if (bytes instanceof Uint8Array && !bytes.length) {
          empty.push(part.filename)
          continue
        }
        // A file's bytes stream from the request, so it is kept before the
        // next part is read.
        files.push(
          await host.keepFile(
            env,
            space,
            part.filename,
            part.type || 'application/octet-stream',
            bytes,
          ),
        )
      } else if (!part.filename) {
        let bytes = await capped(
          part.body,
          1024 * 1024,
          () => refuse('arguments', 'The message is too long.'),
        )
        form.set(part.name, new TextDecoder().decode(bytes))
      }
    }
    stage('read')
    // The page's box never holds an empty file; a form sent where no script
    // runs can, and one with nothing else to send is told which it was.
    if (
      empty.length && !files.length && !form.has('connect_domain') &&
      !String(form.get('say') ?? '').trim()
    ) {
      throw refuse(
        'arguments',
        `${emptied(empty)} Say what you want done or attach another document.`,
      )
    }
    let request = String(form.get('request') || crypto.randomUUID())
    // Words for the agent on the person's own machine (provider `machine`,
    // each turn handed to it whole), with the files kept for them: the first
    // begins their conversation, and the rest carry it on
    // (@yaks/operator/operator-conversations `converse`).
    if (form.get('to') == 'machine') {
      let session = String(form.get('session') ?? '')
      let say = String(form.get('say') ?? '')
      if (files.length && !say.trim()) {
        return Response.json(
          { message: 'Write a few words to go with the files.' },
          { status: 400 },
        )
      }
      try {
        return Response.json(
          await host.call(
            env,
            space,
            who,
            session ? 'conversation_send' : 'conversation_start',
            {
              provider: 'machine',
              model: String(form.get('model') ?? ''),
              request,
              ...session ? { session, text: say } : { prompt: say },
            },
            { files: files.map(attachedOf) },
          ),
        )
      } catch (e) {
        if (!(e instanceof CallError)) throw e
        return Response.json({ message: e.message }, { status: 400 })
      }
    }
    // The browser's clock rides with the words, and the directory keeps it
    // beside the answer, never before it (located.ts `connected`).
    let { app, attached, sending } = wordsSent(form, {
      space,
      url,
      zone: timeZone(req.headers.get(BROWSER_ZONE)),
      panel,
    })
    let thread = panel ? '' : String(form.get('thread') ?? '')
    // The picture the page took of itself rides last, marked as the page it
    // shows, apart from the files the person chose (operator-files.ts `File`).
    if (snapshot?.length && attached && attached.screenshot) {
      files.push({
        ...await host.keepFile(
          env,
          space,
          SNAPSHOT,
          'image/jpeg',
          snapshot,
        ),
        captured: capturedOf(attached, app),
      })
      stage('picture')
    }
    // Whichever page it is sent from, it goes to the person's conversation.
    let sent = Date.now()
    let [, ...spent] = await host.send(
      env,
      space,
      who,
      sending(request, files),
    )
    recordTurn(env, { turn: request, space: space.eid }, {
      phase: 'edge intake',
      at: arrived,
      ms: sent - arrived,
      stages: stages.join(', '),
    }, {
      phase: 'store round trip',
      at: sent,
      ms: Date.now() - sent,
    })
    let person = who.person
    if (person) {
      background(
        host.located(env, person, req).catch((e) =>
          caught(e, { request: 'operator located' })
        ),
      )
    }
    if (panel || form.has('draft')) {
      return Response.json({
        request,
        ...form.has('draft') ? { bundles: spent } : {},
      })
    }
    let to = thread && SLUG.test(app)
      ? aboutPath(space.slug, app, request)
      : chatPath(space.slug, request)
    if (req.headers.get('accept')?.includes('application/json')) {
      return Response.json({ request, to })
    }
    return new Response(null, {
      status: 303,
      headers: { location: to },
    })
  }
  let appChat = !panel && SLUG.test(q.get('app') ?? '') ? q.get('app') : null
  // One conversation read again from where its page's reads start, or its
  // lines before those the page holds.
  if (q.has('talk')) {
    let open = panel ? '' : q.get('talk')!
    let talked = await host.conversation(env, space, who, open, {
      lines: q.has('lines'),
      ...appChat ? { app: appChat } : {},
      ...sequences(q),
    })
    if (!talked.title && !panel) {
      return Response.json({
        message: 'The requested conversation is missing.',
      }, {
        status: 404,
      })
    }
    // Who reads it, the space it is with, and where their draft for it is
    // kept (@yaks/draft), as the page's own box types it (`talkPage`), so a
    // box drawn elsewhere (the iOS shell's) follows the same conversation in
    // its page graph and types the same draft.
    return Response.json({
      title: talked.title,
      task: talked.task,
      ...who.person && !panel
        ? {
          person: who.person,
          space: space.eid,
          place: 'operator:' + (talked.begun || open),
        }
        : {},
      html: talked.html,
      ...talked.lines ? { lines: talked.lines, now: talked.now } : {},
      standing: talked.standing,
      ...talked.aside ? { aside: talked.aside } : {},
    }, { headers: { 'cache-control': 'private, no-store' } })
  }
}
