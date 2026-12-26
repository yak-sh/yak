// A conversation with an Operator as a page opens on it, over the reads its
// host lends.
import { waitingWords } from './waiting-words.ts'
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import { type Who } from '@yaks/platform/caller'
import type { HelperPage } from './operator-host.ts'
import { updatesOf } from '@yaks/dashboard/updates-across'
import { type UpdateCounts } from '@yaks/dashboard/offer-rows'
import type { Desk } from '@yaks/dashboard/updates-across'
import type { Conversation } from './chat-page.ts'
import type { Read, Reading } from './operator-reading.ts'

/** What a page asks of a conversation. */
export type ConversationAsked = {
  everyone?: boolean
  opens?: string
  lines?: boolean
  updates?: boolean
  activity?: boolean
  from?: number
  before?: number
  mentions?: string | null
  take?: number
  app?: string
}

/** What the host reads for a conversation. */
export type ConversationHost<E> = {
  desk: (env: E) => Desk<Who>
  /** where an id in the words opens, as the person's own servers say */
  mentions: (
    env: E,
    person: string,
    space: string,
  ) => Promise<string | undefined>
  /** the conversation as the space's Operator store reads it to `who` */
  reading: (
    env: E,
    space: Space,
    who: Who,
    asked: Omit<Reading, 'space' | 'page'>,
  ) => Promise<Read | undefined>
}

/** A conversation read for a page, with its lines as data where asked. */
export type ConversationRead<E> = (
  env: E,
  space: Space,
  who: Who,
  open: string,
  asked?: ConversationAsked,
) => Promise<Conversation & { lines?: Read['lines']; now: string }>

/** One conversation, opened by its task or a request: its sessions as they
 * ran (operator-view.ts `talk`), or the request alone while no session has
 * taken it. `everyone` reads any person's, for the platform's admin, each
 * titled by whose it is, `opens` is where its helpers' conversations open,
 * by their id (the chat app's unless the admin's), `lines` answers its lines
 * as data, and `updates` the person's Updates beside it, in the same
 * request. `from` keeps entries past the initial page's oldest sequence,
 * `before` reads the entries before that sequence instead, the earlier lines
 * a page asks for, and `take` is how many entries it reads. An id in
 * its words opens where the reader's own server says (`mentions`, read from
 * their servers unless the caller has them). */
export let conversationReads = <E>(
  host: ConversationHost<E>,
): ConversationRead<E> =>
async (
  env: E,
  space: Space,
  who: Who,
  open: string,
  {
    everyone = false,
    opens,
    lines: drawing = false,
    updates = false,
    activity = false,
    from,
    before,
    mentions,
    take,
    app,
  }: ConversationAsked = {},
) => {
  let none = {
    root: '',
    task: '',
    begun: '',
    title: '',
    html: '',
    lines: null,
    now: '',
    standing: '',
  }
  // Counted apart where no conversation answered them.
  let news = async (read?: UpdateCounts) => {
    if (!updates || read) return read
    let all = await updatesOf(host.desk(env), space, who)
    return {
      waiting: all.waiting,
      needs: all.updates.filter((u) => u.needs).length,
    }
  }
  if (open == 'new') return { ...none, updates: await news() }
  let opening = mentions === undefined && who.person
    ? await host.mentions(env, who.person, space.eid)
    : mentions
  let read = {
    ...none,
    waiting: [] as Bundle[],
    ...await host.reading(env, space, who, {
      open,
      everyone,
      opens,
      lines: drawing,
      updates,
      activity,
      from,
      before,
      mentions: opening ?? undefined,
      take,
      app,
    }),
  }
  return {
    updates: await news(read.updates),
    root: read.root,
    task: read.task,
    begun: read.begun,
    title: read.title,
    html: read.html + waitingWords(read.waiting),
    lines: read.lines,
    now: read.now,
    standing: read.standing,
    aside: read.aside,
    helper: read.helper as HelperPage | undefined,
    record: read.record,
    activity: read.activity,
  }
}
