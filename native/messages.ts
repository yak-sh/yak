// How a message leaves the phone. The page graph's outbox keeps it and sends it
// in turn (graph.ts, @yaks/operator/operator-message); here it is posted to its
// space's chat page as the web page's box posts one, with its files, and once
// it is taken the files kept for it go.
import { BROWSER_ZONE } from '@yaks/dashboard/local-time'
import { type Message, messageFetch } from '@yaks/operator/operator-message'
import { TAB_PERSON } from '@yaks/platform/names'
import * as files from './files.ts'
import { APEX, MACHINE_MODEL } from './yaks.ts'

/** The space's chat page, which answers the conversation and the files its
 * lines link to (`?attachment=`). */
export let chatOf = (slug: string) => `${APEX}/manage/${slug}/operator`

// Where the phone keeps the session of the person's conversation with their
// machine in a space, once it has begun.
let machineKey = (slug: string) => `yaks:machine:${slug}`

/** That session, or null before the first message to it is taken. */
export let machineSession = (slug: string) =>
  localStorage.getItem(machineKey(slug))

// The first message to the machine begins that conversation, and the rest
// carry it on.
let post = (m: Message, person: string) => {
  let session = machineSession(m.space)
  let form = new FormData()
  let fields = {
    request: m.request,
    say: m.say,
    ...m.to == 'machine'
      ? { to: m.to, model: MACHINE_MODEL, ...session ? { session } : {} }
      : {},
  }
  for (let [name, value] of Object.entries(fields)) form.append(name, value)
  for (let f of m.files) {
    // React Native's FormData sends a file it is given by its address.
    form.append('file', { uri: f.uri, name: f.name, type: f.type } as never)
  }
  return fetch(chatOf(m.space), {
    method: 'POST',
    body: form,
    headers: {
      accept: 'application/json',
      [TAB_PERSON]: person,
      [BROWSER_ZONE]: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  })
}

/** The page graph's `fetch`: a message goes to its chat page, anything else
 * where it was going. */
export let sending = messageFetch({
  post,
  otherwise: (req) => fetch(req),
  taken: (m, { session }) => {
    if (m.to == 'machine' && session && !machineSession(m.space)) {
      localStorage.setItem(machineKey(m.space), session)
    }
    files.release(m.request)
  },
})
