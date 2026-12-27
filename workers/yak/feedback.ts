import { callNow } from '@yaks/connector/tool-by-name'
import {
  acknowledgement,
  type Capture,
  receive,
  screenshot,
} from '@yaks/feedback/page'
import { canAnswer, pageLines } from '@yaks/feedback/routing'
import { CallError } from '@yaks/tools/errors'
import { RECEIPT, submit, type Support } from '@yaks/feedback/hosted'
import {
  placed,
  standing,
  type Thread,
  transcript,
  valueOf,
} from '@yaks/feedback/thread'
import { threadView } from '@yaks/feedback/thread-view'
import { createElement as h } from 'react'
import { Host } from '@yaks/markdown'
import { opening } from '@yaks/session/conversation-data'
import { statusOf } from '@yaks/tools/errors'
import { line } from '@yaks/query'
import { replyTo, url as hostUrl } from '@yaks/platform/host'
import { source, within } from '@yaks/workerd/rate'
import { caught, failing } from '@yaks/workerd/defects'
import { opened, seal } from '@yaks/platform/seal'
import { meta } from './speaks.ts'
import { VERSION } from '@yaks/directory/running'
import { placesOf } from '@yaks/directory/commit-place'
import { sessionAt } from './session.ts'
import { titling } from '@yaks/identity/session'
import { vouched } from '@yaks/platform/caller'
import { r2RawObjects } from '@yaks/platform/bucket'
import { lastApp } from '@yaks/connector/person-wire'
import {
  adding,
  answer,
  appLines,
  asking,
  lately,
  link,
  open,
  opens,
  read,
  signer,
  SUPPORT,
} from '@yaks/feedback/support'
import { admin, apart, type Args, type Ctx, ownSpace } from './tool.ts'
import { lost } from '@yaks/site/status-pages'
import { page } from '@yaks/site/document'
import { listingOf } from './operator-lists.ts'
import { asCaller } from '@yaks/platform/caller'
import { text } from '@yaks/tools/arguments'
import { metIn } from './app-errors.ts'
import { metLines } from '@yaks/tracker/met'
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'

// What the person met lately (@yaks/tracker/met), so whoever answers starts
// from what they pressed and what we showed them, never asking; null where
// nobody is signed in or the tracker did not answer, which leaves the report
// as it came.
let metLately = async (
  ctx: Ctx,
  space: Space | null,
): Promise<Bundle[] | null> => {
  if (!ctx.person) return null
  return await metIn(ctx.env, ctx.person, space).catch((error) => {
    caught(error, { tool: 'feedback', request: 'read what they met' })
    return null
  })
}

let location = async (ctx: Ctx, args: Args) => {
  if (!ctx.person) return { space: null, app: null }
  let at: Args = { app: args.app }
  apart(at)
  let named = at.space ?? args.space
  if (at.app == null && ctx.mcpSession) {
    let last = await lastApp(ctx.env, ctx.person, ctx.mcpSession)
    if (last) {
      let { space, app } = await ctx.dir.target(
        last.space,
        ctx.person,
        last.app,
      )
        .catch((error) => {
          caught(error, { tool: 'feedback', request: 'resolve session app' })
          return { space: null, app: null }
        })
      let scope = ctx.who?.spaceEid ?? ctx.who?.space
      if (
        app && space &&
        (!scope || scope == space.eid || scope == space.slug) &&
        (named == null || named == space.eid || named == space.slug)
      ) {
        return { space, app }
      }
    }
  }
  let space = named != null
    ? await ctx.dir.space(text(named, 'space'))
    : await ownSpace(ctx, at.app).catch((e) => {
      caught(e, { tool: 'feedback' })
      return null
    })
  let app = space && at.app != null
    ? await ctx.dir.app(space, text(at.app, 'app'))
    : null
  return { space, app }
}

let receipt = (secret: string) => ({
  seal: async (eid: string) =>
    `${RECEIPT}${await seal('feedback', { eid }, secret)}`,
  open: async (key: string) =>
    (await opened<{ eid: string }>(
      'feedback',
      key.slice(RECEIPT.length),
      secret,
    ))?.eid ?? null,
})

