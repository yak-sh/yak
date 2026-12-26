// The Operator's alerts (@yaks/operator/operator-alerting), over this Worker's
// directory, phones, chat bots and letters. Each is loaded as it is used:
// most of these modules load this one.
import { operatorAlerts } from '@yaks/operator/operator-alerting'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { letterRows as platformLetter } from './mail-host.ts'
import { listsOf } from './operator-lists.ts'
import type { Ctx } from './tool.ts'

export let {
  alert,
  unalert,
  pushed,
  receipted,
  notificationSend,
  updatesDismiss,
} = operatorAlerts<Env, Ctx>({
  directory: (env) => directoryOf(env.STORE),
  waitingContact: async (...asked) =>
    (await import('./operator-contacts.ts')).waitingContact(...asked),
  seen: async (...asked) => (await import('./whereabouts.ts')).seen(...asked),
  directTo: async (...asked) => (await import('./chat.ts')).directTo(...asked),
  sayDirect: async (...said) => (await import('./chat.ts')).sayDirect(...said),
  phoneAt: async (...asked) => (await import('./phones.ts')).phoneAt(...asked),
  textPerson: async (...said) =>
    (await import('./operator-texts.ts')).textPerson(...said),
  letterRows: async (...letter) =>
    (await import('./operator-channels.ts')).letterRows(...letter),
  platformLetter: (...letter) => platformLetter(...letter),
  listsOf: (...asked) => listsOf(...asked),
})
