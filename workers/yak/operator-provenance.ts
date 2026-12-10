// Sources of persisted Operator channel messages, before entry.from was kept.
import type { Bundle, Comp } from '@yaks/graph'
import { cameBy } from '@yaks/platform/operator-draw'

/** Channel provenance is separate from the member whose permissions apply.
 * Older wakes and voice requests carry the member's actor stamp, although
 * their words were written by the platform or its voice model. */
export let inputSource = (entry: Bundle): string | undefined => {
  let channel = cameBy(entry).name
  let call = entry.operator_call as Comp | undefined
  if (channel == 'wake' || channel == 'subscription') {
    return `the system (your ${channel == 'wake' ? 'wake-up' : channel})`
  }
  if (channel == 'voice') {
    return call?.asked || call?.said
      ? 'your voice on the call'
      : call?.began || call?.notes
      ? 'the system'
      : 'the person on the phone'
  }
  return undefined
}
