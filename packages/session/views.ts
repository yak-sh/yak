// The `/views` facet: how a transcript is drawn wherever this package's views
// are asked for. `views`, the portable lines every interface prints, and
// `joined`, which entries make a line of a conversation (./lines.ts, ./joined.ts);
// `conversationKinds`, a conversation's lines drawn with the kit
// (./conversation.ts, also `@yaks/session/conversation`);
// `conversationViews`, a session drawn as its @yaks/ux Conversation
// (./talk.ts); and `inspectViews`, the inspector's pages and parts for an
// entry and a session (./inspect.ts); and `componentViews`, a session as a
// reply's part (./part.ts). Those the kit draws load when asked for, so a host
// that prints text loads no kit.
import type { Line } from '@yaks/ui/SideNav'
import type { Bundle, Io, View } from '@yaks/inspect'
// @ts-types="@yaks/ui/lucide"
import MessageCircle from 'lucide/dist/esm/icons/message-circle.mjs'
// @ts-types="@yaks/ui/lucide"
import Hourglass from 'lucide/dist/esm/icons/hourglass.mjs'
import type { Kind } from './conversation.ts'
import type { Registry } from '@yaks/render'
import type { views as Parts } from './part.ts'

export { sessionViews as views } from './lines.ts'
export { type Joined, joined } from './joined.ts'
export { theirs } from './theirs.ts'
export let conversationKinds = (): Promise<Registry<Kind>> =>
  import('./conversation.ts').then((m) => m.kinds)
export let conversationViews = (): Promise<View[]> =>
  import('./talk.ts').then((m) => m.conversationViews)
export let componentViews = (): Promise<typeof Parts> =>
  import('./part.ts').then((m) => m.views)
export let inspectViews = async (): Promise<View[]> => {
  let [parts, queue] = await Promise.all([
    import('./inspect.ts'),
    import('./queue-page.ts'),
  ])
  return [...parts.inspectViews, ...queue.queueViews]
}

/** The page the sidebar offers: the work waiting for capacity. */
export let places: Line[] = [
  {
    href: '/queue',
    label: 'Queue',
    icon: Hourglass,
    needs: ['room_wait'],
    page: { view: 'Queue.Page' },
  },
]

let str = (b: Bundle | undefined, comp: string, prop: string): string =>
  String((b?.[comp] as Record<string, unknown> | undefined)?.[prop] ?? '')

/** The conversations a browsing app keeps one click away, under its home: the
 * session operating each project (`operating{session}`), named for the persona
 * it wears, else for the project. */
export let pinned = (io: Io): Line[] => {
  let read = (name: string, ids: string[], fields: string) =>
    io.ask(
      ids.length
        ? { [name]: `.entity.eid=${ids.join(',')}&.fields=${fields}` }
        : {},
    )[name]?.rows ?? []
  let projects = io.ask(
    io.vocab.comp('operating')
      ? { operating: '.operating&?doc&?operating' }
      : {},
  ).operating?.rows ?? []
  let sessions = read(
    'sessions',
    projects.map((p) => str(p, 'operating', 'session')).filter(Boolean),
    'session.persona',
  )
  let personas = read(
    'personas',
    sessions.map((s) => str(s, 'session', 'persona')).filter(Boolean),
    'doc.title',
  )
  let by = (rows: Bundle[]) => new Map(rows.map((b) => [b.entity.eid, b]))
  let worn = by(personas), held = by(sessions)
  return projects.flatMap((p) => {
    let eid = str(p, 'operating', 'session')
    if (!eid) return []
    let name = str(
      worn.get(str(held.get(eid), 'session', 'persona')),
      'doc',
      'title',
    ) || str(p, 'doc', 'title')
    return [{
      href: io.link(eid),
      label: `Chat with ${name}`,
      icon: MessageCircle,
    }]
  })
}
