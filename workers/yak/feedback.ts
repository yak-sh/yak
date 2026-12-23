import { description, feedback } from '@yaks/feedback'
import {
  acknowledgement,
  type Capture,
  receive,
  screenshot,
} from '@yaks/feedback/page'
import { canAnswer, pageLines } from '@yaks/feedback/routing'
import { derivedEid } from '@yaks/graph/identity'
import { listPrice } from '@yaks/model'
import { summarizeAsk } from '@yaks/platform/operator-update-title'
import { agents, operatorProviders } from './config.ts'
import { accounted } from './meter.ts'
import { keyed } from './platform-keys.ts'
import { platform, ready, served } from './providers.ts'
import { CallError } from '@yaks/tools/errors'
import { RECEIPT, submit, type Support } from '@yaks/feedback/hosted'
import { line } from '@yaks/query'
import { replyTo, url as hostUrl } from '@yaks/platform/host'
import { source, within } from '@yaks/workerd/rate'
import { caught, failing } from '@yaks/workerd/defects'
import { opened, seal } from '@yaks/platform/token'
import { meta } from './speaks.ts'
import { EITHER } from './preauth.ts'
import { VERSION } from '@yaks/platform/running'
import { sessionAt, titling, vouched } from './session.ts'
import { r2RawObjects } from './lib/objects.ts'
import { lastApp } from './stream.ts'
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
  type Thread,
  title,
  transcript,
  valueOf,
} from './support.ts'
import {
  apart,
  type Args,
  asCaller,
  type Ctx,
  ownSpace,
  SPACE,
} from './tool.ts'
import { text } from '@yaks/tools/arguments'
import type { Row } from './tool-words.ts'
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

// What the words ask, in a line, billed to the platform. Null work where it
// cannot be written: the thread then takes its first sentence (support.ts).
let summary = async (
  ctx: Ctx,
  words: string,
): Promise<string | undefined> => {
  let { person } = ctx
  try {
    let env = await keyed(ctx.env)
    // The cheap model of the first provider yaks.app holds a key for.
    let cheap = agents.free.find((c) =>
      ready(env, c.provider, operatorProviders)
    )
    if (!cheap) throw new Error('no model provider holds a key')
    let ask = accounted(
      env,
      // The whole directory: an Operator's own is narrowed to its space, where
      // yaks.app's is not found.
      (whole) => whole.platform(),
      served(env, () => platform(env), operatorProviders)[cheap.provider],
      () => Promise.resolve(listPrice(cheap.model)),
      () => Promise.resolve({ visitor: person, person }),
      cheap.provider,
    )
    let call = derivedEid(`support title|${ctx.call ?? words}`)
    return await summarizeAsk(ask, cheap.model, call, words) || undefined
  } catch (error) {
    // Reported whatever it is, a refusal or a spent budget too: the thread is
    // opened either way, so nothing else would ever say the title failed.
    caught(
      new Error(`A support thread got no summarized title: ${error}`, {
        cause: error,
      }),
      { tool: 'feedback', request: 'title the thread' },
    )
  }
}

let support = (
  ctx: Ctx,
  args: Args,
  capture?: () => Capture,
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
      return await opens(thread, asking(dir, person, narrowed))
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
      let named = me ? await summary(ctx, words) : undefined
      let eid = await open(
        store,
        { words, ...named ? { title: named } : {}, ...evidence },
        {
          capture: picture,
          app: app?.eid ?? null,
          space: space?.eid ?? null,
          version: app?.version ?? null,
          release: VERSION,
          yak,
          at,
        },
        !me ? null : {
          subject: `feedback: ${named ?? title(words)}`,
          lines: [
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
        },
        await headers(),
      )
      return { thread: (await read(store, eid))!, where }
    },
    answer: (thread, lead, receipt) => {
      let value = valueOf(thread, env)
      if (capture) value.messages.unshift(acknowledgement(thread))
      let details = !capture && thread.page
        ? '\n\n' + pageLines(thread.page, address).join('\n')
        : ''
      let next = capture
        ? ''
        : 'New support replies arrive with your next tool result once they are ready. '
      return {
        text: `${lead}\n\n${transcript(thread, person)}` + details + seen(met) +
          (receipt
            ? `\n\nKeep this private receipt to read replies with yak feedback --thread '${receipt}'`
            : person
            ? `\n\n${next}Read the conversation with feedback(thread: '${thread.eid}'), or at ${
              link(env, thread.eid)
            }`
            : ''),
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
    await opens(t, asking(dir, person!))
  return screenshot(mayRead ? path : undefined, r2RawObjects(env.BLOBS))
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

/** Hosted feedback uses the platform's existing support store and mail. */
export let hostedFeedback: Row = {
  name: feedback.name,
  slots: { feedback: description },
  destructive: feedback.destructive,
  openWorld: feedback.openWorld,
  security: EITHER,
  input: {
    ...feedback.input,
    properties: {
      ...feedback.input.properties,
      space: SPACE,
      reply: {
        type: 'boolean',
        description:
          'As the owner of an app’s space, answer visitor feedback in thread with text. Post progress here as you work.',
      },
      complete: {
        type: 'boolean',
        description: 'Send the reply and mark the app feedback resolved.',
      },
      yak_version: {
        type: 'string',
        description: 'The yak release sending this feedback.',
      },
    },
  },
  run: (ctx, args) => submit(support(ctx, args), args),
}
