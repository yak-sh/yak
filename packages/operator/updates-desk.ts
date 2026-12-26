// What a person's Updates are read from and answered in
// (@yaks/dashboard/updates-across `Desk`): the Operator's store, the
// directory's offers, requests and messages, and a space's files and drafts,
// which a choice on a card shows. The host lends how each is reached.
import type { Desk } from '@yaks/dashboard/updates-across'
import { UPDATE_WAITING, waitingFrom } from '@yaks/dashboard/update-waiting'
import { actedOf, updateAct } from '@yaks/dashboard/updates-act'
import {
  type UpdatesAsked,
  updatesFound,
  updatesRead,
} from '@yaks/dashboard/updates-read'
import {
  answerTransfer,
  transferUpdates,
} from '@yaks/directory/app-transfer-tool'
import type { Clock } from '@yaks/fp'
import {
  answerFriend,
  type Friendly,
  friendUpdates,
  messageUpdates,
  replyFriend,
} from '@yaks/friends/friend-acts'
import type { Bundle } from '@yaks/graph'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Proposing } from '@yaks/release/app-proposal-tool'
import {
  answerProposal,
  proposalUpdates,
} from '@yaks/release/app-proposal-updates'
import { type AppDraft, draftsOf, theirs } from '@yaks/release/written'
import { fileAnswer } from '@yaks/serving/space-file'
import { CallError } from '@yaks/tools/errors'

/** What Updates read of a deploy's env. */
export type DeskEnv = Host & {
  CLOCK?: Clock
  BLOBS: Parameters<typeof fileAnswer>[0]
  SESSION_SECRET?: string
}

/** What a host lends a person's Updates. */
export type DeskHost<E> = {
  directory: (env: E) => Directory
  /** a query, and a write, of the space's Operator store as `who` */
  query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
  apply: (env: E, space: Space, who: Who, rows: Bundle[]) => Promise<Bundle[]>
  friends: (env: E) => Friendly
  /** proposals as `person` reads them, or, with no directory held, answers
   * them */
  proposing: (env: E, person: string, held?: Directory) => Promise<Proposing>
  /** the app `slug` as `person` may use it; a refusal is a `CallError` */
  appIn: (
    env: E,
    person: string,
    space: Space,
    slug: string,
  ) => Promise<{ app: App; who: Who }>
  /** where `person`'s own preview link to a draft opens */
  linkTo: (
    env: E,
    person: string,
    space: Space,
    app: App,
    who: Who,
    draft: AppDraft,
  ) => Promise<string>
}

/** A person's Updates over a host. */
export type UpdatesDesks<E> = {
  updatesDesk: (env: E, held?: Directory) => Desk<Who>
  /** What a choice of a person's question shows, read from their Updates
   * (`?shown=<question>&eid=<file>`): a file kept in the space, a picture
   * opening in place and anything else saved; or an app's draft
   * (`?draft=<app>`), sent on to the reader's own preview link, which the
   * platform lets the page frame. Undefined for a read that names neither. */
  shownAnswer: (
    req: Request,
    env: E,
    space: Space,
    who: Who,
  ) => Promise<Response | undefined>
}

/** A person's Updates over what a host lends. */
export let updatesDesks = <E extends DeskEnv>(
  host: DeskHost<E>,
): UpdatesDesks<E> => {
  // One read of their Updates, asked of the space's Operator store.
  let readOf = async (
    env: E,
    space: Space,
    who: Who,
    asked: Omit<UpdatesAsked, 'space'>,
  ) =>
    updatesFound(
      await host.query(
        env,
        space,
        who,
        updatesRead({ ...asked, space: space.eid }),
      ) as Bundle[],
    )

  let updatesDesk = (env: E, held?: Directory): Desk<Who> => {
    let opened = held
    let dir = () => opened ??= host.directory(env)
    return {
      host: env,
      clock: env.CLOCK,
      read: async (space, who, filter) => {
        let read = await readOf(env, space, who, filter)
        if (!read?.updates) throw new Error('The Operator answered no Updates')
        return { updates: read.updates, waiting: read.waiting ?? 0 }
      },
      count: async (space, who) => {
        let [row] = await host.query(
          env,
          space,
          who,
          UPDATE_WAITING,
        ) as Bundle[]
        if (!row) throw new Error('The Operator answered no Updates count')
        return waitingFrom(row).count
      },
      act: async (space, who, acting) => {
        let acted = actedOf(
          await host.apply(env, space, who, [updateAct(acting)]),
        )
        let { refused } = acted
        if (refused) throw new CallError(refused.code, refused.message)
        return acted
      },
      requests: async (space, who, history, files) =>
        (await Promise.all([
          transferUpdates(dir(), space, who, history),
          friendUpdates(dir(), space, who),
          proposalUpdates(
            await host.proposing(env, who.person ?? '', dir()),
            space,
            who,
            files,
          ),
        ])).flat(),
      messages: (space, who, q) => messageUpdates(dir(), space, who, q),
      seated: (person) => Promise.resolve(dir().seated(person)),
      seat: (space, person) => dir().seat(space, person, true),
      proposal: async (space, who, proposal, verdict, reason) =>
        answerProposal(
          await host.proposing(env, who.person ?? ''),
          space,
          who,
          proposal,
          verdict,
          reason,
        ),
      transfer: (space, who, transfer, answer) =>
        answerTransfer(
          host.friends(env).directory,
          space,
          who,
          transfer,
          answer,
        ),
      friend: (who, person, verdict, receipt) =>
        answerFriend(host.friends(env), who, person, verdict, receipt),
      message: (who, friend, words) =>
        replyFriend(host.friends(env), who, friend, words),
    }
  }

  let shownAnswer: UpdatesDesks<E>['shownAnswer'] = async (
    req,
    env,
    space,
    who,
  ) => {
    let q = new URL(req.url).searchParams
    let missing = (what: string) =>
      new Response(`That ${what} is missing.`, { status: 404 })
    if (q.has('shown')) {
      let file = (await readOf(env, space, who, {
        shown: q.get('shown') ?? '',
        eid: q.get('eid') ?? '',
      }))?.file
      return file ? fileAnswer(env.BLOBS, space, file, req) : missing('file')
    }
    if (!q.has('draft')) return undefined
    if (!env.SESSION_SECRET) return missing('draft')
    let dir = host.directory(env), person = who.person ?? ''
    // A draft by its own id, or an app's, whose draft is the reader's own
    // (@yaks/release/written `theirs`).
    let shown = q.get('draft')!
    if (!/^[0-9a-f-]{36}$/i.test(shown)) return missing('draft')
    let named = await dir.draftAt(shown)
    let held = await dir.appAt(named?.app ?? shown)
    if (!held || held.app.space != space.eid) return missing('draft')
    let found = await host.appIn(env, person, space, held.app.slug)
      .catch((e) => e instanceof CallError ? null : Promise.reject(e))
    if (!found) return missing('draft')
    let of = named?.draft ??
      theirs(await draftsOf(dir, found.app), found.who)
    if (!of) return missing('draft')
    let at = await host.linkTo(env, person, space, found.app, found.who, of)
    return new Response(null, { status: 302, headers: { location: at } })
  }

  return { updatesDesk, shownAnswer }
}
