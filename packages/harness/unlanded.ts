// Recover a session that marked its task done while its own checkout still
// holds work that is not on main. The task opens again and stays the
// session's, which is told once what is left. If it closes the task again
// without landing or discarding that work, the task is left open and
// unclaimed, naming the checkout, for whoever takes it next.
//
// A session another one started may have been asked to leave its work unlanded.
// It is told once too, and closing the task again leaves the work to its caller,
// who reads its report.
//
// A run that changed nothing leaves a clean checkout, so closing a task with
// no change is never questioned, and nothing here stands before a landing.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import type { Host } from '@yaks/host'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import {
  actorOf,
  briefTask,
  openOf,
  quietSince,
  reach,
  steered,
  tailOf,
  workingChildren,
} from '@yaks/session'

/** Work a checkout holds that is not on main. */
export type Left = { path: string; held: 'dirty' | 'unlanded' }

/** What the checkout at `path`, cut from `base`, still holds. */
export type Holding = (
  path: string,
  base?: string,
) => Promise<Left['held'] | undefined>

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let WORDS = {
  dirty: 'uncommitted changes',
  unlanded: 'commits that are not on main',
}

// The checkout a session has to itself. One it shares with another session may
// hold that session's work.
let checkoutOf = async (g: Graph, session: string) => {
  if (!['home', 'worktree', 'checkout'].every((c) => g.vocab.comp(c))) return
  let [row] = await g.get([session], ['home'])
  let workspace = comp(row, 'home')?.workspace
  if (typeof workspace != 'string') return
  let [tree] = await g.get([workspace], ['workspace', 'worktree', 'checkout'])
  let path = comp(tree, 'workspace')?.root
  if (!comp(tree, 'worktree')?.managed || typeof path != 'string') return
  let homes = await g.read(
    line`.home.workspace=${workspace}&.limit=2&.fields=entity.eid`,
  )
  if (homes.length > 1) return
  let base = comp(tree, 'checkout')?.base
  return { path, base: typeof base == 'string' ? base : undefined }
}

/** Reopens the task a settled session closed over unlanded work. Answers true
 * when it gave the session another turn. */
export let recoverUnlanded =
  (g: Graph, holding: Holding, report?: Host['report']) =>
  async (session: string): Promise<boolean> => {
    if (!g.vocab.comp('task') || !g.vocab.comp('claim')) return false
    let tail = await tailOf(g, session)
    let [row] = await g.get([session], ['session', 'spawned'])
    let id = comp(row, 'session')?.task
    // A task made from a caller's words closes with the report, and the caller
    // decides what becomes of the work.
    if (typeof id != 'string' || id == briefTask(session)) return false
    let [task] = await g.get([id], [
      'task',
      'doc',
      'completed',
      'cancelled',
      'claim',
    ])
    let done = comp(task, 'completed')
    let holder = comp(task, 'claim')?.session
    if (
      !done || done.via != session || task.cancelled ||
      holder && holder != session
    ) return false
    if (
      await workingChildren(g, session, true) ||
      (await openOf(g, session)).length
    ) return false
    let told = derivedEid(`unlanded|${session}|${id}`)
    let again = !!(await g.get([told], ['entry']))[0]?.entry
    let caller = !!comp(row, 'spawned')?.parent
    if (again && caller) return false
    let at = await checkoutOf(g, session)
    let held = at && await holding(at.path, at.base)
    if (!at || !held) return false

    let name = human(g.vocab)(task)
    let open = {
      entity: task.entity,
      completed: null,
      claim: again ? null : { session },
      $was: {
        completed: { at: token(done.at) },
        claim: { session: token(holder) },
      },
    }
    let by = await actorOf(g, session)
    let heard = !again &&
      steered(await reach(g, session, { call: true }), undefined)
    let handed = derivedEid(`unlanded|${session}|${id}|${done.at}`)
    let next: Bundle = again
      ? {
        entity: { eid: handed },
        comment: { target: id },
        doc: {
          body:
            `Open again: session ${session} marked this done, but its checkout ${at.path} still holds ${
              WORDS[held]
            }. Nothing there has landed. Read that work, land what is sound or discard it, then finish the task.`,
        },
        $actor: { ...by ? { by } : {}, via: session },
      }
      : {
        entity: { eid: told },
        entry: { session },
        system: {},
        ...heard ? { heard: {} } : {},
        $was: { entry: { session: token(null) } },
        content: {
          body:
            `You marked ${name} done, but your checkout ${at.path} still holds ${
              WORDS[held]
            }, so ${name} is open again and still yours. ` +
            'If they are part of the work, land them with `yak land` and check what the task asks to see live. ' +
            'If they are not, or another change replaced them, discard them. ' +
            (caller
              ? 'If you were asked not to land them, leave them there and name the checkout in your report: your caller decides what becomes of them. '
              : '') +
            'Then mark it done again. If you cannot finish, leave it open and say what is left.',
        },
      }
    try {
      let applied = await g.apply([open, next], {
        trusted: true,
        below: quietSince(session, tail),
      })
      if (again && applied.length) {
        await report?.(
          new Error(
            `Native session closed a task over unlanded work: ${
              String(comp(task, 'doc')?.title ?? id)
            }`,
          ),
          {
            eid: handed,
            during: { session, entity: id },
            tags: { condition: 'settled-unlanded' },
          },
        )
      }
      return !again && applied.length > 0
    } catch (error) {
      if (!(error instanceof Stale)) throw error
      return false
    }
  }
