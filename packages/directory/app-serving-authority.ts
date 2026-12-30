// Request admission follows the directory snapshot without moving behind a
// revision this app already accepted. Hosts supply persistence and transactions.
import { type Row } from '@yaks/platform/directory-row'
import { line, sub } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type Level, type Mode, mode } from '@yaks/member'
import { EPOCH, FENCE_WAIT } from './directory-copy.ts'
import {
  PLATFORM_SPACE,
  PLATFORM_STORE,
  platformSpace,
} from '@yaks/platform/names'
import { ROUTE_MEMORY } from '@yaks/store/route-memory'
import { APP_ROLES, FRIEND_READER, MADE_UP, PASSES } from '@yaks/platform/names'
import {
  appStanding,
  VISIT,
  type Vouch,
  vouchOf,
} from '@yaks/member/app-authority'
import { appAbout, directory } from './directory.ts'
import { BRANCH, STATIC_QUERY } from '@yaks/store/door'
import { visitEdge, visitOfRow, visitorRole } from '@yaks/visits/visits'
import { inFlight } from '@yaks/workerd/shared'

/** What a store keeps of the directory's word on the app it serves. */
export type Word =
  | 'name'
  | 'app'
  | 'space'
  | 'access'
  | 'mail'
  | 'phone'
  | 'bcc'
  | 'policy'

// The words whose empty value is news too: a number or a copy taken away.
let EMPTIED: Word[] = ['phone', 'bcc']
// The words that change what the store composes.
let REBUILT: Word[] = ['name', 'app', 'bcc']
/** What the store lends: its kept words, its directory and its transaction. */
export type Host = {
  read(key: Word): string | null
  write(key: Word, value: string): void
  /** `key` read as `value` at once, and written once the answer has left. */
  hold(key: Word, value: string): void
  copy(): unknown
  directory(): unknown
  now(): number
  transport(): { fetch(request: Request): Promise<Response> }
  vouch(value: Vouch): void
  roles?(names: string[]): Level | null
  /** Whether any of these passes works now, by this store's own rows. */
  passes?(eids: string[]): boolean
  atomic(run: () => void): void
  bind(): void
  mode(value: Mode): void
}

// The access row follows the pair it belongs to: the app this store serves
// and that app's mode. A new app with the mode it already held (an erased
// app's store recovered under a new app row) is news for the row too, or the
// row stays on the app the store no longer serves and @yaks/member, reading
// the served app, finds none.
export let told = (
  news: Map<Word, string>,
  host: Pick<Host, 'read' | 'mode'>,
): void => {
  let access = host.read('access')
  if (access && (news.has('app') || news.has('access'))) {
    host.mode(mode(access))
  }
}

/** Admission of a store's requests, by the directory's word. */
export type ServingAuthority = {
  /** Take in what a request says of the app, never behind an accepted revision. */
  learn: (req: Request) => Promise<void>
  /** The words a request says that the store does not hold yet. */
  heard: (req: Request) => [Word, string][]
  /** Reread the caller's standing; answers the revision it was read at. */
  recheck: (
    req: Request,
    expired?: { space: string | null },
  ) => Promise<number>
  /** Whether a request says nothing new, its revision held if it is later. */
  unchanged: (req: Request) => boolean
}

