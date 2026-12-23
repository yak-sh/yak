import { friendHost } from './friends.ts'
// How the Worker reaches what Updates are read from and answered in
// (@yaks/platform/updates-across `Desk`): the Operator's store in its builder
// object, the directory's offers, requests and messages, and a space's files
// and drafts, which a choice on a card shows.
import {
  answerTransfer,
  transferUpdates,
} from '@yaks/platform/app-transfer-tool'
import {
  answerProposal,
  proposalUpdates,
} from '@yaks/platform/app-proposal-updates'
import { proposalHost } from './app-proposals.ts'
import {
  answerFriend,
  friendUpdates,
  messageUpdates,
  replyFriend,
} from '@yaks/platform/friend-acts'
import { bound, type Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import type { Desk } from '@yaks/platform/updates-across'
import type { Bundle } from '@yaks/graph'
import { UPDATE_WAITING, waitingFrom } from '@yaks/platform/update-waiting'
import {
  type UpdatesAsked,
  updatesFound,
  updatesRead,
} from '@yaks/platform/updates-read'
import { storeApply, storeQuery } from './build-door.ts'
import { actedOf, updateAct } from '@yaks/platform/updates-act'
import { browserImmutable } from '@yaks/platform/kept'
import { PICTURES } from '@yaks/session/conversation'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { type Directory, directory, directoryOf, fetch } from './directory.ts'
import { inApp } from './tool.ts'
import { draftsOf, theirs } from '@yaks/platform/written'
import { CallError } from '@yaks/tools/errors'

// One read of their Updates, asked of the space's Operator store.
let readOf = async (
  env: Env,
  space: Space,
  who: Who,
  asked: Omit<UpdatesAsked, 'space'>,
) =>
  updatesFound(
    await storeQuery(
      env,
      space,
      who,
      updatesRead({ ...asked, space: space.eid }),
    ) as Bundle[],
  )

export let updatesDesk = (env: Env, held?: Directory): Desk<Who> => {
  let opened = held
  let dir = () => opened ??= directory(bound(env.DIRECTORY, fetch, env))
  return {
    host: env,
    clock: env.CLOCK,
    read: async (space, who, filter) => {
      let read = await readOf(env, space, who, filter)
      if (!read?.updates) throw new Error('The Operator answered no Updates')
      return { updates: read.updates, waiting: read.waiting ?? 0 }
    },
    count: async (space, who) => {
      let [row] = await storeQuery(env, space, who, UPDATE_WAITING) as Bundle[]
      if (!row) throw new Error('The Operator answered no Updates count')
      return waitingFrom(row).count
    },
    act: async (space, who, acting) => {
      let acted = actedOf(
        await storeApply(env, space, who, [updateAct(acting)]),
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
          proposalHost({ env, dir: dir(), person: who.person ?? '' }),
          space,
          who,
          files,
        ),
      ])).flat(),
    messages: (space, who, q) => messageUpdates(dir(), space, who, q),
    seated: (person) => Promise.resolve(dir().seated(person)),
    seat: (space, person) => dir().seat(space, person, true),
    proposal: (space, who, proposal, verdict, reason) =>
      answerProposal(
        proposalHost({
          env,
          dir: directoryOf(env.STORE, env),
          person: who.person ?? '',
        }),
        space,
        who,
        proposal,
        verdict,
        reason,
      ),
    transfer: (space, who, transfer, answer) =>
      answerTransfer(friendHost(env).directory, space, who, transfer, answer),
    friend: (who, person, verdict, receipt) =>
      answerFriend(friendHost(env), who, person, verdict, receipt),
    message: (who, friend, words) =>
      replyFriend(friendHost(env), who, friend, words),
  }
}

/** A file kept in the space, as a page shows it: a picture in place, and
 * anything else saved. */
export let fileAnswer = async (
  env: Env,
  space: Space,
  file: { address: string; media_type: string },
  req?: Request,
) => {
  let kept = await env.BLOBS.get(attachmentKey(space, file.address))
  if (!kept) {
    return new Response('The requested file is missing.', { status: 404 })
  }
  let shows = PICTURES.includes(file.media_type)
  return new Response(kept.body, {
    headers: {
      'content-type': shows ? file.media_type : 'application/octet-stream',
      'content-disposition': shows ? 'inline' : 'attachment',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': named(req, file)
        ? browserImmutable
        : 'private, no-store',
    },
  })
}

let named = (req: Request | undefined, file: { address: string }) =>
  !!req && new URL(req.url).searchParams.get('sha') == file.address

/** What a choice of a person's question shows, read from their Updates
 * (`?shown=<question>&eid=<file>`): a file kept in the space, a picture
 * opening in place and anything else saved; or an app's draft
 * (`?draft=<app>`), sent on to the reader's own preview link (preview.ts
 * `linkOf`), which the platform lets the page frame. Undefined for a read
 * that names neither. */
export let shownAnswer = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
): Promise<Response | undefined> => {
  let q = new URL(req.url).searchParams
  let missing = (what: string) =>
    new Response(`That ${what} is missing.`, { status: 404 })
  if (q.has('shown')) {
    let file = (await readOf(env, space, who, {
      shown: q.get('shown') ?? '',
      eid: q.get('eid') ?? '',
    }))?.file
    return file ? fileAnswer(env, space, file, req) : missing('file')
  }
  if (!q.has('draft')) return undefined
  if (!env.SESSION_SECRET) return missing('draft')
  let dir = directoryOf(env.STORE)
  // A draft by its own id, or an app's, whose draft is the reader's own
  // (written.ts `theirs`).
  let shown = q.get('draft')!
  if (!/^[0-9a-f-]{36}$/i.test(shown)) return missing('draft')
  let named = await dir.draftAt(shown)
  let held = await dir.appAt(named?.app ?? shown)
  if (!held || held.app.space != space.eid) return missing('draft')
  let ctx = { env, dir, person: who.person ?? '' }
  let found = await inApp(ctx, { space: space.slug, app: held.app.slug })
    .catch((e) => e instanceof CallError ? null : Promise.reject(e))
  if (!found) return missing('draft')
  let of = named?.draft ??
    theirs(await draftsOf(dir, found.app), found.who)
  if (!of) return missing('draft')
  let { linkOf } = await import('./preview.ts')
  let { at } = await linkOf(ctx, space, found.app, found.who, of)
  return new Response(null, { status: 302, headers: { location: at } })
}
