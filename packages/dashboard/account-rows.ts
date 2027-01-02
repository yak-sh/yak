/**
 * The rows the signed-in person's own pages draw from (D-475 step 3): their
 * account, `account{name, email, hidden, skin}`, each browser signed in as them,
 * `signedIn{agent, place, at}`, each passkey they sign in with,
 * `ownPasskey{agent, used}`, each address that signs them in,
 * `signsIn{rank, address, main}`, each confirmed friend, `befriended{…}`,
 * online first, each app of someone else's they may open, `sharedApp{rank,
 * eid, slug, title, space}`, and their invite to yaks.app, `invitePage{said,
 * text, mail, address, joined, built}`, and each chat platform whose bot
 * yaks.app keeps, with the accounts they linked there, `chatLink{rank,
 * platform, integration, accounts}`, and each message between them and a
 * confirmed friend, `friendMessage{from, to, words, at, read, operator}`, the
 * newest {@link HELD_MESSAGES}. The directory answers each as a read
 * of the person (graph.ts `/person/ws`), and the tab's page graph watches them through
 * its door (@yaks/operator/page-graph-door), as it does the side's (@yaks/dashboard/side-rows).
 *
 * The person changes them through the page graph: an `account` row written
 * with a new name, `skin`, `hidden` or `first` (the slug of a space they own, which
 * `/manage` opens) is that change; a `signOut{session}` row signs out one
 * browser, or with `session: 'all'` every one; a `friendMessage{to, words}`
 * row is a message sent, its eid the message's own, so the row it shows as
 * at once is the one the directory answers; the same row written `read` is
 * the message read; a `friendAsk{email}` row is a friend asked; and a
 * `friendRemove{person}` row is a friend removed, or a request withdrawn. The door
 * does each as the person (account-writes.ts) and answers what it made.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Activity } from '@yaks/notify/whereabouts'
import type { VocabDoc } from '@yaks/vocab'
import accountJson from './vocab/account.vocab.json' with { type: 'json' }

/** The person's account. */
export let ACCOUNT = '.account'

/** The person's confirmed friends, in the order their page lists them. */
export let FRIENDS = '.befriended'

/** The browsers signed in as the person. */
export let SIGNED_IN = '.signedIn'

/** The passkeys the person signs in with (@yaks/identity/passkeys). */
export let PASSKEYS = '.ownPasskey'

/** The addresses and number that sign the person in
 * (@yaks/identity/addresses). */
export let SIGNS_IN = '.signsIn'

/** The apps of other people's spaces the person may open. */
export let SHARED_APPS = '.sharedApp'

/** The person's own invite to yaks.app. */
export let INVITE_PAGE = '.invitePage'

/** The chat platforms the person links their own account on. */
export let CHAT_LINKS = '.chatLink'

/** The person's messages with their confirmed friends, newest first. */
export let FRIEND_MESSAGES = '.friendMessage'

/** How many of the newest messages with friends a tab holds. */
export let HELD_MESSAGES = 200

/** The person's account as their pages say it. */
export type Account = {
  /** Whose it is, by eid: a host that signed in with no page to say so, as
   * the phone's shell, opens their page graph by it. */
  person?: string
  picture?: string
  name: string
  email: string
  hidden: boolean
  skin?: string
}

/** What `account` takes beside the account itself: the space `/manage`
 * opens first. */
export type AccountWrite = Partial<Account> & { first?: string }

/** A browser signed in as the person: its user-agent, where its network
 * placed it and when it signed in, where each is known. */
export type SignedIn = { agent: string; place?: string; at?: string }

/** A passkey the person signs in with: the browser it was made in, by its
 * user-agent, and when it last signed them in. */
export type OwnPasskey = { agent: string; used?: string }

/** An email address or mobile number that signs the person in. Email to them
 * goes to the `main` one. */
export type SignsIn = { address: string; main?: boolean }

/** An app someone let the reader into, in the space it lives in. */
export type Shared = {
  eid: string
  slug: string
  title: string
  space: string
}

/** A person's referral details: the words carrying their code, the
 * link a friend opens on the web, the links that open the words as a text
 * (where there is a number to text) and as a letter to `address`, and how
 * many people signed up through it and how many of them built an app, each
 * of whom gave one free month of the Plus plan, applied on its own, and the
 * day the latest of those months runs through, or null with none given. */
export type Invitation = {
  said: string
  link: string
  share?: string
  text: string | null
  mail: string
  address: string
  joined: number
  built: number
  through: string | null
}

/** A chat platform the person links their own account on: the integration
 * that links one, and the names of the accounts they linked. */
export type ChatLink = {
  platform: string
  integration: string
  accounts: string[]
}

/** Where a friend is on yaks.app, as the reader may see it. */
export type Seen = {
  state: 'building' | 'online' | 'away'
  activity?: Activity
  last?: string
  spaces: { slug: string; title: string }[]
  apps: { slug: string; title: string; space: string }[]
}

/** A friend as the Friends page lists them, or someone the person asked
 * to be one, waiting on their yes (`asking`). */
export type Befriended = {
  picture?: string
  person: string
  name: string
  seen?: Seen
  shared: Shared[]
  /** The person asked them to be friends, and they have not said yes. */
  asking?: true
}

/** One message between the person and a friend: who it is from and to,
 * its words, when it was sent, whether its reader read it, and whether the
 * sender's Operator wrote it for them. */
export type FriendMessage = {
  from: string
  to: string
  words: string
  at: string
  read: boolean
  operator: boolean
  invite?: string
}

export let accountWords: VocabDoc = accountJson as VocabDoc

/** The eid of `person`'s account row. */
export let accountEid = (person: string): string =>
  derivedEid(`account|${person}`)

