// A letter as graph rows (@yaks/mail): the address and the letter, each under
// an id derived from what it is about, so the same one written again is one.
import { type Bundle, derivedEid } from '@yaks/graph'

/** The rows of the letter `title` about `about`. Without `send` it is kept for
 * inspection and no delivery is asked for (a sandbox or preview seller). */
export let letter = (
  { about, from, to, title, body, send }: {
    about: string
    from: string
    to: string
    title: string
    body: string
    send: boolean
  },
): Bundle[] => {
  let address = derivedEid(JSON.stringify(['book address', about, to]))
  return [
    { entity: { eid: address }, email: { address: to } },
    {
      entity: {
        eid: derivedEid(JSON.stringify(['book letter', about, title])),
      },
      doc: { title, body },
      mail: { from, target: about },
      ...send && { deliver: { to: address } },
    },
  ]
}
