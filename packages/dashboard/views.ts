/**
 * The cards of Updates every host has, as @yaks/render registrations of the
 * view `Update`: a notice, a question with its choices, and a task. A host
 * registers its own kinds ahead of these (`UpdateKind`).
 *
 * @module
 */
import { define, type Registry } from '@yaks/render'
import {
  cardKind,
  leading,
  notice,
  noticeActions,
  question,
  questionActions,
  taskBody,
  type UpdateKind,
} from './updates-view.ts'

/** The notice, the task and the question, in that order: an update that is
 * both a task and needs the person is drawn as the task. */
export let views: Registry<UpdateKind> = define<UpdateKind>([
  cardKind(undefined, { actions: noticeActions, body: notice }),
  cardKind('task', {
    actions: (at, u, apps) =>
      leading(at, u, apps, { eid: u.eid, kind: 'task' }),
    body: taskBody,
    titled: true,
  }),
  cardKind('needs', { actions: questionActions, body: question }),
])
