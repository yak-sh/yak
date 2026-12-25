// Who is speaking on a line many people share, such as a voice room, and whose
// words what the call asks may carry.

/** A speaker as the platform knows them: the person, whether their account is
 * linked to them or stands for a guest, and what to call them. */
export type Speaking = {
  person: string
  linked: boolean
  name: string
}

/**
 * Who has spoken in a voice room. What its talking model asks is its own
 * summary of what it heard, so an ask may carry anyone's words who spoke
 * since its asker's last ask, or since the call began where it has not asked
 * (`asks`); a line heard now, anyone's who spoke since the newest ask, or
 * before any, anyone's where more than one spoke (`heard`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { voices } from '@yaks/operator/operator-speakers'
 * let v = voices()
 * v.spoke('ann')
 * equal([v.heard(), v.asks('ann'), v.heard()], [false, false, false])
 * v.spoke('bo')
 * equal(v.heard(), true)
 * v.spoke('ann')
 * equal([v.asks('ann'), v.asks('ann'), v.heard(), v.asks('bo')], [true, false, false, true])
 * ```
 */
export let voices = (): {
  spoke: (account: string) => void
  asks: (account: string) => boolean
  heard: () => boolean
} => {
  let all = new Set<string>()
  // Whether another spoke since each asker's last ask.
  let since = new Map<string, boolean>()
  let asker: string | undefined
  let others = (account: string) =>
    since.get(account) ?? [...all].some((a) => a != account)
  return {
    spoke: (account: string) => {
      all.add(account)
      for (let a of since.keys()) if (a != account) since.set(a, true)
    },
    asks: (account: string) => {
      let heard = others(account)
      since.set(account, false)
      asker = account
      return heard
    },
    heard: () => asker ? others(asker) : all.size > 1,
  }
}

/**
 * The speakers of one call. `spoke` takes the account that began speaking and
 * reads who they are with `identify`, telling `named` their name if they are
 * still the one speaking. `asking` takes what an ask made now is: whoever
 * spoke last, their identity once read, and whether it may carry another's
 * words (`heard`). A speaker who could not be identified is reported, and
 * looked up again when they next speak.
 */
export let speakers = (o: {
  identify: (account: string) => Promise<Speaking>
  named: (name: string) => void
  report: (error: unknown) => void
}): {
  spoke: (account: string) => void
  asking: () => { writer: Promise<Speaking | undefined>; heard: boolean }
  heard: () => boolean
} => {
  let spoken = voices()
  let speaker:
    | { account: string; known: Promise<Speaking | undefined> }
    | undefined
  return {
    spoke: (account: string) => {
      spoken.spoke(account)
      if (speaker?.account == account) return
      let known: Promise<Speaking | undefined> = o.identify(account).catch(
        (error) => {
          if (speaker?.known == known) speaker = undefined
          o.report(error)
          return undefined
        },
      )
      speaker = { account, known }
      void known.then((s) => {
        if (s && speaker?.known == known) o.named(s.name)
      }).catch(o.report)
    },
    asking: () => ({
      heard: !!speaker && spoken.asks(speaker.account),
      writer: speaker?.known ?? Promise.resolve(undefined),
    }),
    heard: spoken.heard,
  }
}
