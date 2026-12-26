// A TV paired with a person (D-136180, T-136193): the device-code flow of
// RFC 8628. The TV opens yaks.app/tv and shows a short code; the person,
// signed in on their phone, types it at yaks.app/tv/pair; from then on the TV
// shows, read-only, whatever draft their agent is building, and follows them
// from app to app as their writes move.
//
// The TV writes nothing to be shown a code. Its code is its own, sealed into
// its cookie with when it was shown (`Held`), and the TV's row is named for
// the code (`screenAt`), so nothing exists in the directory until a signed-in
// person pairs it: no stranger's TV costs a row, and there is nothing to
// sweep. Pairing writes `screen{person, paired}` at that eid; the TV, asking
// after it, takes the pairing up once (`screen.at`), and only a pairing made
// after its code was shown, while the code was standing, is its own.
//
// The pairing is the TV's whole credential. Each thing the TV asks reads the
// row again, and the preview link it frames carries the screen (@yaks/release/app-preview
// `Ticket.screen`), which serves it as a viewer and answers nothing once the
// row is gone. So unpairing from the phone is deleting the row, and the TV is
// back to a code at its next look. Nothing the TV holds can write: not the
// draft, not the preview's data, not the person's account.
import { line } from '@yaks/query'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { writes } from '@yaks/member'
import { type Directory, idOf } from '@yaks/directory/directory'
import { LIFE } from '@yaks/identity/signin'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { type AppDraft, draftsOf } from '@yaks/release/written'
import { failing } from '@yaks/workerd/defects'
import { place, within } from '@yaks/workerd/rate'
import {
  code,
  pair,
  type Screen,
  screen,
  screenAt,
  screenOf,
  shown,
} from './screen-pair.ts'
import { pairing, screenCode, watching } from './screen-view.ts'

/** How often a TV asks whether it is paired, and then what to show: RFC
 * 8628's five seconds while it shows a code, longer once it shows a draft,
 * whose own page hears each write as it lands. */
export let ASK: { waiting: number; paired: number } = {
  waiting: 5_000,
  paired: 15_000,
}

// The cookie a TV keeps, at yaks.app/tv alone.
let COOKIE = 'yak_screen'
let PATH = '/tv'
// As long as a browser keeps a cookie: a paired TV stays paired until the
// person unpairs it.
let KEPT = 400 * 24 * 60 * 60

/** What a TV holds: the code it shows and when it began to, and whether it
 * has taken up the pairing that code found. */
export type Held = { code: string; at: number; taken?: boolean }

/** A person's screens, newest first. A code they typed that no TV took up
 * in its ten minutes was never on a screen, so it goes as it is read. */
export let screens = async (
  dir: Directory,
  person: string,
  now: number,
): Promise<Screen[]> => {
  let all = (await dir.read(line`.screen.person=${person}`))
    .map(screenOf)
    .filter((s): s is Screen => !!s)
  let stale = all.filter((s) => !s.at && Date.parse(s.paired) + LIFE <= now)
  if (stale.length) {
    await dir.stamp({
      entities: stale.map((s) => ({ entity: { eid: s.eid }, tombstone: {} })),
    })
  }
  return all.filter((s) => !stale.includes(s))
    .sort((a, b) => b.paired.localeCompare(a.paired))
}

/** Unpair one of a person's screens: its row goes, and with it the TV's
 * every way in. Someone else's screen is not theirs to touch. */
export let unpair = async (
  dir: Directory,
  person: string,
  eid: string,
): Promise<boolean> => {
  let s = eid ? await screen(dir, eid) : null
  if (s?.person != person) return false
  await dir.stamp({ entities: [{ entity: { eid }, tombstone: {} }] })
  return true
}

/** Where a TV stands: showing a code, or paired. `fresh` is whether what it
 * holds changed, for its cookie to hold anew. */
export type Standing =
  | { paired: false; held: Held; fresh: boolean }
  | { paired: true; held: Held; fresh: boolean; screen: Screen }

/** What the TV holding `held` (or nothing yet) stands at now: its pairing,
 * the code it already shows, or a new code once its own has run out or its
 * pairing has gone. A pairing made before the TV began showing this code, or
 * after the code ran out, is not its own. */
export let standing = async (
  dir: Directory,
  secret: string,
  held: Held | null,
  now: number,
): Promise<Standing> => {
  if (held) {
    let s = await screen(dir, await screenAt(held.code, secret))
    let paired = s && Date.parse(s.paired)
    if (s && paired! >= held.at && paired! < held.at + LIFE) {
      if (!s.at) {
        let at = new Date(now).toISOString()
        await dir.stamp({
          entities: [{
            entity: { eid: s.eid },
            screen: { at },
            $was: { screen: { at: token(null) } },
          }],
        }).catch((e) => {
          if (!(e instanceof Stale)) throw e
        })
        s = { ...s, at }
      }
      return held.taken ? { paired: true, held, fresh: false, screen: s } : {
        paired: true,
        held: { ...held, taken: true },
        fresh: true,
        screen: s,
      }
    }
    if (!s && !held.taken && now < held.at + LIFE) {
      return { paired: false, held, fresh: false }
    }
  }
  return { paired: false, held: { code: code(), at: now }, fresh: true }
}

/** What a paired TV shows: the app the person last wrote a draft in, at a
 * preview link that serves it to this screen alone, or nothing while they
 * have no draft they may still preview. */
export type Showing = { app: string; title: string; url: string } | null

let cookieOf = (req: Request) =>
  (req.headers.get('cookie') ?? '').split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? null

let heldIn = async (req: Request, secret: string) => {
  let sealed = cookieOf(req)
  let held = sealed ? await opened<Held>('screen', sealed, secret) : null
  return typeof held?.code == 'string' && typeof held.at == 'number'
    ? held
    : null
}

