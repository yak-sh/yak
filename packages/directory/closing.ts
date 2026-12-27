// Closing a space, doing an act only a person may confirm, and moving a space
// to another address: the pages and presses, over the erasing, trash and
// sign-in a host lends.
import { confirmDoor, type Kind } from '@yaks/dashboard/confirm-kind'
import { ticketed as confirmed } from '@yaks/identity/confirm'
import type { IdentityPages } from '@yaks/identity/identity-ui'
import { OUR_FAULT } from '@yaks/identity/signin-page'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { SLUG } from '@yaks/platform/names'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import { unspaced } from './directory.ts'
import {
  type Doomed,
  doomed,
  keeping,
  kept,
  naming,
  ticketed,
  went,
} from './erase.ts'

/** What a host lends these doors. */
export type ClosingHost<E> = {
  directory: (env: E) => Directory
  /** who is signed in on this browser, never an agent's bearer */
  browser: (env: E, req: Request) => Promise<string | null>
  /** the secret a letter's ticket is sealed under */
  secret: (env: E) => string
  /** why a space may not be deleted now, or '' */
  refused: (space: Space, env: E) => Promise<string>
  trashSpace: (
    env: E,
    dir: Directory,
    space: Space,
    who: Who,
  ) => Promise<unknown>
  /** erases a space for good (./erasing.ts) */
  erase: (
    env: E,
    dir: Directory,
    doomed: Doomed,
    who: Who,
  ) => Promise<Parameters<typeof went>[1] & { trashed?: unknown }>
  /** the acts a person may confirm */
  // deno-lint-ignore no-explicit-any
  kinds: Kind<any, E>[]
  pages:
    & Pick<IdentityPages, 'askDelete' | 'deleted' | 'askConfirm' | 'acted'>
    & { lost: (env: E) => Response }
}

/** What was typed back, and the ticket a letter carried. */
type Pressed = { confirm: string; token: string }

export type Closing<E> = {
  /** `/space/<slug>/delete` */
  closing: (
    req: Request,
    env: E,
    slug: string,
    form: Pressed,
  ) => Promise<Response>
  /** `/space/<slug>/confirm/<kind>/<target>` */
  confirming: (
    req: Request,
    env: E,
    slug: string,
    kind: string,
    target: string,
    form: Pressed,
  ) => Promise<Response>
  /** moves a space to the address its owner chose, or says why not */
  choose: (
    env: E,
    person: string,
    want: string,
    at?: Space,
  ) => Promise<{ address?: string; slug?: string; error?: string }>
}

// An act that stopped partway: our own refusal as it reads, anything else
// said plainly.
let unfinished = (e: unknown) =>
  `That did not finish: ${
    e instanceof CallError ? e.message : `${OUR_FAULT}. Try again.`
  }`
let redirect = (to: string) =>
  new Response(null, { status: 302, headers: { location: to } })

