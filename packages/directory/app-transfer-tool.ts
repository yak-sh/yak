// Offers of an app or a domain to another person or space: making one,
// moving an app between an owner's own spaces, and what waits in Updates.
import { type Row } from '@yaks/platform/directory-row'
import {
  type Answer,
  answers,
  type Request as TransferRequest,
  type Transfer,
} from './app-transfer.ts'
import type {
  Answer as DomainAnswer,
  Request as DomainTransfer,
} from '@yaks/platform/domain-transfer'
import { mint } from '@yaks/graph/identity'
import { line, sub } from '@yaks/query'
import { sendable } from '@yaks/mail'
import { canon } from '@yaks/identity/signin'
import { type Directory } from '@yaks/platform/directory-client'
import { idOf } from '@yaks/platform/listing'
import { type Walk, walkTo } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { vouched, type Who } from '@yaks/platform/caller'
import { owner, type Reach } from '@yaks/platform/tool-reach'
import type { Comp } from '@yaks/graph'
import type { Answer as Said } from '@yaks/platform/app-answer'
import { EID, flag, refuse } from '@yaks/tools/arguments'
import type { Update } from '@yaks/dashboard/offer-rows'
import { recipientOf } from '@yaks/platform/friend-recipient'

let apply = (
  dir: Directory,
  who: Who,
  asked: TransferRequest | DomainTransfer,
  key = '$appTransfer',
) =>
  dir.stamp({
    entities: [{ entity: { eid: key }, [key]: asked }],
  }, vouched(who))

/** Offer a domain to another space, whose owner answers in Updates. */
export let offerDomain = async (
  dir: Directory,
  space: Space,
  who: Who,
  hostname: string,
  destination: string,
): Promise<string> => {
  if (!who.person || who.role != 'owner') {
    throw refuse('access', 'Only an owner can offer this domain.')
  }
  let [hosts, target] = await Promise.all([
    dir.hosts(space),
    dir.space(destination),
  ])
  let host = hosts.find((row) => row.name == hostname && !row.trashed)
  if (!host) throw refuse('missing', 'This space does not hold that domain.')
  if (!target) throw refuse('missing', 'No space has that address.')
  await apply(dir, who, {
    person: who.person,
    at: new Date().toISOString(),
    eid: mint(),
    offer: { host: host.eid, from: space.eid, to: target.eid },
  }, '$domainTransfer')
  return `Transfer offered. An owner of ${
    target.title || target.slug
  } can respond in Updates.`
}

/** The sign-in email a transfer names, by a friend or by the address. */
export let transferEmail = async (
  dir: Directory,
  person: string,
  args: Record<string, unknown>,
): Promise<string> => {
  let email = canon(await recipientOf(dir, person, args))
  if (!sendable(email)) {
    throw refuse('arguments', 'Enter the recipient’s yaks.app sign-in email.')
  }
  return email
}

/** app_transfer: offer an app to a person, or move it between the caller's own
 * spaces. */
export let transferred = async (
  reach: Pick<Reach, 'app'>,
  { person, transfers: dir }: { person: string; transfers: Directory },
  args: Comp,
): Promise<Said> => {
  let { space, app, who } = owner(await reach.app(args, true))
  if (args.to != null) return move(dir, person, who, space, app, args)
  let email = await transferEmail(dir, person, args)
  let recipient = await dir.personAt(email)
  if (!recipient) {
    throw refuse('missing', 'No yaks.app account has that sign-in email.')
  }
  let applied = await apply(dir, who, {
    person,
    at: new Date().toISOString(),
    eid: mint(),
    offer: {
      app: app.eid,
      from: space.eid,
      recipient,
      editor: args.editor == null ? false : flag(args.editor, 'editor'),
    },
  })
  let offer = applied.find((b) => b.app_transfer) as Transfer | undefined
  if (!offer) throw new Error('App transfer did not return its offer')
  return {
    text:
      `${
        app.title || app.slug
      } was offered to ${email}. They can accept or decline it in their Updates. ` +
      'If they accept, other apps attached to this app’s store will be detached.',
    space,
    value: { transfer: offer.entity.eid },
  }
}

// An owner moving an app to another space of theirs: at once, keeping its
// data, releases and shared connections, its old address forwarding to the
// new one (`transferredApp`).
let move = async (
  dir: Directory,
  person: string,
  who: Who,
  space: Space,
  app: { eid: string; slug: string; title?: string | null },
  args: Record<string, unknown>,
) => {
  let to = String(args.to).trim().replace(/\.yaks\.app\/?$/, '')
  let target = await dir.space(to)
  if (!target) throw refuse('missing', `No space has the address ${to}.`)
  await apply(dir, who, {
    person,
    at: new Date().toISOString(),
    eid: mint(),
    move: { app: app.eid, from: space.eid, to: target.eid },
  })
  return {
    text: `${app.title || app.slug} moved to ${
      target.title || target.slug
    }. Its data, releases and connections came with it, and links to its old address, QR codes included, open it at its new one.`,
    space: target,
    value: { space: target.slug, app: app.slug },
  }
}

