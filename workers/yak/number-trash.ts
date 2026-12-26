// The phone number's two confirmation acts: recoverable release, including
// links already mailed, and the owner's early return to the phone company.
// Marks and restore are the shared app/space trash in erase.ts.
import { shown } from '@yaks/phone'
import { type Kind } from './confirm.ts'
import { type Directory, type PhoneLine } from './directory.ts'
import type { Env } from './env.ts'
import { trashNumber, untrashNumber } from './erase.ts'
import {
  releaseStatus,
  releaseWork,
  returning,
  returnNumber,
  stopCalls,
} from '@yaks/phone/number-release'
import { syncVoice } from '@yaks/phone/number-voice'
import { keeping } from './numbers.ts'
import { perUnit } from '@yaks/text/money'
import { dollars } from '@yaks/text/money'
import type { Who } from './session.ts'
import { goes, goesOn } from '@yaks/store/trash-expiry'

/** Keep its assignment for an exact restore; phone boundaries read the mark,
 * and its calls stop both ways at its provider. */
export let binnedNumber = async (
  env: Env,
  dir: Directory,
  line: PhoneLine,
  who: Who,
) => {
  let now = new Date(env.CLOCK?.now() ?? Date.now())
  await trashNumber(dir, line, who, now.getTime(), [
    releaseWork(line.eid, false, now),
  ])
  await stopCalls(keeping(env), line.eid)
  return `${shown(line.number)} is in the trash. Texts have stopped. ` +
    `${(await releaseStatus(keeping(env), line.eid)).calls} ` +
    `It still costs ${perUnit(dollars(line.monthly), 'month')}. ` +
    'Restore it on the manage page to bring its assignment back. ' +
    `On ${goesOn({ until: goes(now.getTime()) })} it goes back to the phone ` +
    'company for good.'
}

/** Bring a number back from the trash, its calls going again the ways its
 * space allows (numbers.ts `keeping`). */
export let restoredNumber = async (
  env: Env,
  dir: Directory,
  line: PhoneLine,
  who: Who,
) => {
  if (await returning(keeping(env), line.eid)) return
  await untrashNumber(dir, line, who)
  let host = keeping(env)
  await syncVoice(host, line, await host.ways(line.space, new Date()))
}

// Keep the number door carried by existing letters: its press puts a number
// in the trash. Returning one early is a separate act on the same page.
export let heldNumber: Kind<PhoneLine> = {
  kind: 'number',
  reversible: true,
  find: async (dir, space, eid) =>
    (await dir.lines(space)).find((l) => l.eid == eid) ?? null,
  typed: (l) => l.number,
  title: (l) => `Release ${shown(l.number)} to the trash?`,
  until: () =>
    `If you release it now, it goes back to the phone company for good on ${
      goesOn({ until: goes(Date.now()) })
    }.`,
  lines: (_space, l) => [
    `${
      shown(l.number)
    } stops taking calls and texts and waits in the trash for 30 days, where you can restore it`,
    `it still costs ${
      perUnit(dollars(l.monthly), 'month')
    } until returned to the phone company`,
  ],
  press: (l) => `Move ${shown(l.number)} to trash`,
  act: async (env, dir, _space, l, who) => await binnedNumber(env, dir, l, who),
}

export let trashedNumber: Kind<PhoneLine> = {
  ...heldNumber,
  kind: 'numbererase',
  reversible: false,
  title: (l) => `Return ${shown(l.number)} for good?`,
  until: (l) =>
    `It is in the trash and can be restored${
      goesOn(l.trashed) ? ` until ${goesOn(l.trashed)}` : ''
    }. It still costs ${perUnit(dollars(l.monthly), 'month')}.`,
  stop: (l) =>
    l.ordering
      ? 'The phone company is still confirming this order.'
      : l.trashed
      ? ''
      : 'Release the number to the trash first.',
  lines: (_space, l) => [
    `${
      shown(l.number)
    }, given back to the phone company, which may never sell it to you again`,
    'the chance to restore it from the trash',
  ],
  press: (l) => `Return ${shown(l.number)} forever`,
  act: async (env, _dir, _space, l) => {
    let done = await returnNumber(keeping(env), l.eid)
    return done
      ? `${
        shown(l.number)
      } is returned to the phone company. It costs nothing from now on.`
      : `The phone company is still returning ${
        shown(l.number)
      }. We will retry automatically.`
  },
}