let support = (
  ctx: Ctx,
  args: Args,
  capture?: () => Capture,
  fault?: string,
): Support<Thread> => {
  let { dir, env, person } = ctx
  let met: Bundle[] | null = null
  let store = meta(env)
  let address = (path: string) => hostUrl(env, path)
  let headers = async () => ({
    ...vouched(asCaller(ctx, null)),
    ...await titling(dir, person),
  })
  let evidence = {
    person: person || null,
    session: ctx.who?.instrument ?? null,
    call: ctx.call ?? null,
    agent: ctx.who?.agent ?? null,
    recipient: ctx.knockRecipient,
  }
  return {
    signedIn: !!person,
    login: hostUrl(env, '/login'),
    email: replyTo(env),
    receipt: env.SESSION_SECRET ? receipt(env.SESSION_SECRET) : undefined,
    read: async (eid) => {
      let t = await read(store, eid)
      if (capture && (!t?.page || t.app != (ctx.app?.app.eid ?? null))) {
        return null
      }
      return t
    },
    opens: async (thread) => {
      if (capture) return thread.person == person
      let narrowed = ctx.who?.spaceEid ??
        (ctx.who?.space
          ? (await dir.space(ctx.who.space))?.eid ?? ctx.who.space
          : null)
      return await opens(
        thread,
        asking(dir, person, () => admin({ dir, person }), narrowed),
      )
    },
    recent: async (adding) => {
      if (adding) return await lately(store, person)
      try {
        return (await store.query(
          line`.report&.created.by=${person}&.report.at>=1-hour-ago`,
        )).length
      } catch (e) {
        caught(e, { tool: 'feedback' })
        return 0
      }
    },
    within: () =>
      within(env.FEEDBACK_RATE, ctx.source ?? '', failing('rate limit')),
    respond: async (thread, words, complete) => {
      if (ctx.app || !await canAnswer(thread, person, dir.role)) {
        throw new CallError('access', 'Only the app’s space owner can answer.')
      }
      await answer(store, thread.eid, { words, complete }, await headers())
      return (await read(store, thread.eid))!
    },
    add: async (thread, words) => {
      await adding(
        store,
        env,
        dir,
        thread,
        { words, ...evidence },
        await headers(),
        VERSION,
      )
      return (await read(store, thread.eid))!
    },
    open: async (words, yak) => {
      let picture = capture?.()
      let { space, app } = picture
        ? ctx.app ?? { space: null, app: null }
        : await location(ctx, args)
      if (picture?.bytes && picture.page.screenshot) {
        await r2RawObjects(env.BLOBS).put(
          picture.page.screenshot,
          picture.bytes,
        )
      }
      if (!picture) met = await metLately(ctx, space)
      let at = new Date().toISOString()
      let me = app && picture ? null : await signer(dir, person)
      let where = app && space
        ? `${space.slug}/${app.slug}${app.version ? ` v${app.version}` : ''}`
        : space?.slug ?? ''
      let eid = await open(
        store,
        { words, ...evidence },
        {
          capture: picture,
          app: app?.eid ?? null,
          space: space?.eid ?? null,
          version: app?.version ?? null,
          release: VERSION,
          yak,
          fault,
          at,
        },
        !me ? null : [
          me.from,
          ...picture ? pageLines(picture.page, address) : [],
          ...app && space
            ? appLines(space, app, app.version, env)
            : where
            ? [`space ${where}`]
            : [],
          ...yak ? [`yak ${yak}`] : [],
          `yaks.app ${VERSION} · ${at}`,
          ...!met
            ? []
            : met.length
            ? ['what reached them in the last day:', ...metLines(met)]
            : ['nothing failed for them in the last day'],
        ],
        await headers(),
      )
      return { thread: (await read(store, eid))!, where }
    },
    answer: async (thread, lead, receipt) => {
      if (!capture) thread = await placed(thread, placesOf(env))
      let value = valueOf(thread, link(env, thread.eid))
      if (capture) value.messages.unshift(acknowledgement(thread))
      let details = !capture && thread.page
        ? '\n\n' + pageLines(thread.page, address).join('\n')
        : ''
      let next = capture
        ? ''
        : 'New support replies arrive with your next tool result once they are ready. '
      // An answer may name a tool shipped since the client listed them.
      let how = !capture && thread.messages.some((m) => m.from == 'platform')
        ? callNow(ctx.roster?.names)
        : undefined
      return {
        text: `${lead}\n\n${transcript(thread, person)}` + details + seen(met) +
          (receipt
            ? `\n\nKeep this private receipt to read replies with yak feedback --thread '${receipt}'`
            : person
            ? `\n\n${next}Read the conversation with feedback(thread: '${thread.eid}'), or at ${
              link(env, thread.eid)
            }`
            : '') +
          (how ? `\n\n${how}` : ''),
        value: {
          ...value,
          ...receipt ? { receipt } : {},
          ...ctx.knockRecipient && thread.recipient == ctx.knockRecipient
            ? { watch: true }
            : {},
        },
      }
    },
  }
}

