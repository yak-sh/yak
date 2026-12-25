// What a host lends the tools that work across a person's spaces rather than
// inside one store: a way to the space or app a call names, admitted as the
// caller. A plugin's `./tools` takes it as the `reach` option, so the tool
// never learns how the host finds a store, keeps bytes or checks a seat.
import type { Comp, Graph } from '@yaks/graph'
import type { Door } from '@yaks/durable-object/door'
import type { Objects, Put } from '@yaks/blob'
import type { File, Upload, UploadName } from '@yaks/blob/upload'
import { refuse } from '@yaks/tools/arguments'
import type { CallError } from '@yaks/tools/errors'
import type { Who } from './caller.ts'
import type { UploadTicket } from './connector-upload.ts'
import type { App, Space } from './directory-types.ts'
import type { Meta } from './directory-types.ts'
import type { Stars } from './uptake-words.ts'
import type { Stats, Step } from './visit-counts.ts'

/** Keep one file among an app's uploads, as the caller: the bytes, and the
 * rows naming them. `source` is the web address it came from, and `limits`
 * the size it may have and the file it must be. */
export type Keep = (
  bytes: Put,
  o: {
    mime: string
    name: UploadName
    source?: string
    limits?: Pick<Upload, 'limit' | 'expected'>
  },
) => Promise<File & { url: string }>

/** An app a call named, once its caller was admitted. */
export type AppAt = {
  space: Space
  app: App
  who: Who
  /** the app's store, read and written as the caller */
  graph: Pick<Meta, 'query' | 'apply'>
  /** the app's uploads, refused where the caller is below its floor */
  uploads: () => Promise<Keep>
  /** the store itself, for a tool that moves it whole as the platform */
  store: Door
  /** the words its live release declares, over the platform's */
  vocab: () => Promise<Graph['vocab']>
  /** where its uploads' bytes are: every app's objects, and its prefix */
  kept: () => { objects: Objects; prefix: string }
  /** what the directory holds for it outside its store */
  outside: () => Promise<{ mail: string | null; connections: string[] }>
}

/** The visits a host counts to its apps, each answer null where it counts
 * none. `days` left out is the host's usual window. */
export type Visits = {
  of: (app: string, days?: number, bots?: boolean) => Promise<Stats | null>
  each: (
    apps: string[],
    days?: number,
    bots?: boolean,
  ) => Promise<Map<string, Stats> | null>
  /** one browser's pages of the app, oldest first */
  trail: (app: string, visitor: string) => Promise<Step[] | null>
  /** how many days a visit is kept */
  kept: number
}

/** One caller's way to what they may use. */
export type Reach = {
  /** the space `space` names; `write` asks for a writer's seat */
  space: (args: Comp, write?: boolean) => Promise<{ space: Space; who: Who }>
  /** the host's own directory, read and written as the platform: rows every
   * space shares, which no caller's seat decides */
  directory: Pick<Meta, 'query' | 'apply'>
  /** whether the caller is the platform's admin */
  admin: () => Promise<boolean>
  /** the app `space` and `app` name; `write` asks for a writer's seat, and
   * `over` lets the platform's admin in as its owner. With `advice`, the
   * refusal of an app that does not exist says the calls that make and
   * release one */
  app: (
    args: Comp,
    write?: boolean,
    over?: boolean,
    advice?: 'first-deploy',
  ) => Promise<AppAt>
  /** an app as {@link Reach.app} answers it, open to its guests too: for a
   * tool that works on its data alone */
  rows: (args: Comp, write?: boolean) => Promise<AppAt>
  /** how a file attached in ChatGPT is fetched, the global fetch by default */
  chatFiles?: typeof fetch
  /** sign a link this caller may send one file to, where the host can */
  uploadLink?: (
    ticket: Omit<UploadTicket, 'person' | 'until'>,
  ) => Promise<{ url: string; token: string; until: number }>
  /** the directory, written as a caller this reach admitted */
  directoryAs: (who: Who) => Pick<Meta, 'query' | 'apply'>
  /** an app as {@link Reach.app} answers it, one in the trash included */
  retained: (args: Comp, over?: boolean) => Promise<AppAt>
  /** the app a slug names in a space already admitted to */
  appIn: (space: Space, slug: string) => Promise<App | null>
  /** every app of a space already admitted to, the trash's included */
  apps: (space: Space) => Promise<App[]>
  /** the address people open an app at */
  address: (space: Space, app: App) => string
  /** how many spaces other than its maker's installed something shared, and
   * how they rate it */
  uptake: (of: string, maker: string) => Promise<
    { installs: number; rated: Stars | null }
  >
  visits: Visits
  /** the bytes of an Operator attachment of `who`'s own in this space, refused
   * as missing where they have none by that id */
  attachment: (space: Space, id: string, who: Who) => Promise<
    { sha: string; size: number; stream: ReadableStream<Uint8Array> }
  >
}

/** The options a plugin's `./tools` is given where a host lends a reach. */
export type Reaching = { reach: Reach }

/** The refusal of a seat below what a call needs. */
export let below = (space: Space, need: Who['role']): CallError =>
  refuse(
    'access',
    need == 'owner'
      ? `not an owner of ${space.slug} — ask an owner to make this call, ` +
        'or reconnect with your owner account if you own the space.'
      : `not a writer of ${space.slug}`,
  )

/** The caller, refused unless they own the space. */
export let owner = <T extends { space: Space; who: Who }>(it: T): T => {
  if (it.who.role != 'owner') throw below(it.space, 'owner')
  return it
}

export { saying } from '@yaks/tools/value'
