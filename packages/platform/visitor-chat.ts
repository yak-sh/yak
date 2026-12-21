// Embedded conversations use the app's transcript runner and its model budget.
// Only this door reads the private audience. Ordinary graph writes cannot append
// turns, change the selected model or turn an old chat back on after revocation.
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid, mint } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import {
  kindOf,
  ordered,
  statusOf,
  textOf,
  UNFINISHED,
} from '@yaks/session/status'
import type { Tool, ToolContext } from '@yaks/session'
import { passes, worded } from '@yaks/session/turn'
import type { ToolDef } from '@yaks/tools/declared'
import type { Chat, ChatInput } from '@yaks/ux/conversation'
import type { VocabDoc } from '@yaks/vocab'
import { visitorKey } from '@yaks/workerd/rate'
import { appLink } from './app-link.ts'
import { appReads } from './app-authority.ts'
import type { App, Space } from './directory-types.ts'
import { instrumentEid } from './instrument.ts'
import { KERNEL, type Meta } from './meta.ts'
import { seal } from './token.ts'
import { visitorTools } from './visitor-tools.ts'

type Audience = {
  reader: string
  visitor: string
  browser?: string
  share: string
}

export let audienceOf = (row?: Bundle) => {
  let access = row?.session_access as Audience | undefined
  return access?.visitor ? access : undefined
}

let admitted = (app: App, person: string | null) =>
  app.chat == 'anyone' || app.chat == 'signed-in' && !!person

/** A tool snapshot belongs to one turn. Recheck the setting, access and
 * manifest on execution as well as when offering the tools to the model. */
export let chatTools = (
  access: Audience,
  place: { app: App; space: Space; root: string } | null,
  manifest: VocabDoc,
  run: (
    name: string,
    tool: ToolDef,
    call: Bundle,
    input: Bundle,
  ) => Promise<Bundle[]>,
): Tool[] => {
  let person = access.browser ? null : access.visitor
  if (
    !place || place.app.trashed || place.space.trashed ||
    place.app.access != 'open' || !admitted(place.app, person)
  ) return []
  let { space, app, root } = place
  return visitorTools(manifest, space.slug + '/' + app.slug, {
    person,
    role: null,
  }, async (name: string, tool: ToolDef, ctx: ToolContext) => {
    let [reply] = await run(name, tool, ctx.call, {
      entity: { eid: ctx.session },
      $actor: {
        ...person ? { by: person } : {},
        via: access.browser ?? ctx.session,
      },
    })
    return textOf(reply)
  }, (eid) => appLink(root, access.share.replaceAll('{eid}', eid))!)
}

// Foreground and streaming reads expose the same recent lines. The app
// never receives provider requests, reasoning, raw tool results or traces.
export let chatQuery = (session: string) =>
  line`.entry.session=${session}&.order=-entry.seq&.limit=100&*`

export let chatSnapshot = (
  rows: Bundle[],
  thread: string,
  agent: string,
): Chat => {
  let status = statusOf(rows)
  let lines: Chat['lines'] = []
  let error: string | undefined
  for (let row of ordered(rows)) {
    let kind = kindOf(row)
    let id = row.entity.eid
    let at = (row.created as Comp | undefined)?.at as string | undefined
    if (kind == 'result') {
      let value = (row.result as Comp | undefined)?.value as
        | { link?: string }
        | undefined
      if (value?.link) {
        lines.push({
          id,
          at,
          from: 'agent',
          text: 'Open result',
          link: value.link,
        })
      }
    } else if (
      (kind == 'input' || kind == 'output') && !row.notice && textOf(row) &&
      !(kind == 'output' && passes(textOf(row)))
    ) {
      lines.push({
        id,
        at,
        from: kind == 'input' ? 'user' : 'agent',
        text: kind == 'output' ? worded(textOf(row)) : textOf(row),
      })
    } else if (kind == 'refusal') error = textOf(row)
  }
  return {
    thread,
    agent,
    lines,
    busy: UNFINISHED.includes(status),
    ...status == 'failed'
      ? { error: error || 'The agent could not answer. Please try again.' }
      : {},
  }
}