/** Use the routing decision that served the page to address its feedback. */
export let pageFeedback = async (
  req: Request,
  env: Ctx['env'],
  dir: Ctx['dir'],
  from?: { app: NonNullable<Ctx['app']>; person: string | null },
) => {
  let person = from ? from.person : (await sessionAt(req, env))?.person
  let ctx = {
    env,
    dir,
    app: from?.app,
    person: person ?? '',
    source: source(req),
  }
  return receive(req, (capture) => support(ctx, {}, capture))
}

export let pageScreenshot = async (
  req: Request,
  env: Ctx['env'],
  dir: Ctx['dir'],
  path: string,
) => {
  let person = (await sessionAt(req, env))?.person
  let id = path.split('/')[2]
  let t = req.method == 'GET' && person && await read(meta(env), id)
  let mayRead = t && t.page?.screenshot == path &&
    await opens(t, asking(dir, person!, () => admin({ dir, person: person! })))
  return screenshot(mayRead ? path : undefined, r2RawObjects(env.BLOBS))
}

// Where an id in a thread opens: for the platform's admin, where their own
// server opens it, since the ids an answer names are the platform's work; for
// anyone else nowhere, and they stay words.
let refsFor = async (env: Ctx['env'], dir: Ctx['dir'], person: string) => {
  if (!await admin({ dir, person })) return {}
  let meta = await dir.platform()
  return opening((await listingOf(env, person, meta?.eid ?? '')).mentions)
}

/** `/support/<thread>`: the thread to anybody it opens to, signed in, and a
 * POST adds to it, by the tool's own workflow. A thread its reader may not
 * read answers as one that does not exist, so an id says nothing about
 * anybody's thread. */
export let threadPage = async (
  req: Request,
  env: Ctx['env'],
  dir: Ctx['dir'],
  path: string,
): Promise<Response> => {
  let eid = path.slice(SUPPORT.length + 1)
  if (!eid || eid.includes('/') || !['GET', 'POST'].includes(req.method)) {
    return lost(env)
  }
  let person = (await sessionAt(req, env))?.person
  if (!person) {
    return new Response(null, {
      status: 303,
      headers: { location: `/login?return=${encodeURIComponent(path)}` },
    })
  }
  let door = support({ env, dir, person, source: source(req) } as Ctx, {})
  let t = await door.read(eid)
  if (!t || !await door.opens(t)) return lost(env)
  let answers = await canAnswer(t, person, dir.role)
  let drawn = async (error?: string, status = 200) =>
    page(
      env,
      {
        title: t.title,
        lead: standing(t),
        status,
        headers: { 'cache-control': 'no-store' },
      },
      h(
        Host.Provider,
        { value: await refsFor(env, dir, person) },
        threadView(await placed(t, placesOf(env)), {
          me: person,
          answers,
          error,
        }),
      ),
    )
  if (req.method == 'GET') return await drawn()
  let form = await req.formData()
  let words = String(form.get('text') ?? '').trim()
  if (!words) return await drawn('Say something to add.', 400)
  let act = form.get('act')
  try {
    await submit(door, {
      thread: t.eid,
      text: words,
      reply: act == 'reply',
      complete: act == 'complete',
    })
  } catch (e) {
    if (!(e instanceof CallError)) throw e
    return await drawn(e.message, statusOf(e))
  }
  return new Response(null, { status: 303, headers: { location: path } })
}

// What the person did and saw before failures that reached them, for their
// agent: support has the rest.
let seen = (met: Bundle[] | null) => {
  let lines = metLines(met ?? [], true)
  return lines.length
    ? `\n\nWhat yaks.app recorded of what you did and saw in the last day:\n${
      lines.join('\n')
    }`
    : ''
}

/** Feedback about a fault the tracker holds: the thread it opens keeps the
 * fault, for a report made in it once it is completed to file under. */
export let faultFeedback = (ctx: Ctx, args: Args, fault?: string) =>
  submit(support(ctx, args, undefined, fault), args)

/** A thread this caller can read. */
export let readableThread = async (
  ctx: Ctx,
  id: string,
): Promise<Thread | undefined> => {
  let door = support(ctx, {})
  let thread = await door.read(id)
  return thread && await door.opens(thread) ? thread : undefined
}
