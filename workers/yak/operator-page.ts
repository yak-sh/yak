import {
  capturedOf,
  pageContext,
  PANEL,
  PANEL_MESSAGE,
  type PanelProblem,
  SNAPSHOT,
  SNAPSHOT_BYTES,
} from '@yaks/platform/operator-panel'
import {
  panelProblem,
  panelStyles,
  panelView,
} from '@yaks/platform/operator-panel-view'
import {
  approvalPress,
  pressedOf,
  type Pressing,
} from '@yaks/platform/operator-press'
import { confirmedOf, contactConfirm } from '@yaks/platform/operator-consent'
import { operatorRetry, retryOf } from '@yaks/platform/operator-retry'
import { operatorStop } from '@yaks/platform/operator-stop'
import { attachmentAt } from '@yaks/platform/operator-attachments'
import { browserPart, browserParts } from '@yaks/platform/operator-timing'
import { replyReference } from '@yaks/platform/operator-source'
import { fromOurs } from './page-report.ts'
import { recording, recordTurn } from './operator-timing.ts'
import type { Progress } from '@yaks/effects/progress'
import {
  chatApp,
  intakeProgress,
  threadChat,
} from '@yaks/platform/operator-replies'
import { VoiceControls } from '@yaks/platform/operator-voice-view'
import { writes } from '@yaks/member'
import { possessive } from '@yaks/text'
import { ErrorNotice, Loading, Notice, Transcript } from '@yaks/ui/parts'
import { wordsPage } from '@yaks/ui/parts'
import type { Bundle } from '@yaks/graph'
import {
  buildPosition,
  type BuildSlot,
  buildWait,
} from '@yaks/platform/build-queue'
import { createElement as h, Fragment, type ReactNode as Node } from 'react'
import { markup as renderToString } from '@yaks/html'
import type { Staging } from '@yaks/web/stage'
import { Button, Empty, IconButton, Stack } from '@yaks/ui/parts'
import { WAS } from '@yaks/platform/operator-approval-card'
import type { Env } from './env.ts'
import {
  type Directory,
  directoryOf,
  url as appUrl,
  walkTo,
} from './directory.ts'
import type { App, Panes, Space } from '@yaks/platform/directory-types'
import { chatRows } from './connections.ts'
import { reachOf } from './operator-reach.ts'
import { background, caught } from '@yaks/workerd/defects'
import { attachedOf, type File as Kept } from '@yaks/platform/operator-files'
import { reached } from '@yaks/workerd/hops'
import {
  builderOf,
  carried,
  operatorDoor,
  seated,
  settingsAt,
  storeApply,
  storeQuery,
  storeSend,
} from './build-door.ts'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { PROTOCOL, protocolled, upgrading } from './protocol.ts'
import { esc, type Picked, run, script, shell } from './pages.ts'
import { asset, chatPreloads, preloads } from './sheets.ts'
import { aboutPath, talkSide } from './talk-sidebar.ts'
import { countOf, type Counts } from '@yaks/dashboard/places'
import { choice } from '@yaks/platform/side-parts'
import { type Ways, Ways as Reaching } from './operator-ways.ts'
import {
  accountFrame,
  adminFrame,
  deskTemplate,
  frame,
  FRAMED,
  pageParts,
} from './frame.ts'
import { FRAME } from '@yaks/ui/navigate'
import { apex, spaceHost, url } from '@yaks/platform/host'
import { earlyDraftScript } from '@yaks/platform/operator-early-draft'
import { liftScript } from '@yaks/platform/operator-box-lift'
import { BROWSER_ZONE, timeZone } from '@yaks/platform/local-time'
import {
  backTo,
  chatPath,
  dashboardPath,
  logoPath,
  MANAGE,
  managePath,
  manifestPath,
  type MarkedApp,
  OPERATOR_ICON,
  rooted,
  type StoreDoor,
  talkPath,
  versionPath,
} from '@yaks/platform/routes'
import { platformSpace, SLUG } from '@yaks/platform/names'
import { connectAsk } from '@yaks/platform/domain-settings'
import { OPERATOR_CONTEXT_LIMIT } from '@yaks/platform/operator-door'
import {
  PLATFORM_BACKGROUND,
  PLATFORM_DARK_BACKGROUND,
} from '@yaks/platform/woven'
import type { Request as Intake } from './operator-channels.ts'
import { type Clock, clock } from './timing.ts'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { mailFrom } from '@yaks/platform/host'
import { subdomainMail } from './space-mail.ts'
import { parts } from './form.ts'
import { capped } from '@yaks/blob/reader'
import { fromChunks, holding } from '@yaks/blob'
import { refuse } from '@yaks/tools/arguments'
import { MOVES } from '@yaks/platform/mascot'
import { Ask, type Asking, emptied } from '@yaks/platform/operator-box'
import {
  ALERTING,
  alertingOf,
  settingsOf,
  settingsRow,
  TEXTING,
  textingOf,
} from '@yaks/platform/operator-settings'
import type { OperatorView } from '@yaks/platform/operator-settings-view'
import {
  ACCOUNT,
  accountOf,
  FRIENDS,
  friendsOf,
} from '@yaks/platform/account-rows'
import {
  DAY_WAIT,
  dayLine,
  daySlot,
  friendsLine,
  type Said,
} from '@yaks/platform/updates-day'
import { cards } from '@yaks/platform/views'
import { dayOf } from '@yaks/platform/visit-counts'
import { within } from '@yaks/fp'
import { visitDayRows } from './views.ts'
import { drawnRows } from '@yaks/platform/page-graph'
import { keepCard } from '@yaks/platform/page-parts'
import {
  matchesOf,
  matchesPage as matchesLine,
  matchesRow,
} from '@yaks/platform/operator-matches'
import {
  matchesAt,
  matchesSearch,
  type MatchesView,
  matchesView,
} from '@yaks/platform/operator-matches-view'
import {
  versionTitle,
  type VersionView,
  versionView,
} from '@yaks/platform/version-view'
import { personRows } from './side.ts'
import { choicesFor } from './operator-settings.ts'
import { vapidOf } from './operator-alerts.ts'
import { alertsRow, declinedRow, pushRow } from '@yaks/notify/alerts'
import { publicKey } from '@yaks/push'
import { ModelError } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import { conversationSearch, paneOf } from '@yaks/platform/operator-view'
import type { HelperPage } from './operator-host.ts'
import { outcomeOf } from '@yaks/platform/operator-root'
import { inputOf } from '@yaks/session/intake'
import {
  Aside,
  type Aside as Asided,
  Glance,
  glanceOf,
  type HelperLine,
} from '@yaks/platform/operator-aside'
import { Mark } from '@yaks/platform/work-standing'
import {
  framed,
  input,
  intakeStopped,
  type Line,
  type Lines,
  row,
} from '@yaks/platform/operator-draw'
import { PICTURES, reply, textual, trouble } from '@yaks/session/conversation'
import { DOCUMENTS } from '@yaks/platform/documents'
import { phoneAddress } from './phones.ts'
import { icons } from '@yaks/platform/icons'
import { updatesDesk } from './updates.ts'
import {
  ALL,
  archiveRead,
  type Seat as SeatOf,
  type Updates,
  updatesAcross,
  updatesDrawn,
  updatesOf,
} from '@yaks/platform/updates-across'
import {
  CONVERSATION,
  PART,
  type TalkView,
  viewAttrs,
} from '@yaks/platform/talk-views'
import {
  answered,
  type Listed,
  listingOf,
  listOf,
  mentionsOf,
  waitsOf,
} from './operator-lists.ts'
import { handledIn, type UpdateCounts } from '@yaks/platform/operator-updates'
import { talkBeside } from './talk-beside.ts'
import { ActivityLists } from '@yaks/platform/operator-activity-view'
import { ConnectedAgents } from '@yaks/platform/connected-activity-view'
import type { Activity } from '@yaks/platform/operator-activity'
import {
  appCanvas,
  appQuestion,
  CANVAS_CHANGED,
  canvasAttrs,
  type CanvasRoot,
  type CanvasSlot,
  showing,
  SLOT,
} from '@yaks/platform/app-canvas-view'
import { appRows } from '@yaks/platform/side-rows'
import { agentWork, operatorFixes, suggestions } from '@yaks/platform/dashboard'
import {
  dashboardActivity,
  dashboardOf,
  dashboardOpening,
  dashboardPanels,
  dashboardSearch,
  dashboardSuggestions,
  type DashboardView,
  dashboardView,
  DEFERRED as DASHBOARD_DEFERRED,
  VIEW_ATTR as DASHBOARD,
} from '@yaks/platform/dashboard-view'
import { offerRows } from '@yaks/platform/update-rows'
import { type UpdateFilter, updateRows } from '@yaks/dashboard/update-rows'
import { type Apps, spotOf, updatesAt } from '@yaks/dashboard/updates-view'
import {
  allUpdatesCards,
  allUpdatesPage as allUpdatesColumn,
  archiveUnavailable,
  type Page as UpdatesPage,
  updatesPage as updatesColumn,
} from '@yaks/dashboard/updates-page'
import { ASKED, askedOf } from '@yaks/platform/operator-arrival'
import { and, eq, stringify, want } from '@yaks/query/core'

// What this page draws, as markup: the edge where its parts become text.
let html = (node: Node) => renderToString(h(Fragment, null, node))

// What the message box takes: up to COUNT files at a time, and the kinds
// the Operator reads (operator-channels.ts
// `fileText`, and Claude's own); a file of another kind is kept with the
// message, and the box says the Operator can't read it.
let COUNT = 10
let READ = ['image/*', 'text/*', ...DOCUMENTS.map((d) => '.' + d)]
// The most a recording heard at once may be, a minute of Opus with room to
// spare, and the most a line said at once.

/** The most bytes of words drawn in place as a page (`wordsPage`), which
 * reads them whole. */
let WORDS = 1024 * 1024

/**
 * Alerts on this device, offered in the conversation (alerts-browser.ts
 * `offer`) when the Operator starts work that will take a while, in one
 * small line over the box: one press allows this browser's notifications
 * and chooses them as how the person is alerted, and Not now (`declined`)
 * puts it away for good, saying where it went: the Alerts setting
 * (`alertsCard`) stays one tap away. On an iPhone's browser the line says
 * to add the page to the Home Screen instead, since Apple pushes only to a
 * page opened from there. Every line is hidden until the script knows what
 * this device can do, whether it already brings alerts (`on`: notifications
 * are the person's choice) and that the work is long, and it shows only the
 * one that fits. `count` is how many things need them, which the installed
 * page's icon shows. Nothing is offered where yaks.app has no VAPID key
 * (`key`).
 */
