import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import type { Directory } from '@yaks/directory/directory'
import { pair } from './screen-pair.ts'

/** What the host lends to pair a screen to this caller's account. */
export type Screening = {
  screens: {
    directory: Pick<Directory, 'read' | 'stamp'>
    person: string
    secret?: string
    address: string
    now: () => number
  }
}

/** The account's screen tools. */
export let runs = (_host: unknown, { reach }: { reach: Screening }): Runs => ({
  screen_pair: async (call) => {
    let { directory, person, secret, address, now } = reach.screens
    if (!secret) throw refuse('unavailable', 'Screens are not configured')
    let no = await pair(
      directory,
      secret,
      person,
      text(argsOf(call).code, 'code'),
      now(),
    )
    if (no) throw refuse('missing', no)
    return saying(
      'Paired. Within a few seconds the screen shows, read-only, ' +
        'the draft this person last wrote, and follows each draft after ' +
        `it. They unpair it at ${address}.`,
    )
  },
})