type Door = {
  req: Request
  secret: string
  app: App
  space: Space
  root: string
  who: Parameters<typeof appReads>[1] & {
    person: string | null
    via?: string
    service?: unknown
    visit?: unknown
  }
  refuse: (reason: string) => Promise<Response>
  json: (status: number, code: string, message?: string) => Response
  store: Pick<Meta, 'query' | 'apply'>
  model: () => Promise<{ provider: string; model: string } | undefined>
  stream: (session: string, thread: string, agent: string) => Promise<Response>
}

export let visitorChat = async (
  { req, secret, app, space, root, who, refuse, json, store, model, stream }:
    Door,
): Promise<Response> => {
  if (
    !appReads(app.access, who) || who.service || who.visit ||
    who.person == app.eid
  ) {
    return refuse('not_a_reader')
  }
  if (!admitted(app, who.person)) {
    if (app.chat == 'signed-in') return refuse('sign_in')
    return json(403, 'chat_off', 'Operator chat is off for this app.')
  }
  if (!who.person && !who.via) return refuse('sign_in')
  let browser = who.person ? undefined : instrumentEid(who.via!)
  let post = req.method == 'POST'
  if (!post && req.method != 'GET') return json(405, 'method_not_allowed')
  if (
    post &&
    req.headers.get('content-type')?.split(';')[0].trim() != 'application/json'
  ) {
    return json(415, 'arguments', 'Send the message as JSON.')
  }
  let input = post
    ? await req.json().catch(() => null) as ChatInput | null
    : null
  let name =
    (post ? input?.agent : new URL(req.url).searchParams.get('agent')) ?? ''
  if (typeof name != 'string' || name.length > 80) {
    return json(400, 'arguments', 'Use a short agent name.')
  }
  name = name.trim()
  let agent = name || space.operator || 'Operator'
  let thread = identityEid('app-chat', [
    space.eid,
    app.eid,
    who.person ?? '',
    browser ?? '',
    name,
  ])
  if (input?.thread != null && input.thread !== thread) {
    return json(
      409,
      'changed',
      'The visitor changed. Reopen the conversation before sending.',
    )
  }
  let [held] = await store.query(
    line`.session_access.reader=${thread}&.session_access.visitor&.limit=1`,
    { trusted: true },
  )
  // Concurrent first messages must find the same session. Its id stays
  // unpredictable to app writers who know the public thread id. A lookup
  // by audience keeps existing chats reachable across secret rotations.
  let session = held?.entity.eid ?? identityEid('visitor-chat', [
    await seal('visitor-chat', thread, secret),
  ])
  if (!post && req.headers.get('accept')?.includes('text/event-stream')) {
    return stream(session, thread, agent)
  }
  if (post) {
    let say = typeof input?.say == 'string' ? input.say.trim() : ''
    let directions = input?.instructions ?? ''
    let share = input?.share ?? '?id={eid}'
    if (
      !say || say.length > 4000 || typeof directions != 'string' ||
      directions.length > 4000
    ) {
      return json(
        400,
        'arguments',
        'Send a message and optional instructions of up to 4,000 characters each.',
      )
    }
    if (
      typeof share != 'string' || !share.includes('{eid}') ||
      !appLink(root, share.replaceAll('{eid}', session))
    ) {
      return json(
        400,
        'arguments',
        'Use an app-relative link containing {eid}.',
      )
    }
    let using = await model()
    if (!using) return json(503, 'unavailable', 'No hosted model is available.')
    let access: Audience = {
      reader: thread,
      visitor: visitorKey(who, req),
      browser,
      share,
    }
    await store.apply([
      {
        entity: { eid: session },
        ...held ? {} : { session: {} },
        session_access: access,
      },
      {
        entity: { eid: mint() },
        entry: { session },
        content: { body: say },
        using,
        sending: {
          instructions: [
            name
              ? 'You are ' + name + '.'
              : 'You are ' + agent + ', the Operator of ' + space.title + '.',
            'Help this visitor use ' + app.title + ' at ' + root +
            '. When asked to make a record, save it with the available tools. A successful save supplies the link the visitor can open and share. If a tool is unavailable or fails, explain that clearly. Keep replies concise.',
            directions,
          ].join('\n'),
          window: 24,
        },
      },
    ], KERNEL)
  }
  let rows = post || held
    ? await store.query(chatQuery(session), { trusted: true, live: true })
    : []
  return Response.json(chatSnapshot(rows, thread, agent), {
    status: post ? 202 : 200,
    headers: { 'cache-control': 'private, no-store' },
  })
}