export let alertsOffer = (
  at: string,
  key: string | null,
  on: boolean,
  count: number | null = null,
  declined = false,
) => {
  if (!key) return null
  let asked = (name: string, words: string, ...actions: Node[]) =>
    h(
      'div',
      { 'data-shows': name, hidden: true },
      h(
        'p',
        null,
        words,
        ' ',
        ...actions,
        h(
          Button,
          { type: 'button', mod: 'quiet', 'data-not-now': '' },
          'Not now',
        ),
      ),
      h(Notice, { 'data-status': '', role: 'status' }),
      h(ErrorNotice.Slot, null, h(ErrorNotice, null)),
    )
  return h(
    'div',
    {
      className: 'Talk_Alerts',
      'data-alerts-offer': '',
      'data-push': key,
      'data-at': at,
      'data-on': on ? '' : undefined,
      'data-badge': count ?? undefined,
    },
    declined ? null : [
      asked(
        'offer',
        'Get an alert when your Operator finishes?',
        h(
          Button,
          { type: 'button', mod: 'quiet', 'data-turn-on': '' },
          'Turn on alerts',
        ),
      ),
      asked(
        'install',
        'For an iPhone alert when your Operator finishes, tap Share, then Add to Home Screen, and open the Operator from there.',
      ),
      h(
        'p',
        { 'data-shows': 'on', hidden: true, role: 'status' },
        'Alerts are on. This device will get an alert when your Operator finishes the request.',
      ),
      h(
        'p',
        { 'data-shows': 'away', hidden: true, role: 'status' },
        'You can turn alerts on anytime in ',
        h('a', { href: `${at}#alerts` }, 'Settings'),
        '.',
      ),
    ],
  )
}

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
    let asked = askedOf(row)
    if (asked?.person == who.person && asked?.channel == 'chat') {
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
              ['talk', 'data', 'line', 'chat', 'from', 'before', 'take']
                .includes(key)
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
  // (operator-contacts.ts); the settings page writes its own through the
  // page graph (@yaks/platform/operator-settings).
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
    return socketTo(env, space, req, who, '/operator/voice?' + q)
  }
  // Approve or Decline on an approval's card (operator-approvals.ts
  // `approvalCard`), pressed by whoever is signed in.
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
          await (await import('./operator-channels.ts')).keepFile(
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
    // (operator-conversations.ts `converse`).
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
          await operatorDoor(env, space, who, 'talk', {
            tool: session ? 'conversation_send' : 'conversation_start',
            args: {
              provider: 'machine',
              model: String(form.get('model') ?? ''),
              request,
              ...session ? { session, text: say } : { prompt: say },
            },
            kept: files,
          }),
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
        ...await (await import('./operator-channels.ts')).keepFile(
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
      // (@yaks/platform/domain-pages `CONNECT`).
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
  if (q.has('counts')) {
    let { updates } = await operatorDoor(env, space, who, 'conversation', {
      open: q.get('counts'),
      updates: true,
      updateCounts: true,
      countsOnly: true,
    }) as { updates: UpdateCounts }
    return Response.json(updates, {
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  let appChat = !panel && SLUG.test(q.get('app') ?? '') ? q.get('app') : null
  // One line of a conversation as data, for a fold the page opens of a line
  // it holds (operator-talk-browser.ts `mountTalk`), with the outside chat
  // the fold opens (`chat`) whole: read from where the page's reads start
  // (`from`), or in the earlier lines it came in (`before`), so the line is
  // there as the page drew it.
  if (q.has('talk') && q.has('line')) {
    let { lines } = await operatorDoor(env, space, who, 'conversation', {
      at,
      open: panel ? '' : q.get('talk')!,
      ...appChat ? { app: appChat } : {},
      line: q.get('line')!,
      ...q.has('chat') ? { chat: q.get('chat')! } : {},
      ...sequences(q),
    }).catch((e) => {
      if (e.status != 404) throw e
      return { lines: null }
    }) as { lines: Lines | null }
    return Response.json({ lines }, {
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  // One conversation read again from where its page's reads start, or its
  // lines before those the page holds.
  if (q.has('talk')) {
    let open = panel ? '' : q.get('talk')!
    let talked = await conversationOf(env, space, who, at, open, {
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
  // The person's lists that were not in when a page was drawn (`talkPage`),
  // each part for its place (`later`), and how many of their rows wait on
  // the person, which the page adds to its bell.
  if (q.has('lists') && req.method == 'GET') {
    let { read } = await listingOf(env, who.person, space.eid)
    let listed = await read()
    let back = backTo(env, q.get('back') ?? '', chatPath(space.slug))
    let part = (waits: boolean) => html(besides(listed, at, back, waits))
    return Response.json({
      waits: part(true),
      other: part(false),
      waiting: waitsOf(listed),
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
) =>
  builderOf(env, space.eid)(() => {
    let out = carried(`https://builder${path}`, req)
    out.headers.delete('authorization')
    if (protocolled(req)) out.headers.set('sec-websocket-protocol', PROTOCOL)
    else out.headers.delete('sec-websocket-protocol')
    for (let [h, v] of Object.entries(seated(space, who))) {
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
 * wait to ask again.
 */
export let storeAnswer = async (
  req: globalThis.Request,
  env: Env,
  space: Space,
  who: Who,
  door: StoreDoor,
): Promise<Response> => {
  let path = '/api/' + door + new URL(req.url).search
  if (door == 'ws') {
    return upgrading(req)
      ? socketTo(env, space, req, who, path)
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
    for (let [h, v] of Object.entries(seated(space, who))) {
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
  at: string,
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
  // A Builder on the previous version still returns the full Updates.
  let news = async (read?: UpdateCounts | Updates) => {
    if (!updates) return
    read ??= await updatesOf(updatesDesk(env), space, who)
    if ('needs' in read) return read
    return {
      waiting: read.waiting,
      needs: read.updates.filter((u) => u.needs).length,
    }
  }
  if (open == 'new') return { ...none, updates: await news() }
  let opening = mentions === undefined && who.person
    ? await mentionsOf(env, who.person, space.eid)
    : mentions
  let {
    root,
    task,
    begun,
    title,
    html,
    lines = null,
    now = '',
    waiting = [],
    standing,
    aside,
    helper,
    record,
    activity: work,
    updates: read,
  } = await operatorDoor(
    env,
    space,
    who,
    'conversation',
    {
      at,
      open,
      ...everyone ? { everyone } : {},
      ...opens ? { opens } : {},
      ...drawing ? { lines: true } : {},
      ...updates ? { updates: true, updateCounts: true } : {},
      ...activity ? { activity: true } : {},
      ...from != null ? { from } : {},
      ...before != null ? { before } : {},
      ...opening ? { mentions: opening } : {},
      ...take ? { take } : {},
      ...app ? { app } : {},
    },
  ).catch((e) => {
    if (e.status != 404) throw e
    return { ...none, waiting: [] }
  }) as {
    root: string
    task: string
    begun: string
    title: string
    html: string
    lines?: Lines | null
    now?: string
    waiting: Bundle[]
    standing: string
    aside?: Asided
    helper?: HelperPage
    record?: boolean
    updates?: UpdateCounts | Updates
    activity?: Activity
  }
  return {
    updates: await news(read),
    root,
    task,
    begun,
    title,
    html: html + conversation(waiting),
    lines,
    now,
    standing,
    aside,
    helper,
    record,
    activity: work,
  }
}

// The Operator's settings, which the dashboard draws beside its side like
// every other page (pages.ts `desk`), drawn from the rows the browser draws
// it again from (@yaks/platform/operator-settings-view), which the page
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
    import('@yaks/platform/operator-settings-view'),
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

// The public half of yaks.app's VAPID key, which a browser subscribes with,
// or null when browser notifications are not switched on.
let pushKey = (env: Env) => {
  let vapid = vapidOf(env)
  return vapid ? publicKey(vapid.key) : null
}

/** What the chat app's side holds beside every page of it, read by its door
 * (manage.ts `beside`): every space the person may open (its selector), the
 * apps of this one they may open, what they are called, whether they are
 * the platform's admin (tool.ts `admin`), and how to reach its Operator. */
export type Beside = {
  spaces?: (Picked & { eid: string })[]
  apps?: MarkedApp[]
  name?: string | null
  admin?: boolean
  /** how the person keeps the panes: the side folded to its icons, the
   * aside put away (directory.ts `Panes`) */
  panes?: Panes
  /** every way to reach this Operator (operator-ways.ts `waysOf`) */
  ways?: Ways
  /** how many of the person's Updates wait on them in each space, where
   * they were read in time for the page (manage.ts `beside`): its badges
   * are drawn with them, as the page graph says them after */
  waiting?: Counts
  /** whether the platform takes sellers, and whether a support contract
   * covers a member's space, which Manage lists pages by */
  shops?: boolean
  support?: boolean
}

export { aboutPath }

/** Which apps the page goes to as the Operator works on them, with none
 * open (D-146737): for a newcomer any it works on, since their space holds
 * only what it builds them; for anyone else one it starts while they watch
 * (app_new), never one that was there before (T-140509). Each is a frame's
 * list of them (operator-view.ts `frame`). The page goes there by its
 * address (`?app=`), which alone says what is open beside the chat. */
type Follows = 'worked' | 'started' | null
let following = (newcomer: boolean): Follows => newcomer ? 'worked' : 'started'

// The Operator page installs to a home screen as a web app (D-136811): each
// space's own manifest (`installing`), named for its Operator and opening its
// Dashboard, and the tags a phone reads beside it. The icon is the Operator's own
// tile, the connector's, which is opaque, so iOS paints no black behind it.
// Its scope is the whole origin, so signing in stays in the window.
let whoseOf = (space: Space) =>
  `${space.operator}, ${possessive(space.title || space.slug)} Operator`
let installable = (space: Space) =>
  html([
    h('link', {
      rel: 'manifest',
      href: manifestPath(space.slug),
      crossorigin: 'use-credentials',
    }),
    space.logo ? h('link', { rel: 'icon', href: logoPath(space) }) : null,
    h('link', {
      rel: 'apple-touch-icon',
      href: logoPath(space, 'icon') ?? OPERATOR_ICON,
    }),
    h('meta', { name: 'mobile-web-app-capable', content: 'yes' }),
    h('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }),
    h('meta', {
      name: 'apple-mobile-web-app-status-bar-style',
      content: 'default',
    }),
    h('meta', { name: 'apple-mobile-web-app-title', content: space.operator }),
  ])

/** A space's Operator page as a web app: what a phone installs from, and the
 * space's brand a white-labelled shell wears (native/brand.ts): its name, its
 * Operator's, and its logo as the icon where it has one. */
export let installing = (space: Space) => {
  let at = dashboardPath(space.slug)
  return Response.json({
    // What it was installed as before the chat moved under `/operator`, so
    // a home screen's app stays the same one.
    id: rooted(space.slug) ? at : chatPath(space.slug),
    name: whoseOf(space),
    short_name: space.operator,
    start_url: at,
    scope: '/',
    display: 'standalone',
    background_color: PLATFORM_BACKGROUND,
    theme_color: PLATFORM_BACKGROUND,
    color_scheme_dark: {
      background_color: PLATFORM_DARK_BACKGROUND,
      theme_color: PLATFORM_DARK_BACKGROUND,
    },
    icons: [
      space.logo
        ? { src: logoPath(space, 'icon'), type: 'image/png', sizes: '512x512' }
        : { src: OPERATOR_ICON, type: 'image/png', sizes: '512x512' },
    ],
  }, {
    headers: {
      'content-type': 'application/manifest+json',
      'cache-control': 'private, no-cache',
    },
  })
}

// A page of the chat app, in the frame (frame.ts): the side
// (talk-sidebar.ts), and beside it the bar naming the page and whose Operator
// it is, over `main`; at its right the frame's aside, holding what the
// conversation is doing now (`aside`, operator-aside.ts) over the lists that
// do not wait on the person (`column`, talk-beside.ts), where the page has
// them; and the app open beside them all. The side's Updates is the page's one bell: what
// waits on the person there and in their servers' lists, counted once.
/** What a page of the chat app draws (`talkPage`). */
type TalkPage = {
  title: string
  // what the bar says under the title, where it is not whose Operator it is
  sub?: string
  status: number
  // the person's servers' lists, or null where they were not in when the
  // page was drawn, which its script reads after (`lateScript`)
  listed: Listed[] | null
  current: string[]
  // this page's address, where the side's fold draws it again
  here: string
  snapshot?: boolean
  // a chat's address without the app open beside it, which its view stands
  // for (`viewOf`)
  chat?: string
  search?: Node
  tabs?: Node
  main: Node
  // where the skip link goes, and what it says
  skip: [string, string]
  script?: string
  // the app open beside it, and its canvas (@yaks/platform/app-canvas-view)
  app?: MarkedApp
  canvas?: Node
  canvasSlot?: CanvasSlot
  // what it is doing now at the top of the aside (operator-aside.ts), and
  // the summary the bar's button wears and describes
  aside?: Node
  activity?: Node
  mark?: Node
  asideDescription?: string
  // whether the lists that do not wait on the person stand beside it
  column?: boolean
  // on a page zoomed in on part of a conversation (a helper's), the way
  // back out, before its title in the bar, which then names it alone
  back?: Node
  // the title as the bar draws it, where it is more than its words
  heading?: Node
}

// A page of the chat app, in the frame (frame.ts): the side
// (talk-sidebar.ts), and beside it the bar naming the page and whose Operator
// it is, over `main`; at its right the frame's aside, holding what the
// conversation is doing now (`aside`, operator-aside.ts) over the lists that
// do not wait on the person (`column`, talk-beside.ts), where the page has
// them; and the app open beside them all. The side's Updates is the page's one bell: what
// waits on the person there and in their servers' lists, counted once.
//
// Each page is one of its page's views and holds the `others` too, hidden,
// each shown in place by a press on the side's link to it
// (@yaks/platform/talk-views): every page the space's Updates and every
// space's, beside what the caller adds. Each view's script is its own and
// stands in it; the aside is the conversation's, standing hidden where
// another view is open; and a helper's way back out stands only while its
// own view shows. The app open beside a chat is its view's, chosen in the
// browser (@yaks/platform/app-canvas-browser).
let talkPage = (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
  page: TalkPage,
  others: TalkPage[] = [],
  rest?: Staging,
) => {
  let at = managePath('operator', space.slug)
  let { listed } = page
  // The rows of the person's servers' lists that wait on them, which the
  // side's Updates badge adds to their Updates (@yaks/dashboard/places `Across`).
  let plus = listed ? waitsOf(listed) : 0
  let views = [page, ...others]
  let held = (here: string) => views.some((v) => v.here == here)
  if (!held(talkPath('updates', space.slug))) {
    views.push(updatesBeside(env, space, who, beside, listed))
  }
  if (!held(allAt(space))) {
    views.push(allBeside(env, space, who, beside))
  }
  if (!held(dashboardPath(space.slug))) {
    views.push(dashboardOn(dashboardAt(env, space, who), null))
  }
  let slot = views.find((v) => v.canvasSlot)?.canvasSlot
  // The column stands, hidden, around a slot for lists not in yet, and shows
  // once one of them has something in it.
  let asided = views.find((v) => v.column || v.aside)
  let lists = !asided?.column
    ? []
    : listed
    ? besides(listed, at, asided.here, false)
    : [later('other')]
  let aside = asided && (asided.aside || asided.activity || lists.length)
    ? asided
    : undefined
  let shown = viewOf(space, page, page == aside)
  // A kept view owns its search and tabs together, even with an app open.
  let controls = (part: 'search' | 'tabs') =>
    views.flatMap((v) => {
      let here = v.chat ?? v.here
      return pageParts(v[part], {
        [PART]: here,
        'data-key': `${part}:${v.snapshot ? v.current[0] : here}`,
        hidden: v != page,
      })
    })
  let content = views.map((v) =>
    h(
      'section',
      {
        className: 'Talk_View',
        ...viewAttrs(
          v == page ? shown : viewOf(space, v, v == aside),
          v == page,
        ),
      },
      v.main,
      v.script
        ? h('div', { dangerouslySetInnerHTML: { __html: v.script } })
        : null,
    )
  )
  return shell(
    env,
    `${esc(page.title)} · ${esc(space.operator)}`,
    null,
    page.status,
    html(frame({
      friends: who.person && !who.visit
        ? { person: who.person, apex: apex(env) }
        : undefined,
      sidecar: beside.panes?.sidecar,
      blockers: who.person && !who.visit
        ? {
          space: space.eid,
          slug: space.slug,
          title: space.title,
          person: who.person,
        }
        : undefined,
      side: talkSide(env, space, who, beside, {
        plus,
        current: page.current,
        app: page.app?.slug,
        here: page.here,
      }),
      back: pageParts(page.back, { [PART]: page.here }),
      title: page.heading ?? page.title,
      sub: shown.sub,
      updates: { plus, count: countOf(beside.waiting) },
      search: controls('search'),
      tools: [page.app ? showing(page.app) : null, ...controls('tabs')],
      content: [
        conversationFrame([space, ...beside.spaces ?? []]),
        manageFrame(space),
        deskTemplate(accountFrame, { body: true }),
        beside.admin && deskTemplate(adminFrame, { body: true }),
        content,
      ],
      contentScroll: page.chat ? 'end' : undefined,
      aside: aside
        ? {
          label: 'conversation panel',
          mark: aside.mark,
          description: aside.asideDescription,
          content: [
            aside.aside,
            aside.activity,
            lists.length ? talkBeside(lists, !!listed) : null,
          ],
          shut: beside.panes?.shut,
          width: beside.panes?.width,
          back: page.here,
          hidden: aside != page,
        }
        : undefined,
      beside: [
        page.canvas,
        slot && h('template', { [SLOT]: JSON.stringify(slot) }),
      ],
      class: ['Talk', page.app && 'Talk-app', ...shown.marks]
        .filter(Boolean).join(' '),
      skip: page.skip,
    })) +
      (listed ? '' : lateScript(
        `${at}?${new URLSearchParams({ lists: '1', back: page.here })}`,
      )),
    { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
    FRAMED,
    installable(space) + (page.chat ? chatPreloads(env) : ''),
    { later: rest, skin: beside.panes?.skin },
  )
}

// What a press on a link to a chat page draws at once, in the press's own
// frame, while its page comes (@yaks/ui/navigate `FRAME`): another of this
// space's (a helper's conversation, an app beside the chat), or another
// space's Operator from the side's space picker. A page the tab has not held
// waits on the Operator, often for a second or more.
let conversationFrame = (spaces: Pick<Space, 'slug'>[]) =>
  h(
    'template',
    {
      key: 'frame',
      [FRAME]: [
        ...new Set(spaces.map((s) => chatPath(s.slug, '').replace(/\/$/, ''))),
      ].join(' '),
    },
    h(
      'section',
      { className: 'Talk_View' },
      h(Loading, { state: 'conversation' }),
    ),
  )

// What a press on Manage draws at once while its page comes, as a press from
// one Manage page to another does (desk-pages.ts): the page the tab has not
// held waits on the server. Behind `conversationFrame`, whose chat paths lie
// under Manage's and which the first frame to match draws.
let manageFrame = (space: Space) =>
  deskTemplate({
    paths: [`${MANAGE}/${encodeURIComponent(space.slug)}`],
    eyebrow: space.title || space.slug,
    content: h(Loading, { state: 'manage' }),
  }, { body: true })

// Every space's Updates, opened from `space`.
let allAt = (space: Space) => `${ALL}?in=${encodeURIComponent(space.slug)}`

// How `page` is shown as one of its page's views (@yaks/platform/talk-views):
// at its address, or a chat's without the app beside it, which is chosen
// apart (@yaks/platform/app-canvas-browser); the side's link it lights; and
// the frame marked where a helper is zoomed in on.
let viewOf = (space: Space, page: TalkPage, aside: boolean): TalkView => {
  let all = page.current.includes('all')
  return {
    here: page.chat ?? page.here,
    link: all
      ? allAt(space)
      : page.current.includes('updates')
      ? talkPath('updates', space.slug)
      : page.current.includes('dashboard')
      ? dashboardPath(space.slug)
      : chatPath(space.slug),
    title: page.title,
    sub: page.sub ?? whoseOf(space),
    page: `${page.title} · ${space.operator} · yaks.app`,
    skip: page.skip,
    aside,
    all,
    ...page.snapshot ? { snapshot: true } : {},
    marks: page.back ? ['Talk-zoomed'] : [],
  }
}

// What the page says where the lists that wait on the person could not be
// read after it was drawn.
let UNREAD = html(
  h(
    'p',
    null,
    'Operator lists could not be loaded. Reload the page to try again.',
  ),
)

// Add `lists`, the rows of the person's servers' lists that wait on them, to
// the side's Updates badges (@yaks/dashboard/places `Across`), and `app`
// to the installed page's icon.
let addWaiting = (lists: string | null, app = lists) => `
${
  lists
    ? `for (let badge of document.querySelectorAll('[data-plus]')) {
  let plus = Number(badge.dataset.plus) + ${lists}
  badge.dataset.plus = String(plus)
  if (badge.dataset.count == null) continue
  let n = Number(badge.dataset.count) + plus
  badge.textContent = n || ''
  badge.hidden = !n
}`
    : ''
}
let offer = document.querySelector('[data-alerts-offer][data-badge]')
if (offer) navigator.setAppBadge?.(Number(offer.dataset.badge) + ${app})?.catch(() => {})
`

// The script of a page drawn before the person's lists were in (`talkPage`):
// it reads them from `from` (`?lists`), puts each part in its slot
// (`later`), shows the column beside the conversation where it now holds
// something, and adds the rows that wait to the bell and the installed
// page's icon.
let lateScript = (from: string) =>
  html(run(`
if (document.querySelector('[data-operator-lists]')) fetch(${
    JSON.stringify(from)
  }, { signal }).then((r) => r.ok ? r.json() : null).catch(() => null).then((got) => {
if (signal.aborted) return
for (let slot of document.querySelectorAll('[data-operator-lists]')) {
  let made = document.createElement('template')
  made.innerHTML = got ? got[slot.dataset.operatorLists] ?? '' : slot.dataset.operatorLists == 'waits' ? ${
    JSON.stringify(UNREAD)
  } : ''
  slot.replaceWith(made.content)
}
if (got) {
  let lists = document.querySelector('.Talk_Lists')
  if (lists?.children.length) lists.hidden = false
  ${addWaiting('got.waiting')}
}
})`))

// What a new chat offers to start with, each a few words the box is filled
// with for the person to finish: an app made, one of theirs changed, a
// problem, and what the Operator can do.
let starts = (operator: string, apps: Beside['apps'] = []) =>
  [
    ['Make a new app', 'Make me an app for '],
    ...apps.slice(0, 1).map((a) => [
      `Change ${a.title || a.slug}`,
      `In ${a.title || a.slug}, `,
    ]),
    ['Something isn’t working', 'Something isn’t working: '],
    [`What can ${operator} do?`, 'What can you do for me?'],
  ].map(([label, say]) => h(Button, { type: 'button', 'data-say': say }, label))

// A helper's page is zoomed in from the conversation that started it. Its
// bar is one line: the way back out to that conversation, then the helper's
// title after the pip saying how it stands; the rest of its row (when it
// began or ended, what it came to, its model) is its aside's
// (operator-aside.ts `Self`). The box's Stop stops it while it works, which
// that conversation hears as the person's own (operator.ts `stop`).
let backOut = (parent: HelperPage['parent']) => {
  let label = `Back to ${parentName(parent)}`
  return h(IconButton, {
    href: parent.href,
    className: 'Talk_Out',
    mod: 'quiet',
    of: icons['arrow-left'],
    label,
    'aria-label': label,
  })
}

let helperTitle = (title: string, self?: HelperLine) =>
  self
    ? [
      h('span', { 'data-mark': '' }, h(Mark, { standing: self.standing })),
      ' ',
      title,
    ]
    : title

// The conversation a helper's page zooms out to.
let parentName = (parent: HelperPage['parent']) =>
  parent.asked ? `the helper “${parent.asked}”` : 'your conversation'

// What a chat says before anything is in it: what it is for, in a heading
// and a line.
/** A conversation as its pages draw it, the chat app and the admin's: the
 * Builder object's drawing (`conversationOf`), or `empty` in its place. */
export let column = (html: string, empty: Node = null) =>
  h(Transcript.History, {
    mod: 'flow',
    className: 'Talk_Column',
    'data-conversation': '',
    'aria-live': 'polite',
    ...html ? { dangerouslySetInnerHTML: { __html: html } } : {},
  }, html ? undefined : empty)

let hello = (heading: string, said: string, plain?: string[]) =>
  h(
    Empty,
    {
      className: 'Talk_Hello',
      mod: 'welcome',
      'data-canvas-greeting': plain && JSON.stringify(plain),
    },
    h(Empty.Title, { mod: 'welcome' }, heading),
    h('p', null, said),
  )

// Lists not in yet when a page is drawn: a page draws without them.
let LATER = Promise.resolve(null)

// The person's lists that wait on them, or the others, each that holds
// something, drawn for the page `here`, whose choices are sent to `at`.
let besides = (listed: Listed[], at: string, here: string, waits: boolean) =>
  listed.filter((l) => l.waits == waits)
    .map((l) => listOf(l, `${at}?asks=1`, here))
    .filter((node) => node != null)

// Where lists not in yet are put once the page has them (`lateScript`):
// those that wait on the person in their Updates, the others beside the
// conversation. It says nothing while they are read.
let later = (part: 'waits' | 'other') =>
  h('div', { 'data-operator-lists': part })

// The person's servers' lists, read from now and never holding a page back:
// `drawn` gives them where they are in by the time it is drawn, or null,
// which the page reads after (`lateScript`). `listing` is how many lists
// there are and where their ids open.
let reading = (env: Env, space: Space, who: Who) => {
  let listing = listingOf(env, who.person, space.eid)
  let read = listing.then((l) => l.size ? l.read() : [])
  return {
    listing,
    drawn: async () => {
      if (!(await listing).size) return []
      let got = await Promise.race([read, LATER])
      // The page reads them again; this read's own failure is told there.
      if (!got) read.catch(() => {})
      return got
    },
  }
}

/**
 * One conversation with the Operator in its chat app, a page of its own
 * (@yaks/platform/routes `chatPath`): the product's side (`side`) with the person's chats
 * in it, newest first, behind the menu; the conversation filling the page,
 * what it is doing now under it; the box to write in at the foot, with Stop
 * while it works; and beside it the person's lists that do not wait on
 * them (talk-beside.ts), whichever conversation is open. `open` is a task, a request no task has
 * taken yet, or `new`, which greets the person by name and over the box
 * offers a few ways to start, the box where it always sits.
 *
 * Beside it, the app the address names (`chosen`, the side's `aboutPath`),
 * of those the person may open, and no other: nothing stored opens one.
 * With none named, the page goes to the app the Operator starts as they
 * watch (`following`). A new chat
 * about an app asks what should change in it, and the words sent say which
 * page and app are open (operator-view.ts `onPage`). With `from`, it draws
 * its entries past that seq too, so a link to an old entry (`#row-<entry>`,
 * @yaks/platform/views `chatAt`) finds it on the page.
 */
export let chatPage = async (
  env: Env,
  space: Space,
  who: Who,
  open: string,
  side: Beside | Promise<Beside> = {},
  chosen?: string | null,
  from?: number,
  c: Clock = clock(),
  tab?: string | null,
  deferUpdates = false,
) => {
  let [chat, beside] = await Promise.all([
    chatParts(env, space, who, open, side, chosen, from, tab, deferUpdates),
    side,
  ])
  if (chat instanceof Response) return chat
  return c.measure('render', () => talkPage(env, space, who, beside, chat))
}

let openingFrame = async (
  [env, space, who, open, side, chosen, from, c, tab]: Parameters<
    typeof chatPage
  >,
  contents?: Promise<string>,
) => {
  let beside = await side ?? {}
  return (c ?? clock()).measure('render', () =>
    talkPage(
      env,
      space,
      who,
      beside,
      openingParts(
        env,
        space,
        who,
        open,
        beside,
        chosen,
        from,
        tab,
        !!contents,
      ),
      [],
      contents ? { contents } : undefined,
    ))
}

/** The opening frame for a page fetch. Its conversation loads once drawn. */
export let chatFrame = (...args: Parameters<typeof chatPage>) =>
  openingFrame(args)

/** The main chat's frame and conversation in one response, with the frame
 * first so the browser can draw it and start loading the chat's modules. */
export let openingChat = (
  ready: (() => void) | undefined,
  ...args: Parameters<typeof chatPage>
) => {
  let [env, space, who, open, side, chosen, from, c, tab] = args
  let later = chatPage(env, space, who, open, side, chosen, from, c, tab, true)
    .then(async (res) => {
      if (!res.ok) {
        await res.body?.cancel()
        return ''
      }
      let html = await res.text()
      ready?.()
      return `<script type="application/json" data-operator-answer>${
        script(html)
      }</script>`
    }).catch((error) => {
      caught(error, {
        request: 'Operator conversation open',
        space: space.eid,
      })
      return ''
    })
  return openingFrame(args, later)
}

let askingAt = (
  env: Env,
  space: Space,
  here: string,
  app?: MarkedApp,
): Asking => ({
  at: managePath('operator', space.slug),
  here,
  operator: space.operator,
  ...(app && {
    app: {
      slug: app.slug,
      title: app.title,
      origin: chatApp(env, space.slug, app),
    },
  }),
  base: url(env),
  request: crypto.randomUUID(),
  count: COUNT,
  reads: READ,
  voice: true,
})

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
  let at = managePath('operator', space.slug)
  let talked = await conversationOf(env, space, who, at, '')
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

let askBox = (
  space: Space,
  who: Who,
  conversation: string,
  asking: Asking,
  place: string,
) => {
  let scope = `${space.eid}:${who.person}:${conversation}`
  return [
    h('div', {
      className: 'Talk_Ask',
      'data-key': scope,
      'data-ask': '',
      'data-early-draft': scope,
    }, h(Ask, { asking, place })),
    h('script', {
      dangerouslySetInnerHTML: {
        __html: `${earlyDraftScript()};${liftScript()}`,
      },
    }),
  ]
}

let canvasSlotAt = (
  env: Env,
  space: Space,
  person: string,
  here: string,
): CanvasSlot => ({
  here,
  at: `https://${spaceHost(env, space.slug)}`,
  operator: space.operator,
  person,
  space: space.eid,
})

let openingParts = (
  env: Env,
  space: Space,
  who: Who,
  open: string,
  beside: Beside,
  chosen?: string | null,
  from?: number,
  tab?: string | null,
  streaming = false,
): TalkPage => {
  let primary = open == 'new'
  let app = chosen ? beside.apps?.find((a) => a.slug == chosen) : undefined
  let chat = chatPath(space.slug, open)
  let here = app ? aboutPath(space.slug, app.slug, open, tab) : chat
  let query = new URLSearchParams({ conversation: '1' })
  if (app) query.set('app', app.slug)
  if (app && tab) query.set('tab', tab)
  if (from != null) query.set('from', String(from))
  let full = `${chat}?${query}`
  query.set('conversation', 'html')
  let plain = `${chat}?${query}`
  let aside = { turn: null, helpers: [] }
  let find = conversationSearch()
  return {
    // The person's one conversation is called the same before it is in.
    title: primary ? CONVERSATION : space.operator,
    status: 200,
    listed: [],
    current: [open],
    here,
    chat,
    column: true,
    search: find.search,
    main: [
      find.results,
      column(
        '',
        h(
          'div',
          {
            'data-operator-opening': full,
            'data-operator-stream': streaming ? '' : undefined,
            'data-operator-thread': primary ? undefined : '',
            'data-yak-loading-stage': 'unbound',
            'data-person': who.person,
            'data-space': space.eid,
          },
          h(
            Loading,
            { state: 'conversation', 'data-operator-loading': '' },
            'Loading conversation…',
          ),
          h('noscript', null, h('a', { href: plain }, 'Open conversation')),
        ),
      ),
      primary
        ? askBox(space, who, open, askingAt(env, space, here, app), '')
        : null,
    ],
    skip: primary
      ? ['#ask', 'Skip to the message box']
      : ['#content', 'Skip to content'],
    script: `<script type="module" async src="${
      asset(env, '_operator-opening.js')
    }"></script>${preloads(['_operator-opening.js'])}`,
    // The pane the conversation's page draws, as far as it is known before
    // the conversation is in: the ways to reach the Operator and the fold
    // of connected agents. What the read brings goes below them.
    aside: beside.ways && h(Aside, {
      aside,
      now: Date.now(),
      reach: h(Reaching, { space, ways: beside.ways, here }),
    }),
    activity: who.person && !who.visit ? h(ConnectedAgents, null) : undefined,
    app,
    canvasSlot: who.person
      ? canvasSlotAt(env, space, who.person, chat)
      : undefined,
    canvas: app && who.person
      ? canvasOf(env, space, who.person, beside, app, tab)
      : undefined,
  }
}

// What a chat draws, or where its address sends the person: the conversation
// as its page holds it.
let chatParts = async (
  env: Env,
  space: Space,
  who: Who,
  open: string,
  side: Beside | Promise<Beside> = {},
  chosen?: string | null,
  from?: number,
  tab?: string | null,
  deferUpdates = false,
): Promise<Response | TalkPage> => {
  let at = managePath('operator', space.slug)
  let primary = open == 'new'
  // The space's address opens the person's one conversation, and a new chat
  // only until they have one (T-141349).
  // Their lists are read with every conversation, at once with it, and
  // never hold it back (`reading`).
  let lists = reading(env, space, who)
  let [talked, newcomer, { mentions }, alerting, declined, beside] =
    await Promise.all([
      lists.listing.then((l) =>
        conversationOf(env, space, who, at, open == 'new' ? '' : open, {
          updates: !deferUpdates,
          activity: true,
          ...chosen && SLUG.test(chosen) ? { app: chosen } : {},
          mentions: l.mentions ?? null,
          ...from != null && Number.isFinite(from) ? { from } : {},
        })
      ),
      who.person ? directoryOf(env.STORE).newcomer(who.person) : false,
      lists.listing,
      who.person ? directoryOf(env.STORE).alerts(who.person) : null,
      who.person ? directoryOf(env.STORE).alertsDeclined(who.person) : null,
      side,
    ])
  let listed = await lists.drawn()
  let news = talked.updates ?? { waiting: 0, needs: 0 }
  // Their one conversation, as the store names it: what an empty `open` asks
  // for (operator-host.ts `/operator/conversation`).
  let root = talked.root
  // The person's one conversation is at the space's address, and its own
  // address sends them there, as links to it from before still do.
  if (open == root && talked.title) {
    let home = new URL(chatPath(space.slug), url(env))
    if (chosen) home.searchParams.set('app', chosen)
    if (chosen && tab) home.searchParams.set('tab', tab)
    if (from != null) home.searchParams.set('from', String(from))
    return new Response(null, {
      status: 303,
      headers: { location: home.pathname + home.search },
    })
  }
  if (open == 'new' && talked.title) open = root
  let fresh = open == 'new'
  let first = beside.name?.trim().split(/\s+/)[0]
  let follows = following(!!newcomer)
  let app = chosen ? beside.apps?.find((a) => a.slug == chosen) : undefined
  // This page's address, which the words written on it name.
  let shown = open == root ? 'new' : open
  let here = app
    ? aboutPath(space.slug, app.slug, shown, tab)
    : chatPath(space.slug, shown)
  let operator = space.operator
  let welcome: [string, string] = [
    `What can I do for you${first ? `, ${first}` : ''}?`,
    `Ask ${operator} to make an app, change one, or find something out. You can send a photo or a document too.`,
  ]
  let greeting = !fresh
    ? hello(
      'Conversation unavailable',
      `The conversation may have been removed. Find older chats in Manage, with ${operator}’s settings.`,
    )
    : app
    ? hello(
      appQuestion(app),
      `Ask ${operator} for a change and watch the app preview update beside the chat.`,
      welcome,
    )
    : hello(...welcome, welcome)
  let waysToStart = fresh && h(
    'div',
    { className: 'Talk_Starts', role: 'group', 'aria-label': 'Ways to start' },
    starts(operator, beside.apps),
  )
  // The box, where the page has one (operator-box.ts): on a helper's page
  // the words still go to the person's conversation. Each conversation keeps
  // its own draft.
  let boxed = fresh || !!talked.title
  let find = boxed ? conversationSearch() : null
  let chat = chatPath(space.slug, shown)
  let canvasSlot: CanvasSlot | undefined = who.person && boxed
    ? canvasSlotAt(env, space, who.person, chat)
    : undefined
  let asking: Asking = {
    ...askingAt(env, space, here, app),
    ...talked.record ? { thread: shown } : {},
    ...talked.helper ? { to: chatPath(space.slug) } : {},
    inline: fresh,
  }
  let place = 'operator:' + (talked.begun || open)
  let reach = !talked.helper && !!beside.ways
  let happening = talked.aside ?? { turn: null, helpers: [] }
  let work = talked.activity
    ? h(ActivityLists, {
      data: talked.activity,
      space: space.slug,
      reader: beside.name,
    })
    : null
  let agents = boxed && who.person && !who.visit && !talked.helper
    ? h(ConnectedAgents, null)
    : null
  let title = fresh ? CONVERSATION : talked.title || 'Conversation unavailable'
  let skip: [string, string] = fresh || talked.title
    ? ['#ask', 'Skip to the message box']
    : ['#content', 'Skip to content']
  return {
    // The chat is the Operator's, an app open beside it or not.
    title,
    ...talked.helper
      ? {
        back: backOut({
          ...talked.helper.parent,
          href: talked.helper.parent.eid == root
            ? chatPath(space.slug)
            : talked.helper.parent.href,
        }),
        heading: helperTitle(talked.title, talked.aside?.self),
      }
      : {},
    status: fresh || talked.title ? 200 : 404,
    current: [shown, talked.task],
    here,
    listed,
    column: true,
    skip,
    search: find?.search,
    main: [
      find?.results,
      // The conversation is drawn by the Builder object (operator-view.ts
      // `talk`).
      // Their address, which signs them in by a code and keeps the space,
      // its apps and this chat as theirs, back on this page (identity.ts
      // `landed`, newcomer.ts `keep`).
      newcomer
        ? keepCard({
          title: 'Open this build on any device',
          says:
            "Add your email and we'll send you a sign-in code for this app and chat.",
          back: here,
          className: 'Talk_Keep',
        })
        : null,
      talked.html ? column(talked.html) : column('', greeting),
      // Pending until the chat script mounts the conversation, which marks
      // how far it came: a page whose script never starts says so and is
      // reported (@yaks/tracker's loading watch).
      h(Loading, {
        state: 'chat',
        quiet: true,
        'data-yak-loading-stage': 'drawn',
        'data-operator-mount': asking.request,
      }, 'Starting the conversation…'),
      fresh
        ? h('template', { 'data-talk-starts': '' }, app && waysToStart)
        : null,
      !app && waysToStart,
      fresh || talked.title
        ? alertsOffer(
          at,
          who.person ? pushKey(env) : null,
          alerting == 'push',
          waitsOf(listed ?? []) + news.needs,
          !!declined,
        )
        : null,
      boxed && !talked.helper ? h(VoiceControls, { operator }) : null,
      boxed ? askBox(space, who, shown, asking, place) : null,
    ],
    // What it is doing now and the helpers it set going, at the top of the
    // aside (operator-aside.ts), and below them the ways to reach it
    // (operator-ways.ts), but on a helper's page, which is about the helper;
    // and their summary on the bar's button to it.
    aside: talked.aside || beside.ways
      ? h(Aside, {
        aside: talked.aside ?? { turn: null, helpers: [] },
        now: Date.now(),
        reach: reach && h(Reaching, { space, ways: beside.ways!, here }),
      })
      : undefined,
    mark: h(Glance, { aside: happening }),
    asideDescription: glanceOf(happening).label,
    // The fold its opening frame drew first, then what the conversation's
    // read brought, below it: nothing drawn at first moves.
    activity: work || agents ? [agents, work] : undefined,
    script: chatScript(
      (name) => asset(env, name),
      talked.aside ?? { turn: null, helpers: [] },
      at,
      who,
      space,
      open,
      root,
      boxed ? { asking, place } : null,
      follows,
      talked.standing,
      asking.request,
      mentions,
      primary,
      deferUpdates ? talked.task : undefined,
      threadChat(env.OPERATOR_THREAD_SPACES, space.eid),
      // Neither the person's conversation nor a session's own address: the
      // request a send opened the page at.
      !fresh && !!talked.title && open != root && open != talked.task,
    ),
    chat,
    app,
    canvasSlot,
    canvas: app && who.person
      ? canvasOf(env, space, who.person, beside, app, tab)
      : undefined,
  }
}

// The app beside the chat as its view draws it (@yaks/platform/app-canvas-view):
// its head and live preview from the side's row of it, which the page carries,
// and what it is made of once the page graph's read of it is in.
let canvasOf = (
  env: Env,
  space: Space,
  person: string,
  beside: Beside,
  app: MarkedApp,
  tab?: string | null,
) => {
  let view: CanvasRoot = {
    at: `https://${spaceHost(env, space.slug)}`,
    operator: space.operator,
    app,
    tab,
    person,
    space: space.eid,
  }
  let rows = appRows(person, space.eid, beside.apps ?? [])
  return [
    appCanvas(view, undefined, canvasAttrs(view)),
    h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
    }),
  ]
}

type Seat = SeatOf<Who>

// Who reads a space's Updates page, and what its cards are drawn with.
let updatesFor = (env: Env, space: Space, who: Who): UpdatesPage => ({
  cards,
  apex: apex(env),
  person: who.person ?? '',
  space: spotOf(space),
  column: 'Talk_Column',
})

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
  let at = managePath('operator', space.slug)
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
        lists: besides(listed, at, here, true),
      }),
    }, [chat]))
}

// The space's Updates as a view of a page opened at another of its views:
// their cards drawn in the browser from the tab's page graph, their lists
// put in their slot with the page's.
let updatesBeside = (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
  listed: Listed[] | null,
): TalkPage => {
  let at = managePath('operator', space.slug)
  let here = talkPath('updates', space.slug)
  return {
    title: 'Updates',
    status: 200,
    listed,
    current: ['updates'],
    here,
    skip: ['#content', 'Skip to content'],
    ...updatesColumn(updatesFor(env, space, who), {
      base: here,
      day: daySlot({
        person: who.person ?? '',
        space: space.eid,
        friends: ownSpace(space, who, beside),
      }),
      lists: listed ? besides(listed, at, here, true) : later('waits'),
    }),
  }
}

// The day's lines of a space's Updates (@yaks/platform/updates-day), read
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

// Whether `space` is the person's own, which their Updates there say their
// friends on yaks.app now in: the one they own
// and open first, else the first they own.
let ownSpace = (space: Space, who: Who, beside: Beside) => {
  let owned = (beside.spaces ?? []).filter((s) => s.owner)
  return who.role == 'owner' &&
    (owned.find((s) => s.own) ?? owned[0])?.eid == space.eid
}

// Every space's Updates as a view of a page opened at another of its views:
// their cards drawn in the browser from the tab's page graph, for each space
// the side offers.
let allBeside = (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
): TalkPage => {
  let here = allAt(space)
  return {
    title: 'All updates',
    status: 200,
    listed: null,
    current: ['all'],
    here,
    skip: ['#content', 'Skip to content'],
    ...allUpdatesColumn(updatesFor(env, space, who), {
      base: here,
      back: ALL,
      spaces: (beside.spaces ?? []).map((s) =>
        spotOf({ ...s, operator: s.operator ?? space.operator })
      ),
    }),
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
      waiting ? run(addWaiting(null, String(waiting))) : null,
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

let dashboardAt = (env: Env, space: Space, who: Who): DashboardView => ({
  person: who.person ?? '',
  space: {
    eid: space.eid,
    slug: space.slug,
    title: space.title,
    operator: space.operator,
  },
  at: `https://${spaceHost(env, space.slug)}`,
  chat: chatPath(space.slug),
  updates: talkPath('updates', space.slug),
})

/** How long a Dashboard's document waits on its Operator's part, its fixes
 * and Updates, before it is sent without them. */
export let ACTIVITY_WAIT = 500

// When opened at its own address, the Dashboard draws its apps and ask box
// first. Beside another view, its frame stands until the browser shows it.
let dashboardOn = (
  view: DashboardView,
  rows: Bundle[] | null,
  activity?: Node,
  offered?: Node,
  deferred = false,
): TalkPage => ({
  title: 'Dashboard',
  sub: new URL(view.at).host,
  status: 200,
  listed: null,
  current: ['dashboard'],
  here: dashboardPath(view.space.slug),
  search: dashboardSearch(),
  skip: ['#content', 'Skip to content'],
  main: h(
    'div',
    {
      id: 'dashboard',
      className: 'Dash',
      'data-view': 'dashboard',
      [DASHBOARD]: JSON.stringify(view),
      [DASHBOARD_DEFERRED]: deferred ? '' : undefined,
    },
    activity
      ? [
        ...dashboardPanels(
          view,
          dashboardOpening(view, rows ?? [], !rows),
          offered,
        ),
        activity,
      ]
      : dashboardView(view, dashboardOf(view, rows ?? [], !rows)),
  ),
})

/** A space's Dashboard (@yaks/platform/dashboard-view), at its own address,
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
      waiting ? run(addWaiting(null, String(waiting))) : null,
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

/** A space's Matches (@yaks/platform/operator-matches-view), beside the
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

/** A version of one of the space's apps (@yaks/platform/version-view),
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

// The chat app's script: the box mounted over what the server drew
// (operator-box.ts), its words the person's drafts and where they and Stop
// go, talking instead of typing, and the conversation kept current from its
// row in the tab's page graph (@yaks/platform/operator-talk), each step's
// lines drawn from the entries its frame sends (operator-talk.ts). Its
// modules are imported at their bytes' addresses (`file`), which a browser
// keeps for good, so opening the page again asks for none of them.
let chatScript = (
  file: (name: string) => string,
  now: Asided,
  at: string,
  who: Who,
  space: Space,
  open: string,
  root: string,
  boxOf: { asking: Asking; place: string } | null,
  follows: Follows,
  standing: string,
  visit: string,
  mentions?: string,
  primary = false,
  counts?: string,
  threaded = false,
  sent = false,
) =>
  `<script type="module" data-operator-chat="${visit}">
import { follow } from '${file('follow.js')}'
import { frames } from '${file('frames.js')}'
import { afterPaint, approvalPress, asideDrawn, browserDrafts, confirmedOf, contactConfirm, dates, entryPresses, glanceDrawn, heed, helperDrawn, keepTurn, keptOffline, leaving, long, markDrawn, menus, mountAsk, mountConnected, mountTalk, operatorAt, operatorReading, operatorRetry, operatorScreen, operatorStop, ordered, pageDrafts, pageGo, pageTalk, pressedOf, readConversation, readingOf, refreshing, rememberChat, rereading, selfDrawn, showError, showing, takeEarlyDraft, takeTurn, turnClock } from '${
    file('_talk.js')
  }'
import words from '${file('_words.js')}'
import { mountVoice, moveVoice } from '${file('voice.js')}'
// Imports may arrive after a second navigation has already replaced this page,
// and a conversation standing hidden as one of its page's views starts when
// a press first shows it, and runs on while another view shows
// (@yaks/platform/talk-views).
// A view shown in place runs its script again where it has not started yet
// (@yaks/platform/talk-views \`STARTED\`), and a swap may have run it just
// before, so two copies can run over one page: the first to run starts the
// conversation and marks the script, and a later copy finds it marked and
// leaves it be. Two copies mounted over one box each drew it, and React,
// taking it down as the page was left, found its nodes gone.
let mount = document.querySelector('[data-operator-mount="${visit}"]')
let shown = document.querySelector('script[data-operator-chat="${visit}"]:not([hidden] *)')
let started = shown?.hasAttribute('data-started') ? null : shown
if (!shown?.hasAttribute('data-started')) mount?.setAttribute('data-yak-loading-stage', started ? 'started' : 'ran out of sight')
if (started) {
started.setAttribute('data-started', '')
let signal = leaving(document)
let agents = document.querySelector('[data-connected-agents]')
if (agents && ${JSON.stringify(who.person)}) {
  signal.addEventListener('abort', mountConnected(agents, ${
    JSON.stringify(who.person)
  }), { once: true })
}
${
    counts != null
      ? `requestAnimationFrame(() => requestAnimationFrame(async () => {
  if (signal.aborted) return
  try {
    let response = await fetch(${
        JSON.stringify(`${at}?counts=${counts}`)
      }, { signal })
    if (!response.ok) throw new Error('The Operator’s Update counts could not be read: ' + response.status)
    let got = await response.json()
    if (signal.aborted) return
    ${addWaiting(null, 'got.needs')}
    if (offer) offer.dataset.badge = String(Number(offer.dataset.badge) + got.needs)
  } catch (error) {
    if (!signal.aborted) globalThis.reportError?.(error)
  }
}))`
      : ''
  }
let timers = new Set()
let cancel = (id) => { clearTimeout(id); timers.delete(id) }
let after = (fn, ms) => {
  if (signal.aborted) return
  let id = setTimeout(() => { timers.delete(id); fn() }, ms)
  timers.add(id)
  return id
}
let open = ${JSON.stringify(open)}
let root = ${JSON.stringify(root)}
let chats = ${JSON.stringify(chatPath(space.slug, ''))}
menus(document, signal)
let box = document.querySelector('[data-conversation]')
let keepChat = ${
    primary
      ? `rememberChat(box, '${space.eid}', '${who.person}', signal)`
      : '() => {}'
  }
// An id in a line drawn here opens where the person's server says
// (\`mentions\`), as it does in the lines the page came drawn with.
let mentions = ${JSON.stringify(mentions ?? '')}
// The conversation, mounted over what the server drew (operator-talk.ts): it
// stays at the newest line until the person scrolls up to read, when Newest
// shows and takes them back; earlier lines than the page holds are read when
// they ask for them. Where the page keeps a layer over it (the side's
// \`#menu\`, the app's \`#app\` on a phone) is public/follow.js's.
let content = document.getElementById('content')
follow(globalThis, box, content, signal)
// How long the page waits on its door before giving up and asking again, so
// a request the network holds unanswered fails in seconds.
let WAIT = 10_000
// What the page says goes under its box (\`boxed\`, mounted once its drafts are).
let boxed
let failed = (words) => { if (!signal.aborted) boxed?.set({ said: '', error: words }) }
let failure = (words) => (error) => {
  if (signal.aborted) return
  globalThis.reportError?.(error)
  failed(words)
}
let failedSend = 'The message could not be sent. Your draft is kept. Try again.'
// The person's drafts in the Operator's store, held in the tab's page graph
// (@yaks/platform/operator-drafts): heard as each change lands, from this
// page or another, and answered again whenever the page graph's socket opens
// again. They are never read on a timer: what is typed here is kept on the
// device and written whether or not a read answered.
// While its socket cannot reach the store, the page says the draft is kept.
let page = pageDrafts('${space.eid}', '${who.person}')
let store = operatorAt(location.origin + '${at}', signal)
// A page opened by a send is at the send's request, and lends its screen.
let screen = operatorScreen(document, '${at}', ${
    sent ? 'open' : 'undefined'
  }, signal)
let unheard = keptOffline(page.connected, () => boxed, { wait: WAIT })
// A draft sent with the words it holds is spent by the same request that
// takes the words in.
let submission
let turns = turnClock((part) => {
  navigator.sendBeacon?.('${at}?turn-timing=1', JSON.stringify(part))
})
let sentAt = takeTurn(window, '${space.eid}', '${who.person}', open)
if (sentAt != null) turns.resume(open, sentAt)
let draftClient = {
  ...page.store,
  apply: async (bundles) => {
    if (!submission || !bundles.some((row) => row.entity.eid == submission.get('request'))) {
      return page.store.apply(bundles).catch(() => { throw new Error('Your draft could not sync. A recovery copy is kept on this device.') })
    }
    let sent = submission; submission = undefined
    sent.set('draft', JSON.stringify(bundles))
    let response = await fetch('${at}', {
      method: 'POST', body: sent,
      headers: { '${BROWSER_ZONE}': Intl.DateTimeFormat().resolvedOptions().timeZone },
    })
    if (!response.ok) {
      throw new Error('Sending a message failed (' + response.status + ')')
    }
    turns.received(String(sent.get('request')))
    return response.json()
  },
}
let drafts = browserDrafts(draftClient, '${space.eid}:operator', { by: '${who.person}', report: failure('The draft could not sync. A copy is kept on this device.'), line: page.line, writer: crypto.randomUUID() })
signal.addEventListener('abort', unheard, { once: true })
// The box (operator-box.ts), mounted over what the server drew: what is sent
// goes to this page's door, and Stop to its store. It sits over the foot
// of the pane the conversation scrolls in, so the conversation's Newest stands
// above it (\`--transcript-foot\`, @yaks/ui Transcript).
let given = ${script(boxOf)}
let selected = document.querySelector('[data-canvas-view]')?.dataset.canvasView
let selectedApp = selected && JSON.parse(selected).app || undefined
let appQuery = () => selectedApp?.slug ? '&app=' + encodeURIComponent(selectedApp.slug) : ''
if (given && selectedApp?.slug != given.asking.app?.slug) {
  let { pathname, search } = location
  given.asking = { ...given.asking, here: pathname + search, app: selectedApp }
}
let place = given?.place
let askRoot = given && started.closest('[data-talk-view]').querySelector('[data-ask]')
let field = askRoot?.querySelector('[name=say]')
let handed = askRoot && takeEarlyDraft(askRoot, (text) => drafts.restore(place, text), signal)
if (handed) await handed
if (!signal.aborted) {
let selection = field && field == document.activeElement
  ? [field.selectionStart, field.selectionEnd, field.selectionDirection]
  : null
boxed = given && mountAsk({
  root: askRoot,
  ...given,
  drafts,
  onSend: (b, replyTo) => send(b, replyTo),
  onStop: (b) => stop(b),
})
if (selection) field.setSelectionRange(...selection)
let sticky = askRoot?.querySelector('.Talk_Box')
// Written in the next frame, never in the observer's callback: the foot it
// sets can move the box it watches, and the browser reports that loop.
let footing = null
let foot = sticky && window.ResizeObserver && new ResizeObserver(() => {
  footing ??= requestAnimationFrame(() => {
    footing = null
    askRoot.closest('[data-talk-view]')?.style.setProperty('--transcript-foot', sticky.offsetHeight + 'px')
  })
})
foot?.observe(sticky)
signal.addEventListener('abort', () => {
  foot?.disconnect()
  if (footing != null) cancelAnimationFrame(footing)
}, { once: true })
// The conversation is threaded about the app chosen once the press's frame
// has painted the app beside it: drawing it again is most of a press's time,
// and a run of presses threads it once, about the last.
let focusing = false
document.addEventListener(${JSON.stringify(CANVAS_CHANGED)}, (e) => {
  boxed?.about(e.detail)
  selectedApp = e.detail.app
  moveVoice(new URL('${at}?voice=1' + appQuery(), location.href))
  if (focusing) return
  focusing = true
  afterPaint(window, () => {
    focusing = false
    if (!signal.aborted) talk?.focus?.(selectedApp)
  })
}, { signal })
let form = document.querySelector('#ask')
// A read of the conversation that fails is reported and tried again until it
// reads (@yaks/ux/refresh): what the person sees stands meanwhile.
let refresh = refreshing(() => read(), { signal })
// What the store answers one read of the conversation
// (@yaks/platform/operator-reading), or what failed, with its status and what
// the server said, for the tracker.
let talked = async (asked, what, reading = signal) => {
  let got = readingOf(await readConversation(
    '${at}/query?q=' + encodeURIComponent(operatorReading({ space: '${space.eid}', ...asked, app: selectedApp?.slug })), what, reading, { timeout: WAIT },
  ))
  if (!got) throw new Error(what + ' could not be read: the conversation is missing')
  return got
}
mount?.setAttribute('data-yak-loading-stage', 'mounting')
let talk = mountTalk({
  box,
  query: store.query,
  words,
  person: '${who.person}',
  mentions,
  pane: () => content,
  retry: async (request) => {
    await store.apply([operatorRetry(request, { chat: true })])
    await read()
    poll()
  },
  older: (before, reading) => talked({ open: talk.task(), before }, 'Earlier lines of the conversation', AbortSignal.any([signal, reading])).then((got) => got.read),
  threaded: { ...${
    script({
      root,
      operator: space.operator,
      space: space.slug,
      enabled: threaded,
    })
  }, app: given?.asking.app },
  // A fold's line is read where it was: in the earlier lines it came in, or
  // from where the page's reads start.
  unfold: async ({ line, chat, before }, reading) => {
    let start = selectedApp ? null : talk.from()
    let where = before != null ? { before } : { from: start }
    return (await talked({ open: talk.task(), line, chat, ...where }, 'A fold of line ' + line, AbortSignal.any([signal, reading]))).lines
  },
})
mount?.remove()
// The page can be used from here: its box takes words and its lines follow.
// A load's timings read this mark (@yaks/platform/browser-visit).
if (!performance.getEntriesByName('yak-usable').length) performance.mark('yak-usable')
window[Symbol.for('yaks.open')]?.ready()
let heading = document.querySelector('[data-title]')
// The conversation's title is its view's (@yaks/platform/talk-views), which
// a press showing it again names the page with, and the bar's while it shows.
let titled = (title) => {
  let view = box.closest('[data-talk-view]')
  if (view) {
    let was = JSON.parse(view.dataset.talkView)
    view.dataset.talkView = JSON.stringify({ ...was, title, page: title + was.page.slice(was.title.length) })
  }
  if (!view?.hidden) heading.textContent = title
}
// The app open beside the chat (T-140509) is drawn again from the page graph
// as the Operator works on it (@yaks/platform/app-canvas-browser), and its
// live preview loaded again when the Operator changes it.
let here = ${JSON.stringify(space.slug)}
let canvas = () => document.querySelector('[data-app]')
frames(globalThis, document, signal)
let ours = (apps = []) => apps.filter((c) => !c.space || c.space == here).map((c) => c.app)
let changing = (o) => {
  let app = canvas(), shown = app?.querySelector('[data-frame=live]')
  if (shown && ours(o.changed).includes(app.dataset.app)) shown.src = shown.getAttribute('src')
}
// Approve or Decline on an approval's card acts in place: the card says what
// came of it at once, and is drawn again as its row now stands.
let WAS = ${JSON.stringify(WAS)}
let APPROVAL = {
  done: 'Approved and done.',
  declined: 'Declined. Nothing was done.',
  failed: 'Approved, but it could not be done.',
  used: 'This was answered already.',
  gone: 'What this was for changed or is gone. Ask again.',
  theirs: 'Only the person it is for can answer this.',
}
document.addEventListener('click', async (event) => {
  let button = event.target.closest?.('[data-approval] [data-act]')
  if (!button) return
  let card = button.closest('[data-approval]')
  let said = card.querySelector('[data-approval-status]')
  let buttons = card.querySelectorAll('[data-act]')
  showError(card)
  for (let b of buttons) b.disabled = true
  said.textContent = button.dataset.act == 'approve' ? 'Approving…' : 'Declining…'
  try {
    let press = approvalPress({ approval: card.dataset.approval, digest: card.dataset.digest, act: button.dataset.act })
    let answer = pressedOf((await store.apply([press], { wait: null })).bundles)
    if (signal.aborted) return
    let refused = answer.state == 'failed' || answer.state == 'forbidden'
    said.textContent = refused
      ? ''
      : (answer.state == 'used' && (answer.said || WAS[answer.was])) || APPROVAL[answer.state] || ''
    if (refused) showError(card, answer.state == 'failed'
      ? 'The approved action could not finish. Ask the Operator to try again.'
      : 'Only the person assigned to the approval can answer.')
    for (let b of buttons) b.hidden = true
  } catch (error) {
    if (signal.aborted) return
    globalThis.reportError?.(error)
    said.textContent = 'Waiting for your answer.'
    showError(card, 'The approval response could not be saved. Try again.')
    for (let b of buttons) b.disabled = false
  }
}, { signal })
document.addEventListener('submit', async (event) => {
  let contact = event.target.closest?.('[data-contact-form]')
  if (!contact) return
  event.preventDefault()
  let said = contact.querySelector('[data-contact-status]')
  showError(contact)
  try {
    let fields = new FormData(contact)
    let write = contactConfirm({ contact: fields.get('contact'), number: fields.get('number'), agreed: fields.get('agreed') == 'yes', code: (fields.get('code') ?? '').trim() })
    let answer = confirmedOf((await store.apply([write], { wait: null })).bundles)
    if (signal.aborted) return
    if (answer.refused) return void showError(contact, answer.refused)
    if (answer.pending) {
      contact.querySelector('[data-contact-code]').hidden = false
      contact.querySelector('[name=code]').focus()
      contact.querySelector('[type=submit]').textContent = 'Confirm number'
      said.textContent = answer.message
      return
    }
    said.textContent = 'Number confirmed. Your Operator can send texts to the confirmed number.'
    contact.querySelector('[type=submit]').disabled = true
  } catch (error) {
    if (signal.aborted) return
    globalThis.reportError?.(error)
    showError(contact, 'The number could not be saved. Try again.')
  }
}, { signal })
// A person may already be typing in search as the conversation opens.
if (!document.activeElement?.matches('input[type=search]')) form?.elements.say.focus()
// An ask another page typed for the person (public/edit.js: \`?say=\`) joins
// what they had typed here, and leaves the address so a reload adds nothing.
let typed = new URL(location.href).searchParams.get('say')
if (form && typed) {
  drafts.ready.then(() => { if (!signal.aborted) drafts.restore(place, typed) })
  let clean = new URL(location.href)
  clean.searchParams.delete('say')
  history.replaceState(history.state, '', clean)
}
if (form && !given.asking.to) {
  mountVoice(form.querySelector('[data-voice]'), {
    at: '${at}?voice=1' + appQuery(),
    page: screen.page,
    worklet: '${file('_operator-mic.js')}',
    style: '${file('_operator-voice.css')}',
  }, signal)
}
let working = () => talk.working()
// The aside (operator-aside.ts), at the top of the pane at the page's right:
// the helpers (\`happening\`), each put in place as a frame tells it, shown
// while any is there, and how long each has lasted kept current every second.
// The turn under way is said under the lines, not here. The bar's button to
// the pane, where it is not in sight, wears a summary of both, drawn again
// with each.
let happening = ${script(now)}
let aside = () => document.querySelector('[data-aside]')
let shown = () => {
  if (!aside()) return
  for (let glance of document.querySelectorAll('[data-glance]')) {
    let next = glanceDrawn(document, happening)
    glance.replaceWith(next)
    let open = next.closest('[data-aside-open]')
    open?.setAttribute('aria-description', next.dataset.label)
    open?.setAttribute('data-tip', next.dataset.label)
  }
}
// Work that will take a while is when the page offers an alert for when it
// is done (alerts-browser.ts \`offer\`), once.
let longSaid = false
let lengthy = () => {
  if (longSaid || happening.self || !long(happening, Date.now())) return
  longSaid = true
  document.querySelector('[data-alerts-offer]')?.setAttribute('data-due', '')
  document.dispatchEvent(new Event('yak-long-work'))
}
let turning = (turn) => {
  if (happening.self) return
  happening.turn = turn ?? null
  shown()
}
// A helper's row, put in place wherever the page draws it (operator-aside.ts
// \`Work\`): in the Helpers box, where it runs folded away, and in the step
// that started it. On its own page, whose Helpers box lists only the helpers
// it started, it is the aside's own row (\`Self\`), the pip in the bar's
// title and the summary's dot.
let helped = (helper) => {
  let at = '[data-help="' + helper.session + '"]'
  // The Helpers box folds where it runs; a fold pressed open stays open.
  let made = (row) => {
    let fold = !!row?.closest('[data-helping]')
    return helperDrawn(document, helper, Date.now(), fold, !!row?.querySelector('[data-fold]')?.open)
  }
  if (helper.session == talk.task()) {
    happening.self = helper
    document.querySelector('[data-self] [data-help]')?.replaceWith(selfDrawn(document, helper))
    let mark = document.querySelector('[data-title] [data-mark]')
    mark?.replaceChildren(markDrawn(document, helper.standing))
    return shown()
  }
  for (let row of document.querySelectorAll(at)) row.replaceWith(made(row))
  happening.helpers = ordered([helper, ...happening.helpers.filter((h) => h.session != helper.session)])
  show()
  let list = aside()?.querySelector('[data-helping]')
  if (!list) return
  if (!list.querySelector(at)) list.prepend(helperDrawn(document, helper, Date.now(), true))
  shown()
  lengthy()
}
// Every time on the page is the kit's (\`Time\`), said again in the person's
// clock and zone each second, so a duration counts up, and at once after
// anything is drawn here.
let buildPosition = ${buildPosition.toString()}
let buildWait = ${buildWait.toString()}
let building = () => {
  let now = Date.now()
  for (let slot of box.querySelectorAll('[data-build-at]')) {
    let place = buildPosition({
      at: Number(slot.dataset.buildAt),
      interval: Number(slot.dataset.buildInterval),
    }, now)
    let said = buildWait(place)
    if (slot.textContent != said) slot.textContent = said
  }
}
let datesBeat = setInterval(() => (dates(document), lengthy(), building()), 1000)
// The yak beside the box shows what the Operator is doing, and once the
// conversation rests, what its helpers are (operator-aside.ts \`showing\`,
// over the helpers the aside lists): a pose he holds while it lasts (mascot.ts
// \`MOVES\`), a loop played once as the work ends, and his waiting otherwise
// (idle.js).
let moves = ${JSON.stringify(MOVES)}
let yak = form?.querySelector('[data-idle]')
let talking = 'idle', last = 'idle'
let show = () => {
  let now = showing(talking, happening.helpers)
  if (!yak || now == last) return
  last = now
  let move = moves[now]
  if (move?.pose) return void (yak.dataset.pose = move.pose)
  delete yak.dataset.pose
  if (move) yak.dispatchEvent(new CustomEvent('idle', { detail: move.loop }))
}
let doing = (now = 'idle') => {
  boxed?.set({ busy: working(), session: talk.task() })
  talking = now
  show()
}
let redrawn = () => { doing(talk.doing()); keepChat() }
redrawn()
// A suggested start goes into the draft, ready to finish.
let typing = (text) => {
  drafts.type(place, text)
  boxed.focus(true)
}
document.addEventListener('click', (e) => {
  let start = e.target.closest('[data-say]')
  if (start && boxed) typing(start.dataset.say)
}, { signal })
entryPresses(document, {
  quote: (quote) => boxed?.quote(quote),
  link: (id) => { let link = new URL(location.href ?? '${at}', location.origin); link.hash = 'row-' + id; return link.href },
  archive: async (bundles) => {
    await store.apply(bundles).catch(() => { throw new Error('These entries could not be changed. Try again.') })
    await read()
  },
  failure,
  signal,
})
// Stop, pressed in the box, takes effect on the page at once; the Operator's
// own word follows.
let stop = async (b) => {
  let task = b.entity.eid
  if (!task) return
  let undo = talk.stopped()
  doing('idle')
  turning(null)
  try {
    await store.apply([operatorStop(task)])
    if (signal.aborted) return
    boxed.set({ said: '', error: '' })
  } catch (error) {
    if (signal.aborted) return
    undo()
    redrawn()
    failure('The Operator could not be stopped. Try again.')(error)
  }
}
// The conversation, heard in the tab's page graph while its view shows,
// whose socket says where its person is: whether this tab is in view and
// focused, so their Operator knows to tell them here, notify them, or reach
// them elsewhere (whereabouts.ts). While Updates shows in its place, the tab
// is not on the Operator.
let conversation = pageTalk('${space.eid}', '${who.person}', open == 'new' ? undefined : open, {
  in: box, after: ${JSON.stringify(standing)},
})
// Where the conversation stood when the page last drew it (operator-host.ts
// \`standingAt\`), until a step is heard; its row says where it stands each
// time the page graph's watch of it is answered whole, and the page reads it
// again only when that moved.
let standing = ${JSON.stringify(standing)}
// Keep reading from where this page began, so a growing transcript never
// slides its oldest displayed entries out of the next read.
// Words of theirs the page showed are never taken off it: one a read left
// out stays in its place, and the tracker hears of it, unless a step heard
// during the read came after what it answered, which the next read covers,
// or its entry was removed from the store (operator-remove.ts), which takes
// it off the page too.
let left = async (ids) => {
  let kept = await store.query('.entity.eid=' + ids.join(',')).catch((error) => {
    if (!signal.aborted) globalThis.reportError?.(error)
  })
  if (!kept || signal.aborted) return
  let there = new Set(kept.filter((b) => !b.tombstone).map((b) => b.entity.eid))
  talk.removed(ids.filter((id) => !there.has(id)))
  for (let id of ids) if (there.has(id)) globalThis.reportError?.(new Error('The Operator chat page left out words of the person it had shown: ' + id))
  redrawn()
}
// One read at a time (@yaks/platform/operator-talk \`rereading\`); a step
// heard during one reads once more after it when what the read answered
// predates the line the step put in place (each step says where its session
// stands, \`at\`).
let reads = rereading(async () => {
  let from = selectedApp ? null : talk.from()
  let got = await talked({ open, from }, 'The conversation read again')
  if (signal.aborted) return
  standing = got.standing
  if (got.read) {
    let missing = talk.read(got.read)
    redrawn()
    if (missing.length && !reads.behind(got)) await left(missing)
    if (signal.aborted) return
  }
  if (got.aside && aside()) {
    // The ways to reach the Operator are drawn once, and stay below the helpers.
    let reach = aside().querySelector('[data-reach]')
    happening = got.aside, aside().replaceWith(asideDrawn(document, happening))
    if (reach) aside().querySelector('[data-helpers]').after(reach)
    shown(), show()
  }
  if (got.title) titled(got.title)
  dates(document)
  return got
})
let read = () => signal.aborted || open == 'new' ? Promise.resolve() : reads.read()
// Each step the Operator takes arrives on the conversation's row as the
// lines it changed, each as the entries it draws, which the conversation
// draws as the server does (operator-talk.ts); a conversation the page has
// not drawn yet (a request just taken up) reads the page again, and another
// one's step is not this page's.
let movePage = pageGo(document, here, open == root ? 'new' : open, signal,
  () => !box.closest('[hidden], [inert]') && !document.activeElement?.closest('#menu, dialog[open]'),
  () => selectedApp?.slug,
  ${JSON.stringify(follows)})
let offer = (o, recovered = false) => {
  if ((talk.task() || root) == o?.task && o.go?.length) {
    queueMicrotask(() => movePage(o.go, recovered).catch((error) => globalThis.reportError?.(error)))
  }
}
let hear = (o) => {
  changing(o)
  offer(o)
  if (!talk.task()) return void refresh()
  if (o.refresh) return void refresh()
  if (talk.task() != o.task) return
  if ('turn' in o) turning(o.turn)
  if (o.helping) helped(o.helping)
  standing = undefined
  talk.heard(o)
  dates(document)
  reads.heard(o.at)
  doing(o.caption || o.writing ? talk.doing() : o.doing)
  keepChat()
}
// The conversation's row (@yaks/platform/operator-talk): answered whole as
// its watch opens, again after a reconnect (\`opened\`), with where the
// conversation stands; then each step (\`n\` one more; one skipped reads the
// page again), and a reply's words as written so far, drawn as a settled
// reply until the step that wrote it lands.
let chatShowing = () => !signal.aborted && !box.closest('[hidden], [inert]')
box.closest('[data-talk-view]')?.addEventListener('yak-viewed', () => {
  if (!chatShowing()) turns.obscured()
}, { signal })
let heeded = { n: 0 }, replying = ''
let unhear = conversation.hear((told) => {
  let { at, read, recover, step, offered } = heed(heeded, told, standing)
  heeded = at
  if (offered) offer(offered, true)
  if (step) hear(step)
  if (recover) conversation.recover()
  if (read) refresh()
  talk.hearing(told.captions)
  if (!told.typing) return void (replying = '')
  let mark = told.writingChat
  if (told.typing == replying || talk.task() != (mark?.root ?? told.writing) && talk.task() != told.writing) return
  let text = replying = told.typing
  if (text.trim()) for (let id of told.turns ?? []) turns.heard(id)
  talk.typed(text, mark?.root == talk.task() ? mark : undefined, () => {
    if (!text.trim()) return
    for (let id of told.turns ?? []) turns.visible(id, 'reply', chatShowing)
  })
  doing('writing')
})
// While the page graph's socket is closed the page reads its conversation
// while it works; opening again may follow a deploy, which the page then
// takes at its next link (public/deploy.js).
let live = false, opened = false
let polling = false
let poll = async () => {
  if (signal.aborted || live || polling || !working()) return
  polling = true
  try { await read() } catch (e) { globalThis.reportError?.(e) }
  finally { polling = false; if (working()) after(poll, 2000) }
}
// It says at once whether it is open, which only a later close polls on.
let known = false
let unlive = conversation.connected((open) => {
  live = open
  if (!open) return void (known && poll())
  if (opened) dispatchEvent(new Event('yak-reconnect'))
  opened = true
})
known = true
// Words sent from the box are drawn in the conversation at once, under the
// id the box chose for them (\`talk.sent\`), and go to this page's door with
// the rest of its form, the files held with them, in the request that spends
// their draft, so the draft is spent only once the door has taken them in.
// Words it did not take come off the conversation and are back in the box,
// with their files, and the page says why. Words for the person's
// conversation sent from another page open it once the door has them.
let send = async (b, replyTo) => {
  let request = b.entity.eid
  turns.start(request)
  submission = new FormData(form)
  submission.set('request', request)
  let here = talk.task() == root || Boolean(given.asking.thread && talk.task())
  screen.send(submission, !here)
  // The tab of the app beside the chat in front of them, and which preview.
  let made = document.querySelector('input[name=made]:checked')
  let preview = document.querySelector('input[name=preview]:checked')?.value ??
    document.querySelector('iframe[data-frame]')?.dataset.frame
  if (made) submission.set('made', made.value)
  if (preview) submission.set('preview', preview)
  submission.set('say', b.content.body)
  let files = submission.getAll('file').filter((f) => f.name)
  let back = here && talk.sent(request, b.content.body, files.map((f) => f.name), [], replyTo)
  if (here) boxed.hold([])
  boxed.set({ sending: true, said: here ? '' : 'Sending…', error: '' })
  try {
    let saved = await boxed.spend(request)
    if (signal.aborted) return
    if (!saved) {
      turns.forget(request)
      if (back) back(), boxed.hold(files)
      failed(failedSend)
      return
    }
    boxed.hold([])
    boxed.set({ request: crypto.randomUUID(), said: 'Message saved.' })
    if (here) {
      void turns.visible(request, 'acknowledgment', chatShowing)
      return void (refresh(), poll())
    }
    let sentAt = turns.handoff(request)
    if (sentAt != null) keepTurn(window, '${space.eid}', '${who.person}', request, sentAt)
    let app = canvas()
    location.assign(chats + request + (app ? '?app=' + encodeURIComponent(app.dataset.app) : ''))
  } catch (error) {
    turns.forget(request)
    if (back) back(), boxed.hold(files)
    failure(failedSend)(error)
  } finally { if (!signal.aborted) boxed.set({ sending: false }) }
}
signal.addEventListener('abort', () => {
  clearInterval(datesBeat)
  unhear()
  unlive()
  turns.close()
  conversation.close()
  for (let id of timers) cancel(id)
  boxed?.close()
  talk.close()
  drafts.close()
}, { once: true })
} else drafts.close()
}
</script>`
