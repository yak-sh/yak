// A number's trash and its confirmed acts (@yaks/phone/number-trash), over the
// trash apps and spaces share (erase.ts).
import {
  binnedNumber as binned,
  numberActs,
  restoredNumber as restored,
  type Trashing,
} from '@yaks/phone/number-trash'
import type { Space } from '@yaks/platform/directory-types'
import { goes, goesOn } from '@yaks/store/trash-expiry'
import type { Directory, PhoneLine } from './directory.ts'
import type { Env } from './env.ts'
import { trashNumber, untrashNumber } from '@yaks/directory/trashing'
import { keeping } from './numbers.ts'
import type { Who } from '@yaks/platform/caller'

let gone = (now: number) => goesOn({ until: goes(now) }) ?? ''

let host = (env: Env, dir: Directory): Trashing<PhoneLine, Who> => ({
  ...keeping(env),
  trash: (line, who, now, declarations) =>
    trashNumber(dir, line, who, now, declarations),
  untrash: (line, who) => untrashNumber(dir, line, who),
  gone,
})

export let binnedNumber = (
  env: Env,
  dir: Directory,
  line: PhoneLine,
  who: Who,
) => binned(host(env, dir), line, who)

export let restoredNumber = (
  env: Env,
  dir: Directory,
  line: PhoneLine,
  who: Who,
) => restored(host(env, dir), line, who)

export let { heldNumber, trashedNumber } = numberActs<
  Env,
  Directory,
  Space,
  PhoneLine,
  Who
>(host, { gone, goesOn })