/** The offers of apps and domains to the space at `walk` that `person` is
 * to answer, by the walk, so a page asks them beside the read that learns
 * the space (manage.ts `foresee`). */
let offered = (dir: Directory, walk: Walk, person: string) =>
  Promise.all([
    dir.read(
      line`.app_transfer.to${
        sub(walk.path)
      }&.app_transfer.recipient=${person}&?app_transfer_answer&?created`,
    ),
    dir.domainTransfersTo(walk),
  ])

// The offers to show, newest first: those still waiting, and where `history`
// the answered ones too, which a search of their Updates finds.
let newest = (rows: Row[], history: boolean) =>
  rows.filter((r) =>
    history || !(r.app_transfer_answer || r.domain_transfer_answer)
  ).toSorted((a, b) => (b.created?.at ?? '').localeCompare(a.created?.at ?? ''))
    .slice(0, history ? undefined : 40)

let appUpdates = async (
  dir: Directory,
  space: Space,
  offers: Row[],
  history: boolean,
): Promise<Update[]> => {
  let items = newest(offers, history)
  return (await Promise.all(items.map(async (row) => {
    let offer = row.app_transfer!
    let response = row.app_transfer_answer
    let [held, giver] = await Promise.all([
      dir.appAt(idOf(offer.app)),
      dir.nameAt(idOf(offer.giver)),
    ])
    if (
      !held ||
      !response &&
        (held.app.trashed || held.space.trashed ||
          held.space.eid != idOf(offer.from))
    ) return null
    let name = held.app.title || held.app.slug
    let person = giver || 'An owner'
    let needs = !response
    return {
      eid: row.entity.eid,
      at: response?.at ?? row.created?.at ?? '',
      subject: name,
      words: needs
        ? `${person} offered you ${name} from ${held.space.slug}. Accepting moves the app, its data, files, and future charges to ${space.slug}.${
          offer.editor ? ` ${person} asked to keep editing this app.` : ''
        }`
        : response?.answer == 'decline'
        ? `You declined ${name}.`
        : `You accepted ${name}.`,
      needs,
      unread: false,
      dismissed: false,
      transfer: { editor: !!offer.editor && needs },
    } satisfies Update
  }))).filter((row) => row != null)
}

let domainUpdates = async (
  dir: Directory,
  space: Space,
  offers: Row[],
  history: boolean,
): Promise<Update[]> => {
  let rows = newest(offers, history)
  return (await Promise.all(rows.map(async (row) => {
    let offer = row.domain_transfer!
    let response = row.domain_transfer_answer
    if (response?.answer == 'withdrawn') return null
    let from = await dir.at(idOf(offer.from))
    if (!response && (!from || from.trashed)) return null
    let fromName = from?.title || from?.slug || 'another space'
    let name = offer.name
    return {
      eid: row.entity.eid,
      at: response?.at ?? row.created?.at ?? '',
      subject: name,
      words: !response
        ? `${fromName} offered you ${name}. Accepting moves the domain and its renewal to ${
          space.title || space.slug
        }. The domain arrives unattached.`
        : response.answer == 'decline'
        ? `You declined ${name}.`
        : `You accepted ${name}.`,
      needs: !response,
      unread: false,
      dismissed: false,
      transfer: { editor: false, kind: 'domain' },
    } satisfies Update
  }))).filter((row) => row != null)
}

/** The offers waiting on this space's owner, and where `history` the ones
 * they answered. */
export let transferUpdates = async (
  dir: Directory,
  space: Space,
  who: Who,
  history = false,
): Promise<Update[]> => {
  if (!who.person || who.role != 'owner') return []
  let [apps, domains] = await offered(
    dir,
    walkTo(space.slug, space.eid),
    who.person,
  )
  return (await Promise.all([
    appUpdates(dir, space, apps as unknown as Row[], history),
    domainUpdates(dir, space, domains, history),
  ])).flat()
}

/** Accept or decline an offer; answers which kind it was. */
export let answerTransfer = async (
  dir: Directory,
  space: Space,
  who: Who,
  transfer: string,
  answer: string,
): Promise<'app' | 'domain'> => {
  if (!who.person || who.role != 'owner') {
    throw refuse('access', 'Only the recipient can answer this offer.')
  }
  if (!EID.test(transfer) || !answers.includes(answer as Answer)) {
    throw refuse('arguments', 'Choose an answer from the offer.')
  }
  let domain = await dir.domainTransferAt(transfer)
  let request = {
    person: who.person,
    at: new Date().toISOString(),
    space: space.eid,
    transfer,
  }
  if (domain) {
    await apply(
      dir,
      who,
      { ...request, answer: answer as DomainAnswer },
      '$domainTransfer',
    )
  } else await apply(dir, who, { ...request, answer: answer as Answer })
  return domain ? 'domain' : 'app'
}
