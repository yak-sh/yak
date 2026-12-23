// The record of a privileged request: whose authority it used and what it
// named, written as `admin_action` through whatever writes the platform's
// directory.
import { type Actor, type Bundle, mint } from '@yaks/graph'
import { defect } from '@yaks/workerd/defects'

export type Action = {
  operation: string
  space?: string
  target?: string
  store?: string
  rehearse?: boolean
}

/** The administrator a request acts for, and the agent and instrument that
 * made it where one did. */
export type Admin = {
  person: string | null
  actor?: string | null
  via?: string | null
}

/** Writes rows to the platform's directory as `actor`. */
export type Write = (
  mutation: { entities: Bundle[] },
  opts: { actor: Actor },
) => Promise<unknown>

/** Record whose authority a privileged request uses, independently of whether
 * its downstream operation succeeds. An audit outage is reported and never
 * costs the administrator their action. */
export let audit = async (
  write: Write,
  who: Admin,
  action: Action,
): Promise<void> => void await recorded(write, who, action)

/** {@link audit}, answering whether the record was written: a read of a
 * customer's data that would leave no record is refused rather than shown. */
export let recorded = async (
  write: Write,
  who: Admin,
  action: Action,
): Promise<boolean> => {
  try {
    await write({
      entities: [{
        entity: { eid: mint() },
        admin_action: { person: who.person, ...action },
      }],
    }, { actor: { by: who.actor ?? who.person!, via: who.via } as Actor })
    return true
  } catch (error) {
    defect(error, {
      request: 'admin action record',
      operation: action.operation,
    })
    return false
  }
}
