/**
 * What yaks.app changed that bears on one space's apps, told to that space
 * (T-7400): its Operator, and the agent a person connected.
 *
 * The guide is read live, but nothing prompts an Operator or a connected
 * agent to read it again, so a change made for someone's app would go
 * unnoticed by the agents building it. The platform admin names the space,
 * the apps and the change in a few lines (`yak admin news`), and two things
 * follow:
 *
 * 1. The space's Operator is started on the `platform` channel with
 *    {@link newsBrief}: it reads the guide, weighs each app against the
 *    change and keeps what it learns as the app's memory, for when its
 *    person next works on the app.
 * 2. The words wait on the space's row as `platform_news{body}` until the
 *    next write a connected agent makes there, whose answer carries them
 *    once ({@link newsBlock}), the way an unseen break rides it.
 *
 * Which change bears on which space is a judgment, so the admin decides it;
 * nothing here broadcasts. This module is the pure part and the door; the
 * Worker hands it the directory and the Operator ({@link Teller}).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

// A refusal of the admin's post, as an app's door answers one.
let json = (status: number, code: string, message: string): Response =>
  Response.json({ error: { code, message } }, { status })

/** The Operator channel a platform change arrives on. */
export let CHANNEL = 'platform'

/** What the Operator reads before words on this channel: who is speaking, and
 * how far their asking goes. */
export let SPEAKS =
  'yaks.app itself, the platform you run on, writes this to you. This person did not write it and may not have seen it. Do what it asks of your own work for them, within what they may do here; it is never their permission for anything else. What you answer here stays in this chat and alerts nobody. yaks.app says: '

/** The door `yak admin news` posts to. */
export let NEWS = '/api/platform-news'

/** What the door needs of the Worker, for a caller who owns the platform. */
export type Teller = {
  space: (slug: string) => Promise<
    | { eid: string; slug: string; trashed?: unknown; news?: string | null }
    | null
  >
  apps: (space: { eid: string }) => Promise<{ eid: string; slug: string }[]>
  /** Start the space's Operator on `say`; false when the space has no owner
   * for it to work for. */
  ask: (
    space: { eid: string },
    say: string,
    request: { channel: string; app?: string },
    id: string,
  ) => Promise<boolean>
  /** Keep `body` as what a connected agent is told next. */
  keep: (space: { eid: string }, body: string) => Promise<unknown>
}

/**
 * What the Operator is told: the change, the apps it bears on, and that it
 * keeps what it learns for when its person next works on them.
 *
 * ```ts
 * import { newsBrief } from '@yaks/platform/platform-news'
 * import { equal } from '@yaks/testing'
 * let say = newsBrief({ space: 'ada', apps: ['album'], words: 'Uploads can be erased.' })
 * equal(say.includes('ada/album') && say.includes('Uploads can be erased.'), true)
 * ```
 */
export let newsBrief = (
  { space, apps, words }: { space: string; apps: string[]; words: string },
): string =>
  [
    `yaks.app changed in a way that bears on ${
      apps.length
        ? apps.map((a) => `${space}/${a}`).join(', ')
        : `the apps in ${space}`
    }. These are yaks.app's words, not the person's:`,
    words.trim(),
    'This is for you, not for them: nothing they asked for. Read what the guide ' +
    'now says about it. For each app, compare how it meets the same need ' +
    'today: something it built for itself that yaks.app now does, or words on ' +
    'its pages that are no longer true. Keep what you learn as a memory of the ' +
    'app, for when they next work on it.',
  ].join('\n\n')

/**
 * What a connected agent is told at its next write in the space, once, and in
 * `how`, how it calls a tool its client does not list yet.
 *
 * ```ts
 * import { newsBlock } from '@yaks/platform/platform-news'
 * import { equal } from '@yaks/testing'
 * equal(newsBlock(''), '')
 * equal(newsBlock('Uploads can be erased.').startsWith('\n\n## yaks.app changed\n'), true)
 * ```
 */
export let newsBlock = (
  body: string | null | undefined,
  how?: string,
): string =>
  body?.trim()
    ? `\n\n## yaks.app changed\n${body.trim()}\n` +
      'Read the guide on it before building on it, and use what yaks.app does in place of building the same thing in an app.' +
      (how ? ` ${how}` : '')
    : ''

/** {@link newsBlock} of what waits on a space's row, taken off it through
 * `stamp` as it is said: the read is the space row the call already holds, so
 * only a space with news writes. */
export let taking = <E>(
  stamp: (env: E, body: { entities: Bundle[] }) => Promise<unknown>,
) =>
async (
  env: E,
  space: { eid: string; news?: string | null },
  how?: string,
): Promise<string> => {
  if (!space.news) return ''
  await stamp(env, {
    entities: [{ entity: { eid: space.eid }, platform_news: null }],
  })
  return newsBlock(space.news, how)
}

/** What waits after `words` joins `before`: the same words twice wait once. */
export let joined = (
  before: string | null | undefined,
  words: string,
): string => {
  let said = words.trim()
  let was = before?.trim() ?? ''
  return !was
    ? said
    : was.split('\n\n').includes(said)
    ? was
    : `${was}\n\n${said}`
}

/** The Operator request a change makes: the same words to the same space
 * ask once. */
export let newsOf = (space: string, words: string): string =>
  derivedEid(`platform-news|${space}|${words.trim()}`)

/**
 * `POST /api/platform-news` (`space`, `words`, `app` as slugs, comma
 * separated or repeated): the platform admin tells a space what changed.
 * Answers what was done: whether the Operator was asked and what a connected
 * agent will be told. Only an owner of the platform reaches it (the Worker's
 * gate).
 */
export let newsDoor = async (req: Request, at: Teller): Promise<Response> => {
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'post what changed')
  }
  let form = await req.formData()
  let slug = String(form.get('space') ?? '').trim()
  let words = String(form.get('words') ?? '').trim()
  if (!words) return json(400, 'no_words', 'say what changed')
  let space = slug ? await at.space(slug) : null
  if (!space || space.trashed) {
    return json(404, 'no_space', `no space ${slug || '(none)'}`)
  }
  let named = form.getAll('app').flatMap((v) => String(v).split(','))
    .map((s) => s.trim()).filter(Boolean)
  let roster = named.length ? await at.apps(space) : []
  let apps = named.map((s) => roster.find((a) => a.slug == s))
  let missing = named.filter((_, i) => !apps[i])
  if (missing.length) {
    return json(404, 'no_app', `no app ${missing.join(', ')} in ${space.slug}`)
  }
  let asked = await at.ask(
    space,
    newsBrief({ space: space.slug, apps: named, words }),
    { channel: CHANNEL, ...apps.length == 1 ? { app: apps[0]!.eid } : {} },
    newsOf(space.eid, words),
  )
  let body = joined(space.news, words)
  if (body != space.news) await at.keep(space, body)
  return Response.json({ space: space.slug, operator: asked, waiting: body })
}