let keeping = async (held: Held, secret: string) =>
  `${COOKIE}=${await seal('screen', held, secret)}; Path=${PATH}; ` +
  `Max-Age=${KEPT}; Secure; HttpOnly; SameSite=Lax`

let redirect = (to: string, status = 303) =>
  new Response(null, { status, headers: { location: to } })

let unstored = { 'cache-control': 'private, no-store' }

/** The settings of a deployment these doors read. */
export type ScreenEnv = Host & {
  SESSION_SECRET?: string
  SIGNIN_RATE?: Parameters<typeof within>[0]
}

/** What a host lends a TV's doors. */
export type ScreenHost<E> = {
  directory: (env: E) => Directory
  /** the person signed in on the phone, or null */
  person: (req: Request, env: E) => Promise<string | null>
  /** the link `screen` frames for an open draft, as `who` */
  drafted: (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who & { person: string },
    draft: AppDraft,
    screen: string,
  ) => Promise<{ at: string }>
  /** the link `screen` frames for what `of` names in the app */
  issued: (
    env: E,
    dir: Directory,
    person: string,
    space: Space,
    app: App,
    of: string,
    screen: string,
  ) => Promise<{ at: string }>
}

/** The TV's two doors and the phone's three: `/tv` the TV's page,
 * `/tv/now` what it asks after, `/tv/pair` the person's page and its form,
 * `/tv/unpair` a screen's Unpair button. */
export let screenDoor = <E extends ScreenEnv>(
  host: ScreenHost<E>,
): (req: Request, env: E) => Promise<Response> => {
  let showing = async (
    env: E,
    dir: Directory,
    s: Screen,
  ): Promise<Showing> => {
    let [row] = await dir.read(
      line`.written.by=${s.person}&.order=-written.at&.limit=1`,
    )
    let written = row?.written as { app?: string; draft?: string } | undefined
    if (!written?.app) return null
    let app = idOf(written.app)
    let [named] = await dir.read(line`.entity.eid=${app}&.app`)
    let space = (named?.app as { space?: string } | undefined)?.space
    if (!space) return null
    let found = await dir.target(idOf(space), s.person, app)
    if (
      !found.space || !found.app || found.space.trashed || found.app.trashed ||
      !writes(found.role)
    ) return null
    let who = { person: s.person, role: 'viewer' as const, via: s.eid }
    // The draft they last wrote in, which shows what was released once a
    // release takes it.
    let open = written.draft
      ? (await draftsOf(dir, found.app)).find((d) => d.eid == written.draft)
      : undefined
    let { at } = open
      ? await host.drafted(env, dir, found.space, found.app, who, open, s.eid)
      : await host.issued(
        env,
        dir,
        s.person,
        found.space,
        found.app,
        written.draft ?? found.app.eid,
        s.eid,
      )
    return {
      app: found.app.eid,
      title: found.app.title || found.app.slug,
      url: at,
    }
  }

  let answer = async (req: Request, env: E): Promise<Response> => {
    let secret = env.SESSION_SECRET
    let path = new URL(req.url).pathname.replace(/\/$/, '') || '/'
    if (!secret) return new Response('Not found', { status: 404 })
    let dir = host.directory(env)
    let now = Date.now()

    if (path == PATH || path == `${PATH}/now`) {
      if (req.method != 'GET') return new Response(null, { status: 405 })
      let at = await standing(dir, secret, await heldIn(req, secret), now)
      let headers: Record<string, string> = { ...unstored }
      if (at.fresh) {
        headers['set-cookie'] = await keeping(at.held, secret)
      }
      let shows = at.paired ? await showing(env, dir, at.screen) : null
      if (path == `${PATH}/now`) {
        return Response.json(
          at.paired
            ? { paired: true, showing: shows }
            : { paired: false, code: shown(at.held.code) },
          { headers },
        )
      }
      let page = at.paired
        ? watching(shows, env)
        : screenCode(shown(at.held.code), at.held.at + LIFE - now, env)
      for (let [k, v] of Object.entries(headers)) page.headers.set(k, v)
      return page
    }

    let person = await host.person(req, env)
    let url = new URL(req.url)
    if (path == `${PATH}/pair` && req.method == 'GET') {
      if (!person) {
        return redirect(
          `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
          302,
        )
      }
      return pairing(
        {
          done: url.searchParams.has('paired')
            ? 'paired'
            : url.searchParams.has('unpaired')
            ? 'unpaired'
            : null,
          screens: await screens(dir, person, now),
        },
        200,
        env,
      )
    }
    if (path == `${PATH}/pair` && req.method == 'POST') {
      if (!person) return redirect(`/login?return=${PATH}/pair`)
      let said = String(
        (await req.formData().catch(() => null))?.get('code') ?? '',
      )
      let no = await within(env.SIGNIN_RATE, place(req), failing('rate limit'))
        ? await pair(dir, secret, person, said, now)
        : 'Too many pairing attempts from your network. Wait a minute ' +
          'and try again.'
      if (!no) return redirect(`${PATH}/pair?paired`)
      return pairing(
        { code: said, why: no, screens: await screens(dir, person, now) },
        400,
        env,
      )
    }
    if (path == `${PATH}/unpair` && req.method == 'POST') {
      if (!person) return redirect(`/login?return=${PATH}/pair`)
      let eid = String(
        (await req.formData().catch(() => null))?.get('screen') ?? '',
      )
      await unpair(dir, person, eid)
      return redirect(`${PATH}/pair?unpaired`)
    }
    return new Response('Not found', { status: 404 })
  }

  return answer
}