/** These doors over a host. */
export let closingOf = <E extends Host>(host: ClosingHost<E>): Closing<E> => {
  // Every act only a person may confirm, by the name its door carries
  // (@yaks/identity/confirm): one door, and the kinds as data.
  let kinds = Object.fromEntries(host.kinds.map((k) => [k.kind, k]))

  // Closing a space (erase.ts, T-33166): `/space/<slug>/delete`, the one door a
  // space is ever closed at — so a person, signed in, is the only caller who
  // ever reaches it.
  //
  // Two acts, one door (T-34431). By default it puts the space in the trash:
  // nothing is erased, everything remains recoverable, and the owner takes
  // it back from the space's own address. `forever` is the other one, and the
  // only way to ask for it is a ticket the letter carried, because the kernel
  // signs the ticket and nobody else can mint one — so a person who came
  // straight off the web is offered the act that can be taken back, and the one
  // that cannot is the one their assistant had to be asked for out loud.
  //
  // The GET only ever draws. A mail client that fetches every link in a letter
  // before anyone reads it must not be able to delete a space by doing its job,
  // so the act is the POST and the page is what asks for it.
  //
  // A space that is not this person's answers exactly what a space that does
  // not exist answers: a stranger learns nothing about anybody's address here.
  //
  // The POST is a write, so a page at any other address is refused before it
  // gets here (@yaks/platform/routes `guarded`). `SameSite=Lax` is no help with that: every
  // space is same-site with the apex, so a form posted from a page in anybody's
  // space arrives carrying the cookie (T-37874).
  let closing = async (
    req: Request,
    env: E,
    slug: string,
    form: { confirm: string; token: string },
  ) => {
    let url = new URL(req.url)
    let person = await host.browser(env, req)
    // Signed out — which is what an agent is here, having no cookie — they are
    // sent to sign in and handed back to this very page (T-32593). The return
    // address is on our own zone by construction.
    if (!person) {
      return redirect(
        `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
      )
    }
    // Fresh reads, every one: this is the one act that cannot be taken back, so
    // an app made a moment ago must not be missed because a 30-second read cache
    // had not heard of it — its store and its bytes would outlive the space and
    // be inherited by whoever takes the address next (directory.ts fresh,
    // billing.ts reads the same way).
    let dir = host.directory(env)
    let space = await dir.space(slug)
    if (!space || (await dir.role(space, person)) != 'owner') {
      return host.pages.lost(env)
    }
    let d = await doomed(dir, space, person)
    // The letter's ticket, if this visit carries one: minted for this space and
    // this person, and dead after an hour (erase.ts). It stands in for typing
    // the name, because following a link out of a letter that named everything
    // about to go is the deliberate act the typing is there to be — and it is
    // what carries `forever`.
    let held = req.method == 'POST'
      ? form.token
      : url.searchParams.get('t') ?? ''
    let ok = held ? await ticketed(held, host.secret(env)) : null
    let mine = !!ok && ok.space == space.eid && ok.person == person
    let forever = mine && !!ok?.forever && !!space.trashed
    let lines = forever ? naming(d, env) : keeping(d, env)
    let stop = await host.refused(space, env) ||
      // Already there, and this visit is not the one that erases it: trashing
      // again would change its original trash mark for no reason, so nothing
      // happens and they are told both ways out.
      (space.trashed && !forever
        ? `${slug} is already in the trash. Restore it at https://${slug}.${
          apex(env)
        }/, or ask your ` +
          'assistant to delete it for good'
        : '')
    if (stop) {
      return host.pages.askDelete(
        { slug, lines, stop, forever, status: 409 },
        env,
      )
    }
    if (req.method != 'POST') {
      return host.pages.askDelete({
        slug,
        lines,
        forever,
        token: mine ? held : null,
        why: held && !mine
          ? 'That link has expired or was for something else. You can still ' +
            'delete this space by typing its name.'
          : undefined,
      }, env)
    }
    if (!mine && form.confirm.trim() != slug) {
      return host.pages.askDelete({
        slug,
        lines,
        forever,
        why: `Type ${slug} exactly, and it goes${
          forever ? '' : ' to the trash'
        }.`,
        status: 400,
      }, env)
    }
    try {
      let who = { person, role: 'owner' as const }
      if (!forever) {
        await host.trashSpace(env, dir, space, who)
        return host.pages.deleted(kept(d, env), false, env)
      }
      let out = await host.erase(env, dir, d, who)
      return host.pages.deleted(went(d, out, env), !out.trashed, env)
    } catch (e) {
      // What could not be finished is said on the page rather than swallowed
      // behind the soft error page: a domain its provider would not give back is
      // the one failure here that costs money, and asking again finishes what
      // did not go (erase.ts holds the order that makes that safe).
      caught(e, { request: 'POST /manage (delete)', space: slug })
      return host.pages.askDelete({
        slug,
        lines,
        forever,
        why: unfinished(e),
        status: 502,
      }, env)
    }
  }

  // `/space/<slug>/confirm/<kind>/<target>`, the only door an act that cannot
  // be undone is done at (@yaks/dashboard/confirm-kind `confirmDoor`).
  let confirming = async (
    req: Request,
    env: E,
    slug: string,
    kind: string,
    target: string,
    form: { confirm: string; token: string },
  ) => {
    let url = new URL(req.url)
    let person = await host.browser(env, req)
    let k = Object.hasOwn(kinds, kind) ? kinds[kind] : null
    let dir = host.directory(env)
    let door = await confirmDoor({
      kind: k,
      env,
      dir,
      person,
      slug,
      target,
      method: req.method,
      token: req.method == 'POST'
        ? form.token
        : url.searchParams.get('t') ?? '',
      confirm: form.confirm,
      open: (token) => confirmed(token, host.secret(env)),
    })
    if (door.to == 'sign_in') {
      return redirect(
        `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
      )
    }
    if (door.to == 'lost') return host.pages.lost(env)
    if (door.to == 'ask') return host.pages.askConfirm(door.page, env)
    try {
      let who = { person: person!, role: 'owner' as const }
      return host.pages.acted(
        await k!.act(env, dir, door.space, door.target, who),
        env,
      )
    } catch (e) {
      caught(e, { request: `POST /space/confirm/${kind}`, space: slug })
      return host.pages.askConfirm({
        ...door.page,
        why: unfinished(e),
        status: 502,
      }, env)
    }
  }

  // Taking an address: the space wears the slug its owner chose, at any time —
  // the same move space_set makes (directory.ts `rename`, D-131924), so the
  // apps go with it, the address it leaves redirects until another space takes
  // it, and nothing in the bucket moves. Answers the address or a sentence,
  // never both; the card renders whichever it gets.
  //
  // `at` names which space, for the owner block on a space's own page, where
  // the answer is the space being looked at rather than whichever one `own()`
  // calls theirs (apps.ts `saved`, T-34236). Without it, their own.
  let choose = async (
    env: E,
    person: string,
    want: string,
    at?: Space,
  ): Promise<{ address?: string; slug?: string; error?: string }> => {
    let dir = host.directory(env)
    let space = at ?? await dir.own(person)
    if (want == space.slug) {
      return { address: `${want}.${apex(env)}`, slug: want }
    }
    if (!SLUG.test(want)) {
      return {
        error: 'An address is lowercase letters, numbers and dashes, ' +
          'starting with a letter or a number — like dana or dana-notes.',
      }
    }
    if (unspaced(want)) {
      return {
        error: `${want}.${apex(env)} is kept for yaks.app itself. Try another?`,
      }
    }
    if (await dir.space(want)) {
      return { error: `${want}.${apex(env)} is taken. Try another?` }
    }
    try {
      // The title follows the address for a space nobody has named, which is
      // known by the name it answers to (directory.ts `own`); a name somebody
      // gave it stays.
      await dir.rename(space, {
        slug: want,
        title: space.title == space.slug ? want : null,
      }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
    } catch {
      // Two people can want one name at once; the unique slug decides, and the
      // loser is told the ordinary thing rather than shown a broken page.
      return { error: `${want}.${apex(env)} is taken. Try another?` }
    }
    return { address: `${want}.${apex(env)}`, slug: want }
  }

  return { closing, confirming, choose }
}
