// The Tasks page in a space (@yaks/task/door): read and written in the space's
// Operator store as the person asking, in the frame of the space's pages.
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { writes } from '@yaks/member'
import { Head } from '@yaks/ui/parts'
import { type TaskPaths, tasksSearch } from '@yaks/task/page'
import { PRIVATE, tasksAt } from '@yaks/task/door'
import { updateAnchor } from '@yaks/dashboard/update-rows'
import { breakTask } from '@yaks/operator/task-rows'
import { chatPath, talkPath, taskEntityPath } from '@yaks/platform/routes'
import { apex, url } from '@yaks/platform/host'
import { storeTaskCall, storeTaskQuery } from './build-door.ts'
import {
  type TaskAdded,
  taskDetailQuery,
  taskPageQuery,
} from '@yaks/operator/operator-tasks'
import { calledOf } from '@yaks/operator/operator-calling'
import type { TaskDetail } from '@yaks/task/page'
import { deskFrame, FRAMED } from '@yaks/dashboard/frame'
import { corner } from '@yaks/friends/sidecar-view'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { nothingHere } from './pages.ts'
import { page } from '@yaks/site/document'
import type { Beside } from '@yaks/operator/talk-side'
import { talkSide } from '@yaks/operator/talk-side'
import type { Who } from './session.ts'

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

export let tasksPage = (
  req: Request,
  env: Env,
  space: Space,
  who: Who & { person: string },
  sidebar: () => Promise<Beside>,
  href: URL,
): Promise<Response> => {
  let here = talkPath('tasks', space.slug)
  let side: Promise<Beside> | undefined
  let beside = () => side ??= sidebar()
  return tasksAt(req, href, {
    person: who.person,
    paths: pathsIn(space.slug, writes(who.role)),
    list: () =>
      storeTaskQuery(env, space, who, taskPageQuery(who.person)) as Promise<
        { rows: Bundle[]; more: number }
      >,
    detail: async (item) => {
      // The frame's own read starts beside this one.
      if (!href.searchParams.has('popup')) beside().catch(() => {})
      return await storeTaskQuery(env, space, who, taskDetailQuery(item)) as
        | TaskDetail
        | null
    },
    add: who.administrative ? undefined : async (adding) => {
      let { request, task } = calledOf(
        await storeTaskCall(env, space, who, adding.id, adding.title),
      ) as TaskAdded
      return url(
        env,
        writes(who.role)
          ? chatPath(space.slug, request)
          : taskEntityPath(space.slug, task),
      )
    },
    groups: async () =>
      ((await beside()).apps ?? []).map((app) => ({
        ...app,
        also: [breakTask(app.eid)],
      })),
    rest: 'Space tasks',
    missing: () => nothingHere(env),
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
          person: who.person,
          corner: who.person && corner({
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
