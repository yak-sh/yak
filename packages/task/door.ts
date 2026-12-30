/**
 * The Tasks page's address, answered: the lists, one entity (`?item=`), that
 * entity alone for a popup (`&popup`), and the form that adds a task. A host
 * says who is asking, reads and adds for them, and frames what this draws.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { markup } from '@yaks/html'
import { type Bundle, mint, minted } from '@yaks/graph'
import { EntityDetail } from '@yaks/ux/entity-popup'
import {
  type TaskDetail,
  taskDetail,
  type TaskDraft,
  type TaskPaths,
  tasksView,
} from './page.ts'
import { docItem, type TaskGroup, taskItem } from './rows.ts'

/** What a host puts in its frame. */
export type TasksDrawn = {
  title: string
  /** one entity's page, not the lists */
  item: boolean
  status: number
  content: ReactNode
}

/** What a host lends the page, for the one person asking. */
export type TasksHost = {
  person: string
  paths: TaskPaths
  /** The open work and goals the person may see. */
  list: () => Promise<Bundle[] | { rows: Bundle[]; more: number }>
  /** One entity, or null where the person may not open it. */
  detail: (item: string) => Promise<TaskDetail | null>
  /** Files a task on the id its form chose, once however often it is sent, and
   * says where to go next. Absent for someone who may add none. */
  add?: (adding: { id: string; title: string }) => Promise<string>
  /** What the tasks are listed under. */
  groups: () => Promise<TaskGroup[]>
  /** The heading over tasks filed in none of them. */
  rest?: string
  frame: (drawn: TasksDrawn) => Response | Promise<Response>
  /** The answer where there is nothing the person may open. */
  missing: () => Response | Promise<Response>
}

/** The headers of a page only the person asking may read. */
export let PRIVATE = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex',
}

/** Answer `req` for the page at `href`. */
export let tasksAt = async (
  req: Request,
  href: URL,
  host: TasksHost,
): Promise<Response> => {
  let item = href.searchParams.get('item')
  let popup = href.searchParams.has('popup')
  let draft: TaskDraft | undefined = host.add && { id: mint(), title: '' }
  if (req.method == 'POST' && host.add && item == null && !popup) {
    let form = await req.formData()
    let title = String(form.get('title') ?? '')
    let id = String(form.get('id') ?? '')
    if (title.trim() && minted(id)) {
      let location = await host.add({ id, title })
      return new Response(null, { status: 303, headers: { location } })
    }
    draft = {
      id: minted(id) ? id : mint(),
      title,
      error: 'Enter what needs doing.',
    }
  } else if (req.method != 'GET' && req.method != 'HEAD') {
    return host.missing()
  }
  if (item != null && !minted(item) || popup && !item) return host.missing()
  if (!item) {
    let [listed, groups] = await Promise.all([host.list(), host.groups()])
    let { rows, more } = Array.isArray(listed)
      ? { rows: listed, more: 0 }
      : listed
    return host.frame({
      title: 'Tasks',
      item: false,
      status: draft?.error ? 400 : 200,
      content: tasksView(host.paths, host.person, rows, groups, {
        draft,
        more,
        rest: host.rest,
      }),
    })
  }
  let found = await host.detail(item)
  let shown = found &&
    (taskItem(found.row, host.person) ?? docItem(found.row))
  if (!found || !shown) return host.missing()
  let { title } = shown
  let content = taskDetail(host.paths, found.row, shown, found)
  if (!popup) return host.frame({ title, item: true, status: 200, content })
  return new Response(
    req.method == 'HEAD'
      ? null
      : markup(h(EntityDetail, { title, children: content })),
    { headers: { ...PRIVATE, 'content-type': 'text/html; charset=utf-8' } },
  )
}
