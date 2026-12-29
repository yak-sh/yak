// The addresses forms already named in `notify` before a write of one kept them
// (T-12261, T-12274): a row that is only an address is marked `recipient`, and
// one holding more keeps its `email` private (@yaks/mail recipient.ts
// `keeping`), as one written now does.
import { keeping } from '@yaks/mail'
import { line as ql } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'

/** Keeps the addresses each form's `notify` names to the app's owners and
 * editors. It is only rehearsed: jeff/bot shows its own on purpose, and
 * T-12286 asks whether its rows should. */
export let notifiedRule: Rule = {
  mark: 'yak/store/notified/2',
  stores: 'app',
  core: ['form', 'email', 'recipient'],
  find: ql`.form.notify&.fields=form.notify`,
  move: (row, read) => {
    if (!read) throw new Error('an address is read by its eid')
    let { notify } = row.form as { notify?: unknown }
    let eids = Array.isArray(notify) ? notify.map(String) : []
    return eids.length
      ? read(ql`.entity.eid=${eids}&.email&!recipient&?*`)
        .flatMap((to) => keeping(to) ?? [])
      : []
  },
}