/** `person`'s account as a row. */
export let accountRow = (person: string, account: Account): Bundle => ({
  entity: { eid: accountEid(person) },
  account: { ...account, person },
})

/** `person`'s friends, and those they asked, as rows, `friends` in their
 * page's order. */
export let friendRows = (person: string, friends: Befriended[]): Bundle[] =>
  friends.map((f, rank) => ({
    entity: { eid: derivedEid(`befriended|${person}|${f.person}`) },
    befriended: f.seen ? { ...f, rank } : { rank, ...without(f) },
  }))

let without = ({ seen: _, ...f }: Befriended) => f

/** The account `rows` hold, if any. */
export let accountOf = (rows: Bundle[]): Account | undefined =>
  rows.find((r) => r.account)?.account as Account | undefined

/** The browsers `sessions` as rows, each the session's own eid. */
export let signedInRows = (
  sessions: (SignedIn & { eid: string })[],
): Bundle[] =>
  sessions.map(({ eid, agent, place, at }) => ({
    entity: { eid },
    signedIn: { agent, ...place ? { place } : {}, ...at ? { at } : {} },
  }))

/** The browsers `rows` hold, each with its session's eid. */
export let signedInOf = (rows: Bundle[]): (SignedIn & { eid: string })[] =>
  rows.flatMap((r) =>
    r.signedIn ? [{ eid: r.entity.eid, ...r.signedIn as SignedIn }] : []
  )

/** The passkeys `keys` as rows, each the kept passkey's own eid. */
export let ownPasskeyRows = (
  keys: (Partial<OwnPasskey> & { eid: string })[],
): Bundle[] =>
  keys.map(({ eid, agent, used }) => ({
    entity: { eid },
    ownPasskey: { agent: agent ?? '', ...used ? { used } : {} },
  }))

/** The passkeys `rows` hold, each with its eid, the last used first. */
export let ownPasskeysOf = (rows: Bundle[]): (OwnPasskey & { eid: string })[] =>
  rows.flatMap((r) =>
    r.ownPasskey ? [{ eid: r.entity.eid, ...r.ownPasskey as OwnPasskey }] : []
  ).sort((a, b) => (b.used ?? '').localeCompare(a.used ?? ''))

/** The addresses that sign `person` in as rows, in their page's order. */
export let signsInRows = (person: string, all: SignsIn[]): Bundle[] =>
  all.map(({ address, main }, rank) => ({
    entity: { eid: derivedEid(`signsIn|${person}|${address}`) },
    signsIn: { rank, address, main: !!main },
  }))

/** The addresses `rows` hold, in their page's order. */
export let signsInOf = (rows: Bundle[]): SignsIn[] =>
  rows.flatMap((r) =>
    r.signsIn ? [r.signsIn as SignsIn & { rank: number }] : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, ...a }) => a)

/** The friends `rows` hold, and those asked (`asking`), in their page's
 * order. */
export let friendsOf = (rows: Bundle[]): Befriended[] =>
  rows.flatMap((r) =>
    r.befriended ? [r.befriended as Befriended & { rank: number }] : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, ...f }) => f)

/** Messages with friends as rows, each under its own eid. */
export let messageRows = (
  messages: (FriendMessage & { eid: string })[],
): Bundle[] =>
  messages.map(({ eid, ...m }) => ({ entity: { eid }, friendMessage: m }))

/** The messages `rows` hold, oldest first, each with its eid. */
export let messagesOf = (
  rows: Bundle[],
): (FriendMessage & { eid: string })[] =>
  rows.flatMap((r) =>
    r.friendMessage
      ? [{ eid: r.entity.eid, ...r.friendMessage as FriendMessage }]
      : []
  ).sort((a, b) => a.at.localeCompare(b.at) || a.eid.localeCompare(b.eid))

/** The apps `shared` with `person` as rows, in their page's order. */
export let sharedRows = (person: string, shared: Shared[]): Bundle[] =>
  shared.map((a, rank) => ({
    entity: { eid: derivedEid(`sharedApp|${person}|${a.eid}`) },
    sharedApp: { rank, ...a },
  }))

/** The apps `rows` hold, in their page's order. */
export let sharedOf = (rows: Bundle[]): Shared[] =>
  rows.flatMap((r) =>
    r.sharedApp ? [r.sharedApp as Shared & { rank: number }] : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, ...a }) => a)

/** `person`'s invite as a row. */
export let inviteRow = (person: string, invite: Invitation): Bundle => ({
  entity: { eid: derivedEid(`invitePage|${person}`) },
  invitePage: invite,
})

/** The invite `rows` hold, if any. */
export let inviteOf = (rows: Bundle[]): Invitation | undefined =>
  rows.find((r) => r.invitePage)?.invitePage as Invitation | undefined

/** The chat platforms `person` links their own account on as rows, `links`
 * in their page's order. */
export let chatLinkRows = (person: string, links: ChatLink[]): Bundle[] =>
  links.map((l, rank) => ({
    entity: { eid: derivedEid(`chatLink|${person}|${l.integration}`) },
    chatLink: { rank, ...l },
  }))

/** The chat platforms `rows` hold, in their page's order. */
export let chatLinksOf = (rows: Bundle[]): ChatLink[] =>
  rows.flatMap((r) =>
    r.chatLink ? [r.chatLink as ChatLink & { rank: number }] : []
  )
    .sort((a, b) => a.rank - b.rank)
    .map(({ rank: _, ...l }) => l)

/** Whether the directory answers `line` as a read of the person. */
export let accountLine = (line: string): boolean =>
  line == ACCOUNT || line == FRIENDS || line == SIGNED_IN || line == PASSKEYS ||
  line == SIGNS_IN ||
  line == SHARED_APPS || line == INVITE_PAGE || line == CHAT_LINKS ||
  line == FRIEND_MESSAGES
