// What a host lends the calls a space's Operator takes: what its channels are
// lent (operator-channels-host.ts), its phones, its speech account and the
// object each space's Operator runs in.
import type { Model } from '@yaks/model'
import type { Phones } from '@yaks/phone/chosen'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Speaking, SpeechKeys } from '@yaks/serving/speech-account'
import type { Spoken } from '@yaks/speech'
import type { ChannelsHost } from './operator-channels-host.ts'
import type { OperatorDoor } from './operator-seat.ts'

/** What calls read of a deploy's env. */
export type CallsEnv = Host & SpeechKeys & {
  /** what a call's ticket is sealed with */
  SESSION_SECRET?: string
}

/** What a host lends an Operator's calls. */
export type CallsHost =
  & Pick<ChannelsHost, 'directory' | 'meta' | 'chat' | 'ledger'>
  & Pick<Phones, 'phoneAt' | 'platformAt'>
  & {
    env: CallsEnv
    /** `env` with the host's own provider keys on it, read as asked */
    keyed: () => Promise<CallsEnv>
    /** a line spoken, charged to the space */
    speaking: (space: Space, text: string, o?: Speaking) => Promise<Spoken>
    /** the space as its Operator's persona sets it, read for `person` */
    settings: (space: Space, person: string) => Promise<Space>
    /** the space a person's own words go to, `agreed` where they texted in */
    spaceFor: (person: string, agreed?: string) => Promise<Space | null>
    /** where people are kept, for the clock they live by */
    whereabouts: () => Promise<
      Parameters<typeof import('@yaks/friends/located').zoneOf>[0]
    >
    /** the quickest model here, for a few words someone waits on, charged to
     * `space` as `person`'s */
    quick: (
      space: Space,
      person: string,
    ) => Promise<{ ask: Model; model: string }>
    /** the object `space`'s Operator runs in */
    builder: (space: string) => OperatorDoor
  }
