import {
  askingAt,
  chatPages,
  COUNT,
  openingParts,
  pushKey,
} from '@yaks/operator/chat-page'
import {
  allAt,
  besides,
  dashboardAt,
  dashboardOn,
  html,
  iconCount,
  ownSpace,
  talkPage,
  updatesFor,
} from '@yaks/operator/talk-page'
import type { Beside } from '@yaks/operator/talk-side'
import {
  capturedOf,
  pageContext,
  PANEL,
  PANEL_MESSAGE,
  type PanelProblem,
  SNAPSHOT,
  SNAPSHOT_BYTES,
} from '@yaks/operator/operator-panel'
import {
  panelProblem,
  panelStyles,
  panelView,
} from '@yaks/operator/operator-panel-view'
import {
  approvalPress,
  pressedOf,
  type Pressing,
} from '@yaks/operator/operator-press'
import { confirmedOf, contactConfirm } from '@yaks/operator/operator-consent'
import { operatorRetry, retryOf } from '@yaks/operator/operator-retry'
import { operatorStop } from '@yaks/operator/operator-stop'
import { attachmentAt } from '@yaks/operator/operator-attachments'
import { browserPart, browserParts } from '@yaks/operator/operator-timing'
import { replyReference } from '@yaks/operator/operator-source'
import { fromOurs } from '@yaks/platform/host'
import { recording, recordTurn } from '@yaks/operator/operator-measure'
import type { Progress } from '@yaks/effects/progress'
import { intakeProgress } from '@yaks/operator/operator-replies'
import { VoiceControls } from '@yaks/operator/operator-voice-view'
import { writes } from '@yaks/member'
import { Notice, Transcript } from '@yaks/ui/parts'
import { wordsPage } from '@yaks/ui/parts'
import type { Bundle } from '@yaks/graph'
import {
  buildPosition,
  type BuildSlot,
  buildWait,
} from '@yaks/directory/build-queue'
import { createElement as h, Fragment } from 'react'
import { Stack } from '@yaks/ui/parts'
import type { Env } from './env.ts'
import {
  type Directory,
  directoryOf,
  url as appUrl,
  walkTo,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { chatRows } from './connections.ts'
import { reachOf } from '@yaks/operator/operator-beyond'
import { background, caught } from '@yaks/workerd/defects'
import { attachedOf, type File as Kept } from '@yaks/operator/operator-files'
import { reached } from '@yaks/workerd/hops'
import {
  builderOf,
  carried,
  seated,
  settingsAt,
  storeApply,
  storeCall,
  storeQuery,
  storeReading,
  storeSend,
} from './build-door.ts'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import {
  backTo,
  chatPath,
  logoPath,
  MANAGE,
  managePath,
  type StoreDoor,
  talkPath,
  upgrading,
  versionPath,
} from '@yaks/platform/routes'
import { run } from './pages.ts'
import { script, shell } from '@yaks/site/document'
import { esc } from '@yaks/html/escape'
import { asset } from '@yaks/platform/site-assets'
import { chatPreloads } from '@yaks/site/sheets'
import { aboutPath } from '@yaks/dashboard/side-parts'
import { choice } from '@yaks/dashboard/side-parts'
import { url } from '@yaks/platform/host'
import { BROWSER_ZONE, timeZone } from '@yaks/dashboard/local-time'
import { platformSpace, SLUG } from '@yaks/platform/names'
import { connectAsk } from '@yaks/domains/settings'
import { OPERATOR_CONTEXT_LIMIT } from '@yaks/operator/operator-door'
import type { Request as Intake } from '@yaks/operator/operator-receive'
import { type Clock, clock } from '@yaks/workerd/timing'
import { attachmentKey } from '@yaks/serving/space-file'
import { mailFrom, subdomainMail } from '@yaks/platform/host'
import { parts } from '@yaks/blob/form'
import { capped } from '@yaks/blob/reader'
import { fromChunks, holding } from '@yaks/blob'
import { refuse } from '@yaks/tools/arguments'
import { Ask, emptied } from '@yaks/operator/operator-box'
import {
  alertingOf,
  settingsOf,
  settingsRow,
  textingOf,
} from '@yaks/operator/operator-settings'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import type { OperatorView } from '@yaks/operator/operator-settings-view'
import {
  ACCOUNT,
  accountOf,
  FRIENDS,
  friendsOf,
} from '@yaks/dashboard/account-rows'
import {
  DAY_WAIT,
  dayLine,
  daySlot,
  friendsLine,
  type Said,
} from '@yaks/dashboard/updates-day'
import { dayOf } from '@yaks/dashboard/visit-counts'
import { within } from '@yaks/fp'
import { visitDayRows } from './views.ts'
import { drawnRows } from '@yaks/dashboard/page-graph'
import {
  matchesOf,
  matchesPage as matchesLine,
  matchesRow,
} from '@yaks/operator/operator-matches'
import {
  matchesAt,
  matchesSearch,
  type MatchesView,
  matchesView,
} from '@yaks/operator/operator-matches-view'
import {
  versionTitle,
  type VersionView,
  versionView,
} from '@yaks/release/version-view'
import { personRows } from './side.ts'
import { choicesFor } from './operator-settings.ts'
import { alertsRow, declinedRow, pushRow } from '@yaks/notify/alerts'
import { ModelError } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import { paneOf } from '@yaks/operator/operator-view'
import type { HelperPage } from '@yaks/operator/operator-host'
import { outcomeOf } from '@yaks/operator/operator-root'
import { inputOf } from '@yaks/session/intake'
import {
  framed,
  input,
  intakeStopped,
  type Line,
  row,
} from '@yaks/operator/operator-draw'
import { reply, trouble } from '@yaks/session/conversation'
import { PICTURES, textual } from '@yaks/session/conversation-data'
import { phoneAddress } from './phones.ts'
import { updatesDesk } from './updates.ts'
import {
  ALL,
  archiveRead,
  type Seat as SeatOf,
  updatesAcross,
  updatesDrawn,
  updatesOf,
} from '@yaks/dashboard/updates-across'
import { answered, listingOf, mentionsOf } from './operator-lists.ts'
import { handledIn } from '@yaks/operator/operator-updates'
import { type UpdateCounts } from '@yaks/dashboard/offer-rows'
import {
  agentWork,
  operatorFixes,
  suggestions,
} from '@yaks/dashboard/dashboard'
import {
  dashboardActivity,
  dashboardOf,
  dashboardOpening,
  dashboardSuggestions,
} from '@yaks/dashboard/dashboard-view'
import { offerRows } from '@yaks/dashboard/offer-rows'
import { type UpdateFilter, updateRows } from '@yaks/dashboard/update-rows'
import { type Apps, updatesAt } from '@yaks/dashboard/updates-view'
import {
  allUpdatesCards,
  allUpdatesPage as allUpdatesColumn,
  archiveUnavailable,
  updatesPage as updatesColumn,
} from '@yaks/dashboard/updates-page'
import { ASKED, askedOf, ownTurn } from '@yaks/operator/operator-arrival'
import { and, eq, stringify, want } from '@yaks/query/core'

// What this page draws, as markup: the edge where its parts become text.
/** The most bytes of words drawn in place as a page (`wordsPage`), which
 * reads them whole. */
let WORDS = 1024 * 1024

/** A request no session has taken yet, as its conversation draws it, with
 * the lines a settled one is drawn with: what was asked with the files sent
 * with it, under the id its line will have once taken, and what became of it
 * in plain words, never the error. */
export let conversation = (rows: Bundle[], now = Date.now()) =>
  html(rows.map((asked) => {
    let request = askedOf(asked) as Intake
    let doc = asked.doc as { title?: string; body?: string }
    let answer = asked.operator_answer as { text?: string } | undefined
    let status = asked.progress as Progress | undefined
    let failed = asked.failed ?? asked.bounced ??
      (status?.state == 'failed' ? {} : undefined)
    let files = request.files ??
      (asked.sent as Pick<Intake, 'files'> | undefined)?.files ?? []
    let id = inputOf(asked.entity.eid)
    let words: Bundle = {
      entity: { eid: id },
      content: { body: doc.body ?? '' },
      created: asked.created,
    }
    let sent = files.length ? { message: asked.entity.eid, files } : undefined
    let kept = intakeProgress({ state: 'failed' }).message
    let unsent =
      'The Operator’s answer could not be delivered. A copy is saved in the conversation.'
    let slot = status?.state == 'retrying'
      ? undefined
      : asked.build_slot as BuildSlot | undefined
    let saved = slot
      ? buildWait(buildPosition(slot, now))
      : status?.message ?? intakeProgress({}).message
    let [node, text] = asked.failed && answer?.text
      ? asked.refusal ? [trouble(answer.text), answer.text] : [
        request.channel == 'chat'
          ? intakeStopped(kept, asked.entity.eid)
          : trouble(kept),
        kept,
      ]
      : answer?.text
      ? [
        h(
          Fragment,
          null,
          reply(answer.text),
          failed ? trouble(unsent) : null,
        ),
        answer.text,
      ]
      : failed
      ? [trouble(kept), kept]
      : [
        h(
          Notice,
          {},
          slot
            ? h('span', {
              'data-build-at': slot.at,
              'data-build-interval': slot.interval,
            }, saved)
            : saved,
        ),
        saved,
      ]
    let lines: Line[] = [
      {
        id,
        uses: [id],
        node: input(words, doc.body ?? '', sent),
        is: 'theirs',
      },
      { id: outcomeOf(asked.entity.eid), uses: [id], node, text },
    ]
    return h(
      Transcript,
      { 'data-pending': answer || failed ? undefined : '' },
      h(
        Transcript.Lines,
        { 'data-rows': '' },
        lines.map((l) => row(framed(l, [words]))),
      ),
    )
  }))

// What an app's page gave for the corner's note (`?about=`, public/edit.js):
// a JSON object within the Operator's context limit, or
// none.
let aboutOf = (said: string | null) => {
  if (!said || said.length > OPERATOR_CONTEXT_LIMIT) return undefined
  try {
    let about = JSON.parse(said)
    return about && typeof about == 'object' && !Array.isArray(about)
      ? about as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

// What the Operator's requests are answered: an attachment, a texts choice,
// a draft, Stop, a request sent, and its conversations read again. A plain
// read of its settings is none of these; it is the dashboard's to draw,
// around `operatorBody`.
/** A panel's frame the request comes from: the app whose thread it shows,
 * none for the person's whole conversation, and the origin its parent is on,
 * whose pages ride with its messages, or any web page's for a parent that
 * is a browser extension (`lent`). */
export type Panelled = { app?: string; origin: string; lent?: true }

/** Whether `who` may call the Operator by voice: a signed-in writer of the
 * space, not a guest's or a visit's. */
let calls = (who: Who) =>
  !!who.person && writes(who.role) && !who.guest && !who.visit

export let operatorAnswer = async (
  req: globalThis.Request,
  env: Env,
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
    let [row] = await storeQuery(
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
      (line) => storeQuery(env, space, who, line),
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
      await storeApply(env, space, who, [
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
      await answered(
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
      let dir = directoryOf(env.STORE)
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
      let dir = directoryOf(env.STORE)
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
          (line) => storeQuery(env, space, who, line),
          who.person,
          tags,
        )
        : [],
    })
  }
  // The room of a chat server the Operator hears in full, chosen by the
  // space's owner on its chat card (`chatCard`), and the page drawn again.
  if (q.has('chat') && req.method == 'POST') {
    let form = await req.formData()
    try {
      if (who.role != 'owner') {
        throw refuse(
          'forbidden',
          'Only the space owner can change the channel settings.',
        )
      }
      let { choose } = await import('./chat.ts')
      await choose(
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
      let { sampled } = await import('./speech.ts')
      let pace = q.get('pace') ?? undefined
      let { bytes, type } = await sampled(env, space, q.get('sample')!, pace)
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
    return socketTo(env, space, req, who, '/operator/voice?' + q, {
      'x-yak-kernel': '1',
    })
  }
  // Approve or Decline on an approval's card
  // (@yaks/operator/operator-approval-card `approvalCard`), pressed by whoever
  // is signed in.
  if (q.has('approval') && req.method == 'POST') {
    // A page's opened before the press went to the store.
    return Response.json(pressedOf(
      await storeApply(env, space, who, [
        approvalPress(await req.json() as Pressing),
      ]),
    ))
  }
  if (q.has('retry') && req.method == 'POST') {
    let { request } = await req.json() as { request?: string }
    // The iOS shell's, and a page's opened before Retry went to the store.
    return Response.json(retryOf(
      await storeApply(env, space, who, [
        operatorRetry(request ?? '', { chat: true }),
      ]),
    ))
  }
  if (q.has('stop') && req.method == 'POST') {
    let { task } = await req.json() as { task?: string }
    // A page opened before Stop went to the store's own door.
    let [row] = await storeApply(env, space, who, [operatorStop(task ?? '')])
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
          await (await import('./channels-host.ts')).keepFile(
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
          await storeCall(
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
    // The app open beside the chat, which the words are about, and the page
    // of yaks.app they were written on, which its box names (operator-box.ts `Ask`).
    let app = panel ? panel.app ?? '' : String(form.get('app') ?? '')
    let thread = panel ? '' : String(form.get('thread') ?? '')
    // The tab of that app in front of them (operator-view.ts `paneOf`).
    let pane = paneOf(
      String(form.get('made') ?? ''),
      String(form.get('preview') ?? ''),
    )
    let given = aboutOf(String(form.get('context') ?? ''))
    let said = String(form.get('page') ?? '')
    let attached = panel &&
      pageContext({ ...given, page: said }, panel.lent ? null : panel.origin)
    // The picture the page took of itself rides last, marked as the page it
    // shows, apart from the files the person chose (operator-files.ts `File`).
    if (snapshot?.length && attached && attached.screenshot) {
      files.push({
        ...await (await import('./channels-host.ts')).keepFile(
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
    let context = panel
      ? attached && Object.fromEntries(
        Object.entries(attached).filter(([name]) => name != 'page'),
      )
      : given
    let page = new URL(
      panel
        ? attached && attached.page ||
          (app ? aboutPath(space.slug, app) : chatPath(space.slug))
        : said.startsWith(MANAGE + '/') || context && /^https:\/\//.test(said)
        ? said
        : chatPath(space.slug),
      url,
    )
    // The browser's clock rides with the words, so even the first turn
    // answering them has it, and the directory keeps it beside the answer,
    // never before it (located.ts `connected`).
    let zone = timeZone(req.headers.get(BROWSER_ZONE))
    // Whichever page it is sent from, it goes to the person's conversation.
    let sent = Date.now()
    let [, ...spent] = await storeSend(env, space, who, {
      id: request,
      // A domain typed on Domains is the person's request to connect it
      // (@yaks/domains/pages `CONNECT`).
      say: form.has('connect_domain')
        ? connectAsk(String(form.get('connect_domain')), platformSpace(space))
        : String(form.get('say') ?? ''),
      request: {
        channel: 'chat',
        page: page.href,
        ...thread ? { resume: thread } : {},
        ...SLUG.test(app) ? { app, ...pane ? { pane } : {} } : {},
        ...context ? { context } : {},
        ...zone ? { zone } : {},
        // Sent from the New app screen (desk-pages.ts `asking`).
        ...form.has('new_app') ? { new_app: true } : {},
      },
      files: files.map(attachedOf),
      replyTo: replyReference(String(form.get('replyTo') ?? '')),
      ...(form.has('draft')
        ? { draft: JSON.parse(String(form.get('draft'))) }
        : {}),
    })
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
        import('./located.ts').then(({ connected }) =>
          connected(env, person, req)
        ).catch((e) => caught(e, { request: 'operator located' })),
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
    let talked = await conversationOf(env, space, who, open, {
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

// A socket, carried to the Builder object with the kernel's vouch on it and
// nothing of the client's (build.ts `joining`, the same way): no header of
// ours, and of its subprotocols only the platform's, never the token it bore.
let socketTo = (
  env: Env,
  space: Space,
  req: globalThis.Request,
  who: Who,
  path: string,
  marks: Record<string, string> = {},
) =>
  builderOf(env, space.eid)(() => {
    let out = carried(`https://builder${path}`, req)
    out.headers.delete('authorization')
    if (protocolled(req)) out.headers.set('sec-websocket-protocol', PROTOCOL)
    else out.headers.delete('sec-websocket-protocol')
    for (let [h, v] of Object.entries({ ...seated(space, who), ...marks })) {
      out.headers.set(h, v)
    }
    return out
  })

/**
 * A door of the space's Operator store as @yaks/api answers it, `/apply`,
 * `/query` or `/ws` under the Operator's path, asked by its page as `who`:
 * carried to the space's object with the kernel's vouch on it, as a socket is
 * (`socketTo`), where the store reads to them only what is theirs
 * (operator-api.ts). A write is read whole first, so the door can send it
 * again across a reset. An object still on the code before these doors
 * answers them as missing for a moment after a deploy, which is said as a
 * wait to ask again. `marks` are the kernel's own words on the request, and
 * `/vocab` is what the admin's inspector reads the store with (admin.ts).
 */
export let storeAnswer = async (
  req: globalThis.Request,
  env: Env,
  space: Space,
  who: Who,
  door: StoreDoor | 'vocab',
  marks: Record<string, string> = {},
): Promise<Response> => {
  let path = '/api/' + door + new URL(req.url).search
  if (door == 'ws') {
    return upgrading(req)
      ? socketTo(env, space, req, who, path, marks)
      : new Response("This is the Operator store's WebSocket.", {
        status: 426,
      })
  }
  let body = req.method == 'POST' ? await req.text() : undefined
  let answer = await builderOf(env, space.eid)(() => {
    let { method, headers } = req
    let out = carried(
      `https://builder${path}`,
      new Request(req.url, { method, headers, body }),
    )
    for (let [h, v] of Object.entries({ ...seated(space, who), ...marks })) {
      out.headers.set(h, v)
    }
    return out
  })
  if (answer.status != 404) {
    let kept = new Response(answer.body, answer)
    kept.headers.set('cache-control', 'private, no-store')
    return kept
  }
  await answer.body?.cancel()
  return Response.json({
    error: 'Unavailable',
    message: 'Your Operator is starting on new code. Ask again in a moment.',
  }, { status: 503, headers: { 'retry-after': '5' } })
}

/** One conversation, opened by its task or a request: its sessions as they
 * ran (operator-view.ts `talk`), or the request alone while no session has
 * taken it. `everyone` reads any person's, for the platform's admin, each
 * titled by whose it is, `opens` is where its helpers' conversations open,
 * by their id (the chat app's unless the admin's), `lines` answers its lines
 * as data, and `updates` the person's Updates beside it, in the same
 * request. `from` keeps entries past the initial page's oldest sequence,
 * `before` reads the entries before that sequence instead, the earlier lines
 * a page asks for, and `take` is how many entries it reads. An id in
 * its words opens where the reader's own server says (`mentions`, read from
 * their servers unless the caller has them). */
export let conversationOf = async (
  env: Env,
  space: Space,
  who: Who,
  open: string,
  {
    everyone = false,
    opens,
    lines: drawing = false,
    updates = false,
    activity = false,
    from,
    before,
    mentions,
    take,
    app,
  }: {
    everyone?: boolean
    opens?: string
    lines?: boolean
    updates?: boolean
    activity?: boolean
    from?: number
    before?: number
    mentions?: string | null
    take?: number
    app?: string
  } = {},
) => {
  let none = {
    root: '',
    task: '',
    begun: '',
    title: '',
    html: '',
    lines: null,
    now: '',
    standing: '',
  }
  // Counted apart where no conversation answered them.
  let news = async (read?: UpdateCounts) => {
    if (!updates || read) return read
    let all = await updatesOf(updatesDesk(env), space, who)
    return {
      waiting: all.waiting,
      needs: all.updates.filter((u) => u.needs).length,
    }
  }
  if (open == 'new') return { ...none, updates: await news() }
  let opening = mentions === undefined && who.person
    ? await mentionsOf(env, who.person, space.eid)
    : mentions
  let read = {
    ...none,
    waiting: [] as Bundle[],
    ...await storeReading(env, space, who, {
      open,
      everyone,
      opens,
      lines: drawing,
      updates,
      activity,
      from,
      before,
      mentions: opening ?? undefined,
      take,
      app,
    }),
  }
  return {
    updates: await news(read.updates),
    root: read.root,
    task: read.task,
    begun: read.begun,
    title: read.title,
    html: read.html + conversation(read.waiting),
    lines: read.lines,
    now: read.now,
    standing: read.standing,
    aside: read.aside,
    helper: read.helper as HelperPage | undefined,
    record: read.record,
    activity: read.activity,
  }
}

// The Operator's settings, which the dashboard draws beside its side like
// every other page (pages.ts `desk`), drawn from the rows the browser draws
// it again from (@yaks/operator/operator-settings-view), which the page
// carries for its first paint (`data-view`). The normal dashboard leaves
// the space's persona to the browser's page graph so a paused Builder
// cannot hold the directory-backed preferences. The full page serves
// the same controls to a browser without scripts.
export let operatorBody = async (
  env: Env,
  seen: Space,
  who: Who,
  dir = directoryOf(env.STORE),
  full = true,
  languages: string[] = [],
) => {
  let at = managePath('operator', seen.slug)
  let person = who.person ?? ''
  let [
    { operatorSettingsView },
    settings,
    { pa, beyond },
    phone,
    platform,
    alerting,
    texting,
    account,
    chats,
  ] = await Promise.all([
    import('@yaks/operator/operator-settings-view'),
    full ? settingsAt(env, seen, who) : undefined,
    reachOf(dir, walkTo(seen.slug, seen.eid), person),
    phoneAddress(env, seen.sender),
    phoneAddress(env),
    personRows(dir, person, ALERTING, env),
    personRows(dir, person, TEXTING, env),
    personRows(dir, person, ACCOUNT, env),
    // A chat platform that cannot be offered leaves the rest of the page.
    who.role == 'owner'
      ? Promise.all([
        import('./chat.ts'),
        chatRows(dir, walkTo(seen.slug, seen.eid)),
      ]).then(([c, rows]) => c.offers(env, seen.eid, rows)).catch(
        (e) => {
          caught(e, { request: 'operator settings chat' })
          return []
        },
      )
      : Promise.resolve([]),
  ])
  let space = settings ?? seen
  let rows = [
    ...settings
      ? [settingsRow(space.eid, await choicesFor(env, settings))]
      : [],
    ...alerting,
    ...texting,
    ...account,
  ]
  let view: OperatorView = {
    person,
    space: { eid: space.eid, slug: space.slug },
    at,
    languages,
    connections: managePath('connections', seen.slug),
    operator: space.operator,
    pa,
    beyond: beyond.map((r) => ({
      slug: r.space.slug,
      title: r.space.title,
      role: r.role,
    })),
    address: mailFrom(space.slug, null, env),
    sub: subdomainMail(env, space),
    from: phone?.number,
    call: platform?.calling ? platform.number : undefined,
    key: pushKey(env),
    chats: chats.map(({ platform, bot, user, kept, servers }) => ({
      platform: {
        name: platform.name,
        title: platform.title,
        place: platform.place,
        followsReplies: platform.followsReplies,
      },
      bot: { name: bot.name, testing: bot.testing },
      ...user ? { user: { name: user.name, testing: user.testing } } : {},
      kept,
      servers: servers.map((s) => ({
        ...s,
        rooms: s.rooms?.map(({ id, eid, name }) => ({ id, eid, name })) ??
          s.rooms,
      })),
    })),
  }
  return html(
    h(
      Stack,
      {
        'data-view': 'operator-settings',
        'data-operator-view': JSON.stringify(view),
      },
      operatorSettingsView(view, {
        settings: settingsOf(rows),
        alerting: alertingOf(rows)!,
        texting: textingOf(rows),
        email: accountOf(rows)?.email || null,
      }),
      h('script', {
        type: 'application/json',
        'data-page-graph': '',
        dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
      }),
    ),
  )
}

/** A frame restored from history can have lost its scrubbed ticket. Its
 * parent can start it again using the app's browser session. */
export let panelProblemPage = (env: Env, why: PanelProblem): Response =>
  shell(
    env,
    'Operator chat',
    null,
    200,
    html(panelProblem(why == 'restore' ? 'connect' : why)) +
      `<script type="module">
import { layer } from ${script(asset(env, '_overlays.js'))}
const name = ${script(PANEL_MESSAGE)}
const why = ${script(why)}
const post = (type) => parent.postMessage({ name, type }, '*')
document.querySelector('[data-panel-retry]').onclick = () => post(why == 'signin' || why == 'signedout' ? 'signin' : 'renew')
// The page is a layer over its parent's: Escape asks the parent to close it.
layer(document.documentElement, () => post('escape'), { opener: null, shown: () => true })
addEventListener('message', (event) => {
  if (event.source != parent || event.data?.name != name || event.data.type != 'view') return
  const link = document.querySelector('[data-panel-fallback]')
  const chat = URL.parse(event.data.chat)
  if (link && chat?.origin == location.origin && chat.searchParams.has('app') &&
    /^\\/(?:[a-z0-9-]+\\/operator|manage\\/[a-z0-9-]+)$/.test(chat.pathname)) {
    link.href = chat.href
    link.hidden = false
  }
})
post(why == 'restore' ? 'restore' : 'problem')
</script>`,
    {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "form-action 'none'; base-uri 'none'",
      'x-robots-tag': 'noindex',
    },
    'OperatorPanel',
    `<style>${panelStyles}</style>`,
  )

// The spaces the person may talk in beside a tab in the yaks.app extension,
// holding `here`: each opens the panel again in that space, for the
// extension at `parent`.
let lentSpaces = async (
  env: Env,
  here: Space,
  person: string,
  parent: string,
) => {
  let seats = (await directoryOf(env.STORE).seated(person))
    .filter((s) => !s.space.trashed && writes(s.role))
    .sort((a, b) => Number(b.own) - Number(a.own))
  let picked = seats.map(({ space, role, own }) => ({
    slug: space.slug,
    title: space.title ?? '',
    owner: role == 'owner',
    own: !!own,
    operator: space.operator,
    logo: logoPath(space),
  }))
  let at = picked.find((s) => s.slug == here.slug) ?? {
    slug: here.slug,
    title: here.title ?? '',
    owner: false,
    own: false,
    logo: logoPath(here),
  }
  return choice(
    at,
    picked,
    (s) => `${PANEL}?${new URLSearchParams({ parent, space: s.slug })}`,
    [],
    (s) => s.operator ?? '',
    'Which space do you want to talk in?',
  )
}

/** An Operator conversation drawn in a frame without the dashboard around
 * it: the person's conversation, with the current app as context, or beside
 * a tab their browser lends (`lent`, @yaks/extension). */
export let panelPage = async (
  env: Env,
  space: Space,
  who: Who,
  app: App | null,
  ticket: string,
  parentOrigin: string,
  lent = false,
): Promise<Response> => {
  let talked = await conversationOf(env, space, who, '')
  let here = app ? aboutPath(space.slug, app.slug) : chatPath(space.slug)
  let asking = {
    ...askingAt(env, space, here),
    at: PANEL,
    inline: true,
    voice: calls(who),
    ...app
      ? {
        app: { slug: app.slug, title: app.title },
        about: app.title || app.slug,
      }
      : { about: 'this page' },
  }
  let place = 'operator:' +
    (talked.begun || (talked.title ? talked.root : 'new'))
  let given = {
    at: PANEL,
    ticket,
    ...asking.app ? { app: asking.app } : {},
    parentOrigin,
    ...lent ? { lent: true } : {},
    root: talked.root,
    person: who.person!,
    space: space.eid,
    slug: space.slug,
    standing: talked.standing,
    until: who.until!,
    asking,
    place,
  }
  return shell(
    env,
    esc(space.operator),
    null,
    200,
    html(panelView({
      empty: `Ask ${space.operator} about the page you’re on.`,
      chat: here,
      composer: asking.voice
        ? [
          h(Ask, { asking, place }),
          h(VoiceControls, { operator: space.operator }),
        ]
        : h(Ask, { asking, place }),
      conversation: talked.html,
      closable: !lent,
      ...lent
        ? { space: await lentSpaces(env, space, who.person!, parentOrigin) }
        : {},
    })) + `<script type="module">
// Each line's menu (@yaks/ux/context-menu), drawn before a line may be.
import ${script(asset(env, '_overlays.js'))}
import { mountPanel } from ${script(asset(env, '_operator-panel.js'))}
import { browserDrafts, dates, mountAsk, mountTalk } from ${
      script(asset(env, '_talk.js'))
    }
import words from ${script(asset(env, '_words.js'))}
${
      asking.voice
        ? `import { mountVoice, voicePage } from ${
          script(asset(env, 'voice.js'))
        }`
        : ''
    }
history.replaceState(null, '', ${script(PANEL)})
mountPanel(${
      script(given)
    }, { browserDrafts, dates, mountAsk, mountTalk, words, ${
      asking.voice
        ? `voice: { mount: mountVoice, page: voicePage, worklet: ${
          script(asset(env, '_operator-mic.js'))
        }, style: ${script(asset(env, '_operator-voice.css'))} }`
        : ''
    } })
</script>`,
    {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': `frame-ancestors ${parentOrigin} ${
        url(env)
      }; form-action 'none'; base-uri 'none'`,
      'x-robots-tag': 'noindex',
    },
    'OperatorPanel',
    `<style>${panelStyles}</style>` + chatPreloads(env),
    { skin: who.skin },
  )
}

type Seat = SeatOf<Who>

/** Updates from the Operator (@yaks/dashboard/updates-page), beside the chat app's side.
 * Opening the inbox reads it. Looking through history leaves it unread. */
export let updatesPage = async (
  env: Env,
  space: Space,
  who: Who,
  side: Beside | Promise<Beside> = {},
  filter: UpdateFilter = {},
  opened = true,
  c: Clock = clock(),
  dir?: Directory,
) => {
  // Opening the visible Updates reads them. The other view and the day's
  // cards fetch through their usual browser doors when shown.
  let base = talkPath('updates', space.slug)
  let here = updatesAt(base, filter)
  // History reads only what it draws: the inbox, the directory's offers and
  // the day's lines are the visible Updates', never drawn here.
  if (filter.q || filter.archived || filter.snoozed) {
    let [found, beside] = await Promise.all([
      updatesAcross(updatesDesk(env, dir), [{ space, who }], { filter }),
      filter.archived
        ? archiveRead(
          env.CLOCK,
          Promise.resolve(side),
          'Archived updates sidebar',
          space.slug,
        )
        : side,
    ])
    if (!filter.archived && found.missed.length) throw found.missed[0].error
    return c.measure('render', () =>
      talkPage(env, space, who, beside ?? {}, {
        title: 'Updates',
        status: 200,
        listed: null,
        current: ['updates'],
        here,
        snapshot: true,
        skip: ['#content', 'Skip to content'],
        ...updatesColumn(updatesFor(env, space, who), {
          base,
          filter,
          updates: found.updates,
          missed: !!found.missed.length,
          apps: () => beside?.apps ?? [],
        }),
      }))
  }
  // The rows of their lists that wait on them stand above their Updates, so
  // the page waits for them: drawn after, they would push every Update down.
  let [news, beside, day, listed] = await Promise.all([
    updatesOf(updatesDesk(env, dir), space, who, opened),
    side,
    opened
      ? Promise.resolve(side).then((b) => dayIn(env, space, who, b, dir))
      : undefined,
    listingOf(env, who.person, space.eid).then((l) => l.read()),
  ])
  let chat = openingParts(env, space, who, 'new', beside)
  return c.measure('render', () =>
    talkPage(env, space, who, beside, {
      title: 'Updates',
      status: 200,
      listed,
      current: ['updates'],
      here,
      skip: ['#content', 'Skip to content'],
      ...updatesColumn(updatesFor(env, space, who), {
        base,
        updates: news.updates,
        apps: () => beside.apps ?? [],
        carried: updatesDrawn(
          who.person ?? '',
          news,
          () => beside.apps ?? [],
        ),
        day: daySlot({
          person: who.person ?? '',
          space: space.eid,
          friends: ownSpace(space, who, beside),
        }, day),
        lists: besides(space, who, listed, 'waits', here),
      }),
    }, [chat]))
}

// The day's lines of a space's Updates (@yaks/dashboard/updates-day), read
// from the rows the page graph answers them from (side.ts `personRows`), so
// the page draws them and the browser's read says them the same: the last
// day's visits to the apps beside it and, in the person's own space, their
// friends on yaks.app now. A line not read within `DAY_WAIT` is left for the
// browser.
let dayIn = async (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
  dir?: Directory,
): Promise<Said> => {
  let apps = beside.apps ?? []
  let mates = ownSpace(space, who, beside) && who.person && dir
    ? personRows(dir, who.person, FRIENDS, env)
    : undefined
  try {
    let [visits, friends] = await Promise.all([
      within(visitDayRows(env, space.eid, apps.map((a) => a.eid)), DAY_WAIT),
      mates && within(mates, DAY_WAIT),
    ])
    return {
      visits: visits ? dayLine(apps, dayOf(visits, space.eid)) : undefined,
      friends: friends ? friendsLine(friendsOf(friends)) : undefined,
    }
  } catch (e) {
    caught(e, { request: 'updates day', space: space.eid })
    return {}
  }
}

/** The person's Updates from every space's Operator together
 * (@yaks/dashboard/updates-page `allUpdatesCards`), sent in the same response as the opening
 * frame beside the side of `home`, the space they came from. Opening them reads
 * them in every space, where
 * `opened` says the person did. `apps` are each space's the person may
 * open, by slug. */
export let allUpdatesPage = async (
  env: Env,
  home: Seat,
  seats: Seat[],
  side: Beside | Promise<Beside>,
  apps: Promise<Map<string, Apps>>,
  opened = true,
  c: Clock = clock(),
  dir?: Directory,
  filter: UpdateFilter = {},
) => {
  let { space, who } = home
  let base = allAt(space)
  let here = updatesAt(base, filter)
  let history = filter.q || filter.archived || filter.snoozed
    ? { here, filter }
    : undefined
  let cards = Promise.all([
    updatesAcross(updatesDesk(env, dir), seats, { seen: opened, filter }),
    filter.archived
      ? archiveRead(env.CLOCK, apps, 'Archived updates app links', space.slug)
      : apps,
  ]).then(([news, shelves]) => {
    if (!filter.archived) {
      for (let { space, error } of news.missed) {
        caught(error, { request: 'all updates', space: space.slug })
      }
    }
    // History draws no inbox, so it adds nothing to the installed page's
    // icon, as one space's history does (`updatesPage`).
    let waiting = history
      ? 0
      : news.updates.filter((u) => u.needs && u.space.eid == space.eid).length
    let shelf = (s: { slug: string }) => shelves?.get(s.slug) ?? []
    return html([
      allUpdatesCards(updatesFor(env, space, who), {
        spaces: news.read.map((r) => r.space),
        updates: news.updates,
        apps: shelf,
        missed: news.missed.map((m) => m.space),
        back: ALL,
        filtered: history,
        carried: history
          ? undefined
          : updatesDrawn(who.person ?? '', news, shelf),
      }),
      waiting ? run(iconCount(String(waiting))) : null,
    ])
  }).catch((error) => {
    caught(error, {
      request: filter.archived ? 'Archived updates cards' : 'all updates cards',
      space: space.slug,
    })
    return filter.archived ? html(archiveUnavailable()) : html(h(
      'p',
      { className: 'Note', role: 'status', 'data-updates-unavailable': '' },
      'Updates could not be loaded. Reload Updates to try again.',
    ))
  })
  let beside = filter.archived
    ? await archiveRead(
      env.CLOCK,
      Promise.resolve(side),
      'Archived updates sidebar',
      space.slug,
    ) ?? {}
    : await side
  let chat = openingParts(env, space, who, 'new', beside)
  let slot = h('template', { 'data-update-cards': '' })
  return c.measure('render', () =>
    talkPage(
      env,
      space,
      who,
      beside,
      {
        title: 'All updates',
        status: 200,
        listed: null,
        current: ['all'],
        here,
        snapshot: !!history,
        skip: ['#content', 'Skip to content'],
        ...allUpdatesColumn(updatesFor(env, space, who), {
          base,
          back: ALL,
          filter,
          slot,
        }),
      },
      [chat],
      { marker: html(slot), contents: cards },
    ))
}

/** How long a Dashboard's document waits on its Operator's part, its fixes
 * and Updates, before it is sent without them. */
export let ACTIVITY_WAIT = 500

/** A space's Dashboard (@yaks/dashboard/dashboard-view), at its own address,
 * beside the chat app's side: its apps to open, what it could use next, what
 * its agents did and its Updates, drawn from the rows the page carries for
 * the browser to draw again as they move. A part that could not be read is
 * drawn empty, reported, and filled as its watch answers. */
export let dashboardPage = async (
  env: Env,
  space: Space,
  who: Who,
  dir: Directory,
  apps: Bundle[],
  side: Beside | Promise<Beside> = {},
  c: Clock = clock(),
  stream = true,
) => {
  let person = who.person ?? ''
  // Each part read, or none where it failed, its answer marked on the
  // request's timing (`at_dashboard_<part>`, timing.ts) to say which one the
  // page stood on.
  let spared = <T>(part: string, read: Promise<T>, none: T) =>
    read.then(
      (out) => reached(`dashboard_${part}`, out),
      (error) => {
        caught(error, { request: `dashboard ${part}`, space: space.slug })
        return none
      },
    )
  let recent: Bundle[] = []
  let activity = stream
    ? Promise.all([
      spared('work', personRows(dir, person, agentWork(space.eid), env), [])
        .then((rows) => recent = rows),
      spared(
        'fixes',
        storeQuery(env, space, who, operatorFixes(space.eid)) as Promise<
          Bundle[]
        >,
        [],
      ),
      spared(
        'updates',
        updatesOf(updatesDesk(env, dir), space, who, false),
        null,
      ),
    ])
    : null
  reached('dashboard_apps', apps)
  let beside = reached('dashboard_side', await side)
  let view = dashboardAt(env, space, who)
  let chat = openingParts(env, space, who, 'new', beside)
  let snapshot = (rows: Bundle[]) =>
    h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
    })
  // The in-place navigator and the kept-picture bootstrap read through the
  // last byte before drawing. Give them a complete frame and let the same
  // Dashboard watches that handle live changes fill in the secondary panels.
  if (!activity) {
    let pending = dashboardActivity(view, dashboardOf(view, apps, true))
    return c.measure('render', () =>
      talkPage(
        env,
        space,
        who,
        beside,
        dashboardOn(view, apps, [...pending, snapshot(apps)], undefined, true),
        [chat],
      ))
  }
  let offered = within(
    spared(
      'suggestions',
      personRows(dir, person, suggestions(space.eid), env),
      [],
    ),
    ACTIVITY_WAIT,
    env.CLOCK,
  ).then((rows) => rows ?? [])
  let offerSlot = h('template', { 'data-dashboard-suggestions': '' })
  let offerContents = offered.then((rows) =>
    html(dashboardSuggestions(view, dashboardOpening(view, rows).suggestions))
  )
  let finish = (all: Bundle[], waiting = 0, pending = false) =>
    html([
      dashboardActivity(view, dashboardOf(view, all, pending)),
      snapshot(all),
      waiting ? run(iconCount(String(waiting))) : null,
    ])
  // The rest of the document, its scripts too, waits on the activity, which
  // waits on the Operator: a phone's open stood 7 s on it with its apps sent
  // and nothing it could press.
  // Past `ACTIVITY_WAIT` the page is finished with the activity still
  // pending, and the browser's watches (dashboard-browser.ts) fill it in.
  let workReady = within(activity, ACTIVITY_WAIT, env.CLOCK)
  let contents = offered.then((ideas) => {
    let rows = [...apps, ...ideas]
    return workReady.then((read) => {
      if (!read) return finish([...rows, ...recent], 0, true)
      let [work, fixes, news] = read
      return finish([
        ...rows,
        ...work,
        ...fixes,
        ...(news?.read ?? []).flatMap((r) => [
          ...updateRows(person, r.space.eid, r.cards),
          ...offerRows(person, r.space.eid, r.offers),
        ]),
      ], news?.updates.filter((u) => u.needs).length)
    }).catch((error) => {
      caught(error, { request: 'dashboard activity', space: space.slug })
      return finish(rows)
    })
  })
  let slot = h('template', { 'data-dashboard-activity': '' })
  return c.measure('render', () =>
    talkPage(
      env,
      space,
      who,
      beside,
      dashboardOn(view, apps, slot, offerSlot),
      [chat],
      [
        { marker: html(offerSlot), contents: offerContents },
        { marker: html(slot), contents },
      ],
    ))
}

/** A space's Matches (@yaks/operator/operator-matches-view), beside the
 * chat app's side: the rounds to pick in, or with `?round=` one round's next
 * pair. The view is drawn from the row the Operator's store answers, which
 * the page carries for the browser to draw again as it moves. */
export let matchesPage = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
  beside: Beside = {},
) => {
  let round = new URL(req.url).searchParams.get('round') ?? ''
  let read = matchesOf(
    await storeQuery(
      env,
      space,
      who,
      matchesLine(space.eid, round),
    ) as Bundle[],
  ) ?? { rounds: [] }
  let person = who.person ?? ''
  let view: MatchesView = {
    person,
    space: { eid: space.eid, slug: space.slug, operator: space.operator },
    round,
  }
  return talkPage(env, space, who, beside, {
    title: 'Pick between drafts',
    status: 200,
    // The shared side watches Updates counts, and loads its lists after paint.
    listed: null,
    current: ['updates'],
    here: matchesAt(space, round),
    search: matchesSearch(),
    skip: ['#content', 'Skip to content'],
    main: h(
      'div',
      { className: 'Talk_Column Updates' },
      h(
        'div',
        {
          id: 'matches',
          'data-view': 'matches',
          'data-matches-view': JSON.stringify(view),
        },
        matchesView(view, read),
        h('script', {
          type: 'application/json',
          'data-page-graph': '',
          dangerouslySetInnerHTML: {
            __html: drawnRows(person, [matchesRow(space.eid, round, read)]),
          },
        }),
      ),
    ),
  })
}

/** A version of one of the space's apps (@yaks/release/version-view),
 * beside the chat app's side: who put it out and when, what its release says
 * it changed, the live app, and a link of the person's own to the version as
 * it shipped (preview.ts `issued`) where it is no longer live. Null where the
 * space has no such app or version. */
export let versionPage = async (
  env: Env,
  space: Space,
  who: Who,
  dir: Directory,
  asked: { app: string; version: number },
  beside: Beside = {},
) => {
  let app = await dir.app(space, asked.app)
  let release = app && await dir.deployAt(app, asked.version)
  if (!app || !release) return null
  let person = who.person ?? ''
  let by = release.by
  let [named, link] = await Promise.all([
    by && by != space.eid ? dir.writers([by]) : null,
    release.version == app.version ? null : import('./preview.ts').then((
      { issued },
    ) =>
      issued({ env, dir, person }, space, app, { version: release.version })
    ),
  ])
  let at = (n: number) => versionPath(space.slug, app.slug, n)
  let view: VersionView = {
    app: app.title || app.slug,
    version: release.version,
    live: app.version ?? null,
    at: release.at,
    by: by == space.eid ? space.operator : (by && named?.get(by)) || 'Someone',
    message: release.message,
    open: appUrl(space, app, env),
    shipped: link?.at ?? null,
    before: release.version > 1 ? at(release.version - 1) : null,
    after: release.version < (app.version ?? 0)
      ? at(release.version + 1)
      : null,
  }
  return talkPage(env, space, who, beside, {
    title: versionTitle(view),
    status: 200,
    listed: null,
    current: ['dashboard'],
    here: at(release.version),
    skip: ['#content', 'Skip to content'],
    main: versionView(view),
  })
}

/** The chat's pages (@yaks/operator/chat-page) over this Worker's reads. */
export let { chatPage, chatFrame, openingChat } = chatPages<Env>({
  conversation: (...asked) => conversationOf(...asked),
  lists: (...asked) => listingOf(...asked),
  standing: async (env, person) => {
    let dir = directoryOf(env.STORE)
    let [newcomer, alerting, declined] = await Promise.all([
      dir.newcomer(person),
      dir.alerts(person),
      dir.alertsDeclined(person),
    ])
    return { newcomer: !!newcomer, alerting, declined: !!declined }
  },
})
