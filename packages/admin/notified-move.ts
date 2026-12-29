// The addresses forms already named in `notify` before that marked them
// (T-12261): a row that is only an address, which a form emails each sign-up,
// is kept to the app's owners and editors by `recipient` (@yaks/mail
// recipient.ts), as one written now is.
import { bare } from '@yaks/mail'
import { line as ql } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'

/** Marks the addresses each form's `notify` names. It writes a mark older
 * releases already read, so it stays out of `BOUNDARIES`. */
export let notifiedRule: Rule = {
  mark: 'yak/store/notified/1',
  stores: 'app',
  core: ['form', 'email', 'recipient'],
  live: 'apps',
  find: ql`.form.notify&.fields=form.notify`,
  move: (row, read) => {
    if (!read) throw new Error('an address is read by its eid')
    let { notify } = row.form as { notify?: unknown }
    let eids = Array.isArray(notify) ? notify.map(String) : []
    return eids.length
      ? read(ql`.entity.eid=${eids}&.email&!recipient&?*`)
        .filter((to) => bare(to))
        .map((to) => ({ entity: { eid: to.entity.eid }, recipient: {} }))
      : []
  },
}
