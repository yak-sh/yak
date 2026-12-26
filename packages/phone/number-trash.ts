// A phone number's two confirmed acts: its recoverable release, including links
// already mailed, and its owner's early return to the phone company. The mark
// itself, and when it runs out, are the host's.
import type { Bundle } from '@yaks/graph'
import { dollars, perUnit } from '@yaks/text/money'
import { shown } from './mod.ts'
import type { Keeping } from './number-host.ts'
import {
  releaseStatus,
  releaseWork,
  returning,
  returnNumber,
  stopCalls,
} from './number-release.ts'
import { syncVoice } from './number-voice.ts'
import type { PhoneLine as Held } from './numbers.ts'

export type PhoneLine = Held & { trashed: { until?: string } | null }

/** What a host lends a number's trash, for the caller `W` it records. */
export type Trashing<L extends PhoneLine, W> = Keeping & {
  trash: (
    line: L,
    who: W,
    now: number,
    declarations: Bundle[],
  ) => Promise<unknown>
  untrash: (line: L, who: W) => Promise<unknown>
  /** the day something trashed at `now` is gone for good, in words */
  gone: (now: number) => string
}

/** One act on a number a person confirms (@yaks/dashboard/confirm-kind). */
export type NumberAct<E, D, S, L extends PhoneLine, W> = {
  kind: string
  reversible: boolean
  find: (dir: D, space: S, eid: string) => Promise<L | null>
  typed: (line: L) => string
  title: (line: L) => string
  until: (line: L) => string
  stop?: (line: L) => string
  lines: (space: S, line: L) => string[]
  press: (line: L) => string
  act: (env: E, dir: D, space: S, line: L, who: W) => Promise<string>
}

/** Keep its assignment for an exact restore; phone boundaries read the mark,
 * and its calls stop both ways at its provider. */
export let binnedNumber = async <L extends PhoneLine, W>(
  host: Trashing<L, W>,
  line: L,
  who: W,
): Promise<string> => {
  let now = new Date(host.clock?.now() ?? Date.now())
  await host.trash(line, who, now.getTime(), [
    releaseWork(line.eid, false, now),
  ])
  await stopCalls(host, line.eid)
  return `${shown(line.number)} is in the trash. Texts have stopped. ` +
    `${(await releaseStatus(host, line.eid)).calls} ` +
    `It still costs ${perUnit(dollars(line.monthly), 'month')}. ` +
    'Restore it on the manage page to bring its assignment back. ' +
    `On ${host.gone(now.getTime())} it goes back to the phone ` +
    'company for good.'
}

/** Bring a number back from the trash, its calls going again the ways its
 * space allows (./number-host.ts `ways`). */
export let restoredNumber = async <L extends PhoneLine, W>(
  host: Trashing<L, W>,
  line: L,
  who: W,
): Promise<void> => {
  if (await returning(host, line.eid)) return
  await host.untrash(line, who)
  await syncVoice(host, line, await host.ways(line.space, new Date()))
}

/** The two acts, over what a host lends for one request. */
export let numberActs = <
  E,
  D extends { lines: (space: S) => Promise<L[]> },
  S,
  L extends PhoneLine,
  W,
>(
  host: (env: E, dir: D) => Trashing<L, W>,
  words: {
    gone: (now: number) => string
    goesOn: (trashed: PhoneLine['trashed']) => string | null
  },
): {
  heldNumber: NumberAct<E, D, S, L, W>
  trashedNumber: NumberAct<E, D, S, L, W>
} => {
  // Keep the number door carried by existing letters: its press puts a number
  // in the trash. Returning one early is a separate act on the same page.
  let heldNumber: NumberAct<E, D, S, L, W> = {
    kind: 'number',
    reversible: true,
    find: async (dir, space, eid) =>
      (await dir.lines(space)).find((l) => l.eid == eid) ?? null,
    typed: (l) => l.number,
    title: (l) => `Release ${shown(l.number)} to the trash?`,
    until: () =>
      `If you release it now, it goes back to the phone company for good on ${
        words.gone(Date.now())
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
    act: (env, dir, _space, l, who) => binnedNumber(host(env, dir), l, who),
  }

  let trashedNumber: NumberAct<E, D, S, L, W> = {
    ...heldNumber,
    kind: 'numbererase',
    reversible: false,
    title: (l) => `Return ${shown(l.number)} for good?`,
    until: (l) =>
      `It is in the trash and can be restored${
        words.goesOn(l.trashed) ? ` until ${words.goesOn(l.trashed)}` : ''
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
    act: async (env, dir, _space, l) => {
      let done = await returnNumber(host(env, dir), l.eid)
      return done
        ? `${
          shown(l.number)
        } is returned to the phone company. It costs nothing from now on.`
        : `The phone company is still returning ${
          shown(l.number)
        }. We will retry automatically.`
    },
  }

  return { heldNumber, trashedNumber }
}
