// The Tasks page in a space (@yaks/task/door): read and written in the space's
// Operator store as the person asking, in the frame of the space's pages, over
// what its host lends (`TasksHost`).
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { writes } from '@yaks/member'
import { Head, Toolbar } from '@yaks/ui/parts'
import { type TaskPaths, tasksNew, tasksSearch } from '@yaks/task/page'
import { PRIVATE, tasksAt } from '@yaks/task/door'
import { updateAnchor } from '@yaks/dashboard/update-rows'
import { breakTask } from './task-rows.ts'
import {
  chatPath,
  serves,
  talkPath,
  taskEntityPath,
} from '@yaks/platform/routes'
import { apex, type Host, url } from '@yaks/platform/host'
import {
  type TaskAdded,
  taskDetailQuery,
  taskPageQuery,
} from './operator-tasks.ts'
import type { TaskGroup } from '@yaks/task/rows'
import { calledOf } from './operator-calling.ts'
import type { TaskDetail } from '@yaks/task/page'
import { deskFrame, FRAMED } from '@yaks/dashboard/frame'
import { corner } from '@yaks/friends/sidecar-view'
import type { Space } from '@yaks/platform/directory-types'
import { page } from '@yaks/site/document'
import type { Beside } from './talk-side.ts'
import { talkSide } from './talk-side.ts'
import type { Who } from '@yaks/platform/caller'

// Where the page's links lead in `space`, for a person who may write there or
// only read.
let pathsIn = (space: string, chats: boolean): TaskPaths => ({
  space,
  entity: (eid) => taskEntityPath(space, eid),
  popup: true,
  add: talkPath('tasks', space),
  ...chats
    ? {
      answer: (eid) => `${talkPath('updates', space)}#${updateAnchor(eid)}`,
      chat: (request) => chatPath(space, request),
    }
    : {},
})

/** What the host lends the Tasks page. */
export type TasksHost<E> = {
  /** the Tasks query of the space's Operator store, as `who` */
  query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
  /** whether its store has a component; all of them where it lends none */
  has?: (name: string) => boolean
  /** what its tasks are listed under, where not the space's apps */
  groups?: (env: E) => Promise<TaskGroup[]>
  /** the task its form adds, under the form's `id`; a host that lends none
   * draws no form */
  add?: (
    env: E,
    space: Space,
    who: Who,
    id: string,
    title: string,
  ) => Promise<Bundle[]>
  nothingHere: (env: E) => Response
}

/** A space's Tasks page. `sidebar` reads the side it stands beside. */
export type TasksPage<E> = (
  req: Request,
  env: E,
  space: Space,
  who: Who & { person: string },
  sidebar: () => Promise<Beside>,
  href: URL,
) => Promise<Response>

/** A space's Tasks page over what `host` lends. */
export let tasksPages =
  <E extends Host>(host: TasksHost<E>): TasksPage<E> =>
  (req, env, space, who, sidebar, href) => {
    let here = talkPath('tasks', space.slug)
    let side: Promise<Beside> | undefined
    let beside = () => side ??= sidebar()
    return tasksAt(req, href, {
      person: who.person,
      paths: pathsIn(space.slug, writes(who.role)),
      list: () =>
        host.query(
          env,
          space,
          who,
          taskPageQuery(who.person, host.has),
        ) as Promise<
          { rows: Bundle[]; more: number }
        >,
      detail: async (item) => {
        // The frame's own read starts beside this one.
        if (!href.searchParams.has('popup')) beside().catch(() => {})
        return await host.query(env, space, who, taskDetailQuery(item)) as
          | TaskDetail
          | null
      },
      add: who.administrative || !host.add ? undefined : async (adding) => {
        let { request, task } = calledOf(
          await host.add!(env, space, who, adding.id, adding.title),
        ) as TaskAdded
        return url(
          env,
          writes(who.role)
            ? chatPath(space.slug, request)
            : taskEntityPath(space.slug, task),
        )
      },
      groups: async () =>
        await host.groups?.(env) ??
          ((await beside()).apps ?? []).map((app) => ({
            ...app,
            also: [breakTask(app.eid)],
          })),
      rest: 'Space tasks',
      missing: () => host.nothingHere(env),
      frame: async ({ title, item, status, content }) => {
        let at = await beside()
        return page(
          env,
          {
            title: `${title} · ${space.title}`,
            status,
            headers: PRIVATE,
            layout: FRAMED,
            skin: at.panes?.skin,
          },
          deskFrame({
            sidebar: talkSide(env, space, who, at, {
              current: ['tasks'],
              plus: 0,
              here,
            }),
            title,
            sub: space.title,
            search: item ? null : tasksSearch(),
            actions: item || who.administrative || !host.add
              ? null
              : h(Toolbar.New, tasksNew),
            person: who.person,
            corner: serves(env, 'friends') && corner({
              person: who.person,
              apex: apex(env),
              fold: at.panes?.sidecar,
            }),
            head: h(Head.Page, {
              className: 'Desk_Head',
              eyebrow: space.title,
              title,
              actions: item ? h('a', { href: here }, 'All tasks') : null,
            }),
            content,
          }),
        )
      },
    })
  }