/** A store's {@link ServingAuthority} over what `host` lends. */
export let servingAuthority = (host: Host): ServingAuthority => {
  // Rechecks asking the directory the same question in one invocation share
  // its answer. A write delivered to a reader's sockets rechecks every socket
  // (@yaks/durable-object/sockets `authorize`), and a page can hold dozens:
  // each asking alone queued them all at the directory, and the request that
  // wrote waited behind them.
  let asked = {}
  let ask = (q: string, signal?: AbortSignal) =>
    inFlight(asked, q, async () => {
      let answer = await host.transport().fetch(
        new Request(`http://directory/query?q=${encodeURIComponent(q)}`, {
          headers: { [STATIC_QUERY]: '1' },
          signal,
        }),
      )
      let revision = answer.headers.get(EPOCH)
      if (!answer.ok || revision == null || !/^\d+$/.test(revision)) {
        await answer.body?.cancel()
        throw Object.assign(
          new Refused('Serving authorization unavailable'),
          { status: 503 },
        )
      }
      return { revision, rows: await answer.json() as Bundle[] }
    })

  let learn = async (req: Request) => {
    let revision = policy(req)
    if (appMetadata(req) && (revision != null || host.copy())) {
      if (revision == null) {
        throw Object.assign(new Refused('Serving authorization unavailable'), {
          status: 503,
        })
      }
      let began = host.now()
      let memory = req.headers.get(ROUTE_MEMORY)
      let floor = Number(host.read('policy') ?? 0)
      let expired: { space: string | null } | undefined
      if (memory != null) {
        let app = host.read('app')
        if (app && app !== req.headers.get('x-yak-app')) {
          throw new Refused('app unavailable')
        }
        if (/^\d+$/.test(memory) && began < Number(memory)) {
          if (revision < floor) {
            // The remembered standing can answer this request. The Store's
            // current declaration and metadata still govern the Store.
            req.headers.delete('x-yak-release')
            return
          }
        } else {
          // A write kept in the log can land well after the kernel sent it.
          // Refresh its standing without carrying old metadata forward.
          expired = {
            space: req.headers.get('x-yak-space') ?? host.read('space'),
          }
          for (
            let header of [
              ROUTE_MEMORY,
              'x-yak-release',
              'x-yak-space',
              'x-yak-mail',
              'x-yak-phone',
              'x-yak-bcc',
              'x-yak-at',
            ]
          ) req.headers.delete(header)
          revision = await recheck(req, expired)
        }
      }
      while (revision < Number(host.read('policy') ?? 0)) {
        if (!host.directory() || host.now() - began >= FENCE_WAIT) {
          throw Object.assign(
            new Refused('Serving authorization unavailable'),
            {
              status: 503,
            },
          )
        }
        revision = await recheck(req, expired)
      }
    }
    // Reject outside the transaction: that helper treats a failure as a broken schema.
    // No yield separates this check from the synchronous transaction below.
    policyFloor(req)
    // The authority check yields. Recheck the local floor inside remember:
    // another request may have accepted a newer revision while it was away.
    // An equal persisted revision with unchanged metadata has nothing to write.
    if (
      heard(req).length ||
      (revision != null && host.read('policy') != String(revision))
    ) {
      host.atomic(() => remember(req))
    } else if (appMetadata(req) && host.read('policy') != null) {
      remember(req)
    }
  }

  // Reread metadata and standing in one directory snapshot; never carry an
  // old role into a newly accepted revision. A stranger with no seat stands
  // by their browser's visit to the app (@yaks/visits/visits `visitorRole`),
  // and one holding nothing at all by the passes the kernel checked they hold,
  // while one of them works (@yaks/member/passes): as a viewer, whose reads
  // the passes scope. The platform's admin, vouched for as one, stands as an
  // owner with no seat here, as at every tool door (@yaks/identity/admission
  // `admin`), while they still own the platform's space.
  let recheck = async (
    req: Request,
    expired?: { space: string | null },
  ): Promise<number> => {
    let app = req.headers.get('x-yak-app') ?? host.read('app')
    let person = req.headers.get('x-yak-person')
    let via = req.headers.get('x-yak-via')
    let edge = via ? visitEdge(via, app!) : null
    // A query returns only what it names, and a visitor's standing is read from
    // the app's offer and its sample (@yaks/visits/visits `visitorRole`).
    let at = app ?? ''
    let itself = !!app && person === app
    let seat = person && !itself
      ? line`|.member.person=${person}&?member|.grant.app=${at}&.grant.person=${person}&?grant`
      : line``
    let vouchedAdmin = !!person && !itself &&
      req.headers.get('x-yak-administrative') == '1'
    let platform = vouchedAdmin
      ? line`|.space.store=${PLATFORM_SPACE}&?space`
      : line``
    let visit = edge ? line`|.entity.eid=${edge}&?visit` : line``
    let definitionAt = line`.entity.eid=${at}&?app&?published&?demo`
    let live = expired
      ? line`(${sub(definitionAt)}&?trashed)${
        sub(
          expired.space
            ? line`|(.entity.eid=${expired.space}&?space&?trashed)`
            : line``,
        )
      }`
      : definitionAt
    // Select the authority fields without loading release or offer metadata.
    let q = line`(${sub(live)}${sub(seat)}${sub(platform)}${
      sub(visit)
    })&.fields=app.space,space.store,app.access,published.name,demo.store,member.space,member.role,grant.access,visit.store,visit.adopted,trashed`
    let { revision: raw, rows } = await ask(
      q,
      req.method === 'GET' ? req.signal : undefined,
    )
    let row = rows.find((r) => r.entity.eid == app && r.app)
    let definition = row?.app as Comp | undefined
    if (!definition || definition.trashed || (expired && row?.trashed)) {
      throw new Refused('app unavailable')
    }
    let space = typeof definition.space == 'string'
      ? definition.space
      : (definition.space as { eid?: string } | undefined)?.eid
    if (
      expired?.space && (expired.space != space ||
        rows.some((r) => r.entity.eid == space && r.trashed))
    ) {
      throw new Refused('app unavailable')
    }
    let seatIn = (at: string | undefined) =>
      rows.find((r) => {
        let m = r.member as Comp | undefined
        let held = typeof m?.space == 'string'
          ? m.space
          : (m?.space as { eid?: string } | undefined)?.eid
        return held == at && !!m
      })?.member as Comp | undefined
    let member = seatIn(space)
    let meta = vouchedAdmin
      ? rows.find((r) => platformSpace(r.space as Comp | undefined))?.entity.eid
      : undefined
    let admin = !!meta && seatIn(meta)?.role == 'owner'
    let grants = rows.flatMap((r) =>
      r.grant ? [String((r.grant as Comp).access)] : []
    )
    let visitor = edge
      ? visitorRole(
        appAbout(row as Row),
        req.headers.get('x-store') ?? host.read('name'),
        visitOfRow(rows.find((r) => r.entity.eid == edge)?.visit as Comp),
      )
      : null
    // The kernel authenticated the app as itself. Its standing follows
    // the app's live row, since it has no seat in its own roster.
    let standing = appStanding(
      admin ? 'owner' : member?.role as Level | undefined,
      grants,
    )
    let role = itself
      ? 'editor'
      : standing.roles && host.roles
      ? host.roles(standing.roles)
      : standing.role ?? visitor
    let passes = req.headers.get(PASSES)?.split(',').filter(Boolean)
    if (!role && passes?.length && host.passes?.(passes)) role = 'viewer'
    req.headers.set('x-yak-app', app!)
    if (expired && space) req.headers.set('x-yak-space', space)
    req.headers.set('x-yak-access', mode(definition.access))
    req.headers.set('x-yak-policy', raw)
    // An app test's made-up person has no row here to read: on the test's
    // branch their standing stays the one the test gave them.
    if (req.headers.has(MADE_UP) && req.headers.has(BRANCH)) return Number(raw)
    req.headers.delete('x-yak-role')
    req.headers.delete(APP_ROLES)
    req.headers.delete(VISIT)
    req.headers.delete(FRIEND_READER)
    if (
      definition.access == 'friends' && !role && person && space &&
      await directory(host.transport()).friendOfOwner(space, person)
    ) {
      req.headers.set(FRIEND_READER, '1')
    }
    if (person || via) host.vouch({ ...vouchOf(req), level: null })
    if (
      (person || via) &&
      (role == 'owner' || role == 'editor' || role == 'viewer')
    ) {
      req.headers.set('x-yak-role', String(role))
    }
    if (standing.roles) req.headers.set(APP_ROLES, standing.roles.join(','))
    if (visitor) req.headers.set(VISIT, '1')
    return Number(raw)
  }

  let appMetadata = (req: Request): boolean => {
    return (req.headers.get('x-store') ?? host.read('name')) !=
        PLATFORM_STORE &&
      ['x-yak-app', 'x-yak-access', 'x-yak-mail', 'x-yak-policy'].some((h) =>
        req.headers.has(h)
      )
  }

  let policy = (req: Request): number | null => {
    if (!appMetadata(req)) return null
    let raw = req.headers.get('x-yak-policy')
    if (raw == null) return null
    let revision = /^\d+$/.test(raw) ? Number(raw) : NaN
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw Object.assign(
        new Refused('Invalid serving authorization revision'),
        { status: 503 },
      )
    }
    return revision
  }

  let heard = (req: Request): [Word, string][] => {
    let name = req.headers.get('x-store')
    let said: [Word, string | null][] = [['name', name]]
    if ((name ?? host.read('name')) != PLATFORM_STORE) {
      said.push(
        ['app', req.headers.get('x-yak-app')],
        // The space it is in, the directory's word as well: whose connections
        // its chat messages may be posted by (chat.ts `appChatters`) and whose
        // number its texts leave from (@yaks/phone/app-texts).
        ['space', req.headers.get('x-yak-space')],
        ['access', req.headers.get('x-yak-access')],
        // The address this app's letters leave from (directory.ts `mailbox`).
        // Like the access mode it is the directory's word and is followed
        // rather than argued with — an app renamed, or made the space's front
        // page, writes from its new address on the very next request. Nothing
        // is rebuilt for it: `#posting` reads the word at write time.
        ['mail', req.headers.get('x-yak-mail')],
        // The app's own number, the same way: the directory's word, read at
        // send time (@yaks/phone/app-texts). Empty is a word too, the number taken
        // away, which sends the app's texts back to its pilot.
        ['phone', req.headers.get('x-yak-phone')],
        // Where the owner's copy of its mail goes, the same way, empty when
        // they turned it off. It decides whether the store copies replies
        // (@yaks/mail `mail_copy`), so it is a rebuild.
        ['bcc', req.headers.get('x-yak-bcc')],
      )
    }
    return said.filter((s): s is [Word, string] =>
      s[1] != null && (!!s[1] || EMPTIED.includes(s[0])) &&
      s[1] != host.read(s[0])
    )
  }

  let policyFloor = (req: Request) => {
    let revision = policy(req)
    let floor = host.read('policy')
    if (
      appMetadata(req) && floor != null &&
      (revision == null || revision < Number(floor))
    ) {
      throw Object.assign(new Refused('Stale serving authorization'), {
        status: 503,
      })
    }
  }

  let remember = (req: Request) => {
    policyFloor(req)
    let revision = policy(req)
    let floor = host.read('policy')
    // No metadata, mode or person vouch may be installed before this check.
    if (revision != null && (floor == null || revision > Number(floor))) {
      host.write('policy', String(revision))
    }
    let news = new Map(heard(req))
    for (let [k, v] of news) host.write(k, v)
    // The name is what says whether this object is the directory, so learning
    // it for the first time can change which vocabulary it speaks — and the
    // object was constructed before any request could tell it. The app it
    // holds is what its guard asks about. The owner's copy is which effects
    // the store runs. Any is one rebuild, however many of them a request said.
    if (REBUILT.some((w) => news.has(w))) host.bind()
    told(news, host)
  }
  // A fitted listing can advance the same floor as learn(), provided the
  // authority has no metadata to install or standing to refresh. Its answer
  // stands under the revision it was vouched at whether or not the floor is
  // written yet, and a floor a reset loses leaves the store as it was before
  // the read, so the floor is held at once and written behind the answer:
  // a write before it would hold the answer until confirmed.
  let unchanged = (req: Request): boolean => {
    if (req.headers.has(ROUTE_MEMORY) || heard(req).length) return false
    let raw = req.headers.get('x-yak-policy')
    if (raw == null || !/^\d+$/.test(raw)) return false
    let revision = Number(raw)
    let floor = host.read('policy')
    if (!Number.isSafeInteger(revision) || revision < Number(floor)) {
      return false
    }
    if (floor == null || revision > Number(floor)) {
      host.hold('policy', String(revision))
    }
    return true
  }
  return { learn, heard, recheck, unchanged }
}
