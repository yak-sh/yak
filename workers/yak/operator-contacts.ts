// Contacts a person adds in conversation (@yaks/operator/operator-contacts),
// over this Worker's directory, letters and phone.
import * as contacts from '@yaks/operator/operator-contacts'
import type { Env } from './env.ts'
import { alert } from './operator-alerts.ts'
import { provePhone } from './phone-contact.ts'
import { meta } from './speaks.ts'

let over = <A extends unknown[], R>(
  run: (host: contacts.ContactsHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R =>
  run({
    get meta() {
      return meta(env)
    },
    secret: env.SESSION_SECRET,
    alert: (store, note) => alert(env, store, note),
    owedRows: async (space, letter) =>
      (await import('./operator-channels.ts')).owedRows(env, space, letter),
    provePhone: (...proof) => provePhone(env, ...proof),
  }, ...args)

export let contactAdd = over(contacts.contactAdd)
export let confirmTextContact = over(contacts.confirmTextContact)
