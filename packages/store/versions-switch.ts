// The first branch's switch: the store records that its data requires the
// journal and composes again with it, its schema pass making the tables of
// versions and owing their first (./first-versions.ts), in one transaction. One
// that fails leaves the store as it was.

/** What a store object lends its switch to versions. */
export type VersionsSwitchHost = {
  versioned: () => boolean
  set: (versioned: boolean) => void
  /** imports what the store composes next */
  prepare: () => Promise<void>
  /** records the requirement and composes again, telling `failed` of an error
   * that rolled it back */
  enable: (failed: (error: unknown) => void) => unknown
  /** composes the store again as it stood */
  restore: () => unknown
}

/** Turns the store's versions on, once. Whoever asks while it turns waits for
 * it. */
export let versionsSwitch = (host: VersionsSwitchHost): () => Promise<void> => {
  let turning: Promise<void> | null = null
  let turn = async () => {
    host.set(true)
    let failure: { error: unknown } | undefined
    try {
      await host.prepare()
      await host.enable((error) => failure = { error })
    } catch (error) {
      failure ??= { error }
    }
    if (!failure) return
    host.set(false)
    await host.restore()
    throw failure.error
  }
  return () => {
    if (host.versioned() && !turning) return Promise.resolve()
    return turning ??= turn().finally(() => turning = null)
  }
}
