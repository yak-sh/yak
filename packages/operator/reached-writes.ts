/**
 * What an Operator settings page writes through the page graph's door
 * (./page-graph-door.ts) about how the person is told things away from the page
 * (./operator-settings.ts): the way they chose, a browser they allowed
 * notifications on, a number they agree to texts at, and texts stopped. Each is
 * done as the person, and answered with the rows it moved.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { alertsRow, pushRow } from '@yaks/notify/alerts'
import { consentRemoved } from '@yaks/phone'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import { CallError } from '@yaks/tools/errors'
import type { Channel } from './operator-settings.ts'
import type { PageHost } from './page-graph-reads.ts'
import type { PersonReads } from './person-rows.ts'

/** What a host lends these writes. */
export type ReachedHost<E> = Pick<PersonReads<E>, 'personRows'> & {
  /** proves a number is the person's, or says what it still needs */
  provePhone: (
    env: E,
    person: string,
    space: Space,
    number: string,
    agreed: boolean,
    code?: string,
  ) => Promise<{ message: string } | null | undefined | void>
}

/** Does each write as the person signed in, answering the rows they moved. A
 * number that needs its code first is refused with what was texted, which the
 * page says. */
export let reachedApplyOf = <E>(
  host: ReachedHost<E>,
): PageHost<E>['reachedApply'] =>
async (
  bundles: Bundle[],
  env: E,
  dir: Directory,
  who: Who,
  person: string,
): Promise<Bundle[]> => {
  let moved = new Set<string>()
  let answered: Bundle[] = []
  for (let b of bundles) {
    if (b.alerting) {
      let { channel } = b.alerting as { channel: Channel }
      await dir.apply({ entities: [alertsRow(person, channel)] }, vouched(who))
      moved.add(ALERTING)
    } else if (b.allowPush) {
      let { subscription } = b.allowPush as { subscription: unknown }
      await dir.apply(
        { entities: [pushRow(person, subscription)] },
        vouched(who),
      )
      moved.add(ALERTING)
      answered.push(b)
    } else if (b.stopTexts) {
      await dir.apply({ entities: consentRemoved(person) }, vouched(who))
      moved.add(TEXTING).add(ALERTING)
      answered.push(b)
    } else if (b.agreeTexts) {
      let { number = '', agreed = false, code = '', space = '' } = b
        .agreeTexts as {
          number?: string
          agreed?: boolean
          code?: string
          space?: string
        }
      let seat = (await dir.seated(person)).find((s) => s.space.eid == space)
      if (!seat) {
        throw new CallError('access', 'You are not a member of that space.')
      }
      let proof = await host.provePhone(
        env,
        person,
        seat.space,
        number,
        agreed,
        code,
      )
      if (proof) {
        // The page shows the field for the code just texted.
        let coded = new CallError('arguments', proof.message)
        coded.ask = 'code'
        throw coded
      }
      moved.add(TEXTING).add(ALERTING)
      answered.push(b)
    }
  }
  for (let line of moved) {
    answered.push(...await host.personRows(dir, person, line, env))
  }
  return answered
}
