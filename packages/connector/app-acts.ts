// An app's acts as one person: what its commands, its own MCP tools and a
// service call are run over.
import type { Put } from '@yaks/blob/stream'
import { edits, mode } from '@yaks/member'
import { appReads } from '@yaks/member/app-authority'
import { vouched, type Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { AppUploads } from '@yaks/serving/app-uploads'
import type { StoreApi } from '@yaks/serving/store-api'
import { ACROSS } from '@yaks/store/door'
import { metaOf } from '@yaks/store/meta'
import { batched, lined, minted } from '@yaks/store/page-wire'
import { refuse } from '@yaks/tools/arguments'
import { MEMBER, SAYS } from '@yaks/tracker/refused'
import type { Given, Handed } from './app-command.ts'

/** What an app's acts take of its host. */
export type ActsHost<E> = {
  /** the door of the app's store */
  store: (env: E, space: Space, app: App) => Parameters<typeof metaOf>[0]
  /** the header naming a person to the store */
  named: (env: E, who: Who) => Promise<Record<string, string>>
  queried: StoreApi<E>['queried']
  uploads: () => Promise<
    Pick<AppUploads<E>, 'acceptsOf' | 'belowFloor' | 'uploaded'>
  >
  /** an Operator attachment's bytes, once it is said to be the caller's */
  attachment: (env: E, space: Space, id: string, who: Who) => Promise<Put>
}

// What a write answers, either way it was routed: the entities it touched, and
// the aliases the batch minted for the `$alias` names it was written with.
type Wrote = {
  entities: string[]
  aliases: Record<string, string>
  unread?: number
}

/** A write, a read and a file handed over, as one person. */
export type AppActs<E> = {
  apply: (mutation: unknown) => Promise<Wrote>
  query: (line: string) => ReturnType<StoreApi<E>['queried']>
  file: (given: Given) => Promise<Handed>
}

// The app's two acts, as one person: what a page does through the doors
// below, without a page. An app's own MCP tools are templates over exactly
// these (@yaks/tools/declared, T-32685), so a tool call goes the page's way — the
// app's `access` decides it, the vouched headers name the writer, the listing
// rule shapes the answer — and a refusal is the sentence a page would read.
// Anything a tool can do here, the person calling it could do on the page.
export let appActing = <E>(
  host: ActsHost<E>,
): (env: E, space: Space, app: App, who: Who) => AppActs<E> =>
(env, space, app, who) => {
  let store = host.store(env, space, app)
  // Signed in and refused, it is the owner's to grant, so the sentence says
  // so; nobody reaches this door signed out, since the agent door has an
  // identity before it has a call (./connector-door.ts).
  let no = (what: string): never => {
    throw refuse('access', who.person ? MEMBER[what] : SAYS[what])
  }
  return {
    apply: async (mutation: unknown) => {
      if (!edits(mode(app.access), who.role)) no('not_a_writer')
      // A word this app uses lives in another app's store (T-32728), and
      // its store splits a bundle naming one the way the agent door does: the
      // borrowed word to its home, everything else there (graph.ts `#across`).
      let unread = 0
      let applied = await metaOf(store).apply(
        batched(mutation),
        { ...vouched(who), ...await host.named(env, who), [ACROSS]: '1' },
        { unread: (rows) => unread += rows },
      )
      return {
        entities: [...new Set(applied.map((b) => b.entity.eid))],
        aliases: minted(applied),
        ...unread && { unread },
      }
    },
    query: (line: string) => {
      if (!appReads(app.access, who)) no('not_a_reader')
      return host.queried(env, space, app, who, lined(line))
    },
    // An Operator attachment handed to the app: its bytes kept among the
    // app's uploads as the caller, the same write `POST ./api/blob` makes,
    // so the app's upload floor and what it accepts hold.
    file: async ({ attachment, name }: Given): Promise<Handed> => {
      let [uploads, { mimeOf }] = await Promise.all([
        host.uploads(),
        import('@yaks/blob'),
      ])
      // An attachment is its person's, and only a member of the space has any:
      // a guest of one app, a visitor or a customer reaches none.
      if (!who.person || who.guest || who.visit || who.service) {
        throw refuse(
          'access',
          `Only a member of ${space.slug} hands an attachment to its apps.`,
        )
      }
      let denied = await uploads.belowFloor(env, space, app, who)
      if (denied) throw refuse('access', denied.message)
      let bytes = await host.attachment(env, space, attachment, who)
      let called = name ?? `attachment-${attachment.slice(0, 12)}`
      let file = await uploads.uploaded(
        env,
        space,
        app,
        metaOf(store, { ...vouched(who), ...await host.named(env, who) }),
        bytes,
        {
          mime: mimeOf(called),
          name: called,
          accepts: await uploads.acceptsOf(env, space, app),
        },
      )
      return {
        url: `./api/blob/${file.path}`,
        sha: file.sha,
        name: file.name,
        type: file.mime,
        size: file.bytes,
      }
    },
  }
}
