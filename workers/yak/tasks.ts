// The Tasks page and its entity details. The Builder reads and writes work
// in the same Operator store as the connector.
import { createElement as h } from 'react'
import { markup } from '@yaks/html'
import { type Bundle, mint, minted } from '@yaks/graph'
import { writes } from '@yaks/member'
import { Head } from '@yaks/ui/parts'
import { EntityDetail } from '@yaks/ux/entity-popup'
import { taskItem } from '@yaks/platform/task-rows'
import { taskDetail, tasksSearch, tasksView } from '@yaks/platform/tasks-view'
import { chatPath, talkPath, taskEntityPath } from '@yaks/platform/routes'
import { apex, url } from '@yaks/platform/host'
import {
  addedOf,
  detailOf,
  operatorTasks,
  taskAdd,
  tasksOf,
} from '@yaks/platform/operator-tasks-page'
import { storeApply, storeQuery } from './build-door.ts'
import { deskFrame } from './desk-pages.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { nothingHere, page } from './pages.ts'
import { FRAMED } from './frame.ts'
import type { Beside } from './operator-page.ts'
import { talkSide } from './talk-sidebar.ts'
import type { Who } from './session.ts'

let PRIVATE = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex',
}

export let tasksPage = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who & { person: string },
  sidebar: () => Promise<Beside>,
  href: URL,
) => {
  let here = talkPath('tasks', space.slug)
  let item = href.searchParams.get('item')
  let popup = href.searchParams.has('popup')
  let draft = who.administrative
    ? undefined
    : { id: mint(), title: '', error: '' }
  if (req.method == 'POST' && draft && !item && !popup) {
    let form = await req.formData()
    let title = String(form.get('title') ?? '')
    let id = String(form.get('id') ?? '')
    if (title.trim() && minted(id)) {
      let { request, task } = addedOf(
        await storeApply(env, space, who, [taskAdd({ id, title })]),
      )
      return new Response(null, {
        status: 303,
        headers: {
          location: url(
            env,
            writes(who.role)
              ? chatPath(space.slug, request)
              : taskEntityPath(space.slug, task),
          ),
        },
      })
    }
    draft = {
      id: minted(id) ? id : draft.id,
      title,
      error: 'Enter what needs doing.',
    }
  } else if (req.method != 'GET' && req.method != 'HEAD') {
    return nothingHere(env)
  }
  if (item != null && !minted(item) || popup && !item) return nothingHere(env)
  let read = storeQuery(
    env,
    space,
    who,
    operatorTasks({ space: space.eid, ...item ? { item } : {} }),
  ) as Promise<Bundle[]>
  let [held, beside] = await Promise.all([read, popup ? undefined : sidebar()])
  let detail = item ? detailOf(held) : null
  let shown = detail && taskItem(detail.row, who.person)
  if (item && (!detail || !shown)) return nothingHere(env)
  let title = shown?.title ?? 'Tasks'
  let content = detail && shown
    ? taskDetail(
      space.slug,
      detail.row,
      shown,
      detail.conversation,
      writes(who.role),
    )
    : tasksView(
      space.slug,
      who.person,
      tasksOf(held),
      beside?.apps ?? [],
      draft,
    )
  if (popup) {
    return new Response(
      req.method == 'HEAD'
        ? null
        : markup(h(EntityDetail, { title, children: content })),
      {
        headers: { ...PRIVATE, 'content-type': 'text/html; charset=utf-8' },
      },
    )
  }
  return page(
    env,
    {
      title: `${title} · ${space.title}`,
      status: draft?.error ? 400 : 200,
      headers: PRIVATE,
      layout: FRAMED,
      skin: beside?.panes?.skin,
    },
    deskFrame({
      sidebar: talkSide(env, space, who, beside!, {
        current: ['tasks'],
        plus: 0,
        here,
      }),
      title,
      sub: space.title,
      search: item ? null : tasksSearch(),
      person: who.person,
      apex: apex(env),
      sidecar: beside?.panes?.sidecar,
      head: h(Head.Page, {
        className: 'Desk_Head',
        eyebrow: space.title,
        title,
        actions: item ? h('a', { href: here }, 'All tasks') : null,
      }),
      content,
    }),
  )
}
