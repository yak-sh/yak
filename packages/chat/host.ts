// What keeping chat bots takes from a host: the graph its connections are kept
// in, its people and spaces, the credentials, the object each bot listens in,
// and whoever answers what is heard. The chat platforms are data it lists.
import type { Clock } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Options } from '@yaks/outside'
import type { Chats } from './bots.ts'
import type { Platform, Present } from './mod.ts'

/** A space whose connections chat. `operator` is the name its bot goes by. */
export type ChatSpace = {
  eid: string
  slug: string
  operator: string
  trashed?: unknown
}

/** An app that may use a space's chat connection. */
export type ChatApp = { eid: string; slug: string; trashed?: unknown }

/** An integration (@yaks/connections), as much of it as chat reads. */
export type ChatIntegration = {
  name: string
  title?: string
  /** the platform its connections talk through, by name */
  chat?: string
  /** its OAuth grant is the bot's credential */
  chat_grant?: boolean
  /** the OAuth client it signs in as */
  client?: string
  token?: string
  broker?: unknown
  logo?: string
  image?: string
  testing?: boolean
}

/** A connection that chats, and its integration. */
export type Connected = { row: Bundle; integration: ChatIntegration }

/** What the host's connections answer. */
export type ChatConnections = {
  /** the built integrations, as the graph holds them */
  installed: () => Promise<ChatIntegration[]>
  /** the integrations this build ships */
  seeds: () => ChatIntegration[]
  /** a connection's bot credential, or none where it has none now */
  botOf: (connection: string) => Promise<string | undefined>
  botFrom: (
    connection: Bundle,
    integration: ChatIntegration,
  ) => Promise<string | undefined>
  /** the OAuth client kept under a name, or none where no vault is set up */
  client: (
    name: string,
  ) => Promise<{ bot?: string; secret?: string; signing?: string } | undefined>
  /** disconnect a connection */
  ended: (connection: string) => Promise<unknown>
  /** a connection, if `app` of `space` uses it and the space owns it */
  usedBy: (
    space: string,
    app: string,
    connection: string,
  ) => Promise<Bundle | null | undefined>
  /** a space's connections that chat */
  chatRows: (space: string) => Promise<Connected[]>
}

/** What a host lends its chat bots. */
export type ChatHost = {
  /** the platforms it hears and answers on, by name */
  platforms: Map<string, Platform>
  clock?: Clock
  /** hears each outside call (@yaks/outside), read as the call is made */
  observe: () => Options['observe']
  /** a failure that was answered, for the host's tracker */
  caught: (error: unknown, tags: Record<string, string>) => void
  /** `run`, reported in the invocation it was bound in */
  bound: <A extends unknown[], R>(run: (...args: A) => R) => (...args: A) => R
  /** one answer a request, however often it is asked for */
  recalled: <T>(key: string, run: () => Promise<T>) => Promise<T>
  /** the graph connections, people and direct messages are kept in */
  read: (query: string) => Promise<Bundle[]>
  apply: (rows: Bundle[]) => Promise<unknown>
  directory: () => Promise<{
    at: (space: string) => Promise<ChatSpace | null>
    owners: (space: ChatSpace) => Promise<string[]>
    apps: (space: ChatSpace) => Promise<ChatApp[]>
    seats: (
      person: string,
    ) => Promise<{ own: boolean; role: string; space: ChatSpace }[]>
    known: (person: string) => Promise<{ name?: string | null } | null>
    persons: (
      people: string[],
    ) => Promise<Map<string, { name?: string | null }>>
  }>
  /** whether a connection holds a credential */
  holds: (connection: Bundle | undefined) => boolean
  /** whether an integration's credential is a pasted key: a bot of the
   * space's own, not the host's */
  keyed: (integration: ChatIntegration) => boolean
  connections: () => Promise<ChatConnections>
  /** keep rows in an app's own store */
  keep: (space: ChatSpace, app: ChatApp, rows: Bundle[]) => Promise<unknown>
  /** keep who a platform says is about */
  present: (
    said: { person: string; channel: string; state: Present['status'] },
  ) => Promise<void>
  /** the objects its bots listen in; none where it holds no sockets */
  chats?: Chats
  /** the relay that holds voice rooms (@yaks/discord-voice) */
  relay?: { url: string; key: string }
  /** the host's name for itself, and the addresses its answers link */
  pages: {
    site: string
    icon: string
    profile: string
    /** where a person links their account through an integration */
    account: (integration: string) => string
    logo: (integration: ChatIntegration) => string | undefined
    /** where a space adds an integration's bot */
    adding: (space: string, integration: ChatIntegration) => Promise<string>
  }
  /** who answers what is said to a bot */
  operator: {
    /** a call to the running Operator of a space, by its path */
    ask: (space: string) => (
      path: string,
      body: unknown,
      headers?: Record<string, string>,
    ) => Promise<Response>
    /** the space a person's own direct press belongs to */
    spaceFor: (person: string) => Promise<ChatSpace | null>
    /** a guest who turned out to be `person`, told to the space */
    linked: (
      space: ChatSpace,
      who: { person: string; role: string; from: string; name: string },
    ) => Promise<unknown>
    /** take the bot into the voice room `asker` is in */
    joinedEarly: (
      space: ChatSpace,
      at: { via: string; connection: string; server: string },
      asker: string,
      message: string,
    ) => Promise<unknown>
  }
}
