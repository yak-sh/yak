// Dormancy belongs to the storage, outside the app's rows. Every host uses
// the same persisted marks before stopping or restarting its runtime duties.
// An ordinary request of a dormant store never opens its SQL; a permit lets in
// its mover's alarms alone.
type Storage = {
  get?(key: string): Promise<unknown>
  put?(key: string, value: unknown): Promise<void>
}
type Page = { close?(code: number, reason: string): void }

/** What a store lends its dormancy. */
export type DormancyHost = {
  storage: () => Storage
  /** clears the alarm through its clock, so a ring under way arms no other */
  clear: () => Promise<void>
  pages: () => Iterable<Page>
}

/** What a store does as it is brought back. */
export type Revival = {
  activate: () => void
  start: () => Response | undefined | Promise<Response | undefined>
  arm: () => Promise<unknown>
}

export type Dormancy = {
  /** whether it is known to be asleep, its mover let in or not */
  asleep: () => boolean
  /** whether it sleeps with its mover let in */
  moving: () => boolean
  /** whether it is awake, read from its storage once an incarnation */
  awake: () => boolean | Promise<boolean>
  /** stops ordinary wakes and closes the pages; keeps every saved row */
  sleep: () => Promise<void>
  /** lets the mover into a store that sleeps */
  letIn: () => Promise<void>
  /** ends the mover's permit */
  letOut: () => Promise<void>
  /** starts the active host, then arms its first ordinary wake again */
  revive: (host: Revival) => Promise<Response>
  /** has the storage asked again */
  forget: () => void
}

/** The dormancy of one incarnation of a store. */
export let dormancy = (host: DormancyHost): Dormancy => {
  let dormant: boolean | null = null
  let moving = false
  let checking: Promise<boolean> | null = null

  let sleep = async () => {
    dormant = true
    moving = false
    let storage = host.storage()
    await storage.put?.('moving', false)
    await storage.put?.('dormant', true)
    await host.clear()
    for (let page of host.pages()) {
      try {
        page.close?.(1000, 'trashed')
      } catch { /* already gone */ }
    }
  }

  let check = async () => {
    let storage = host.storage()
    if (await storage.get?.('dormant')) {
      moving = !!await storage.get?.('moving')
      if (moving) dormant = true
      else await sleep()
    } else dormant = false
    return !dormant
  }

  return {
    asleep: () => !!dormant,
    moving: () => moving,
    awake: () => {
      if (dormant != null) return !dormant
      // Storage that keeps no marks is never asleep.
      if (!host.storage().get) return !(dormant = false)
      return checking ??= check().finally(() => checking = null)
    },
    sleep,
    letIn: async () => {
      if (!dormant) return
      moving = true
      await host.storage().put?.('moving', true)
    },
    letOut: async () => {
      if (!dormant || !moving) return
      moving = false
      await host.storage().put?.('moving', false)
    },
    revive: async ({ activate, start, arm }) => {
      await host.storage().put?.('dormant', false)
      activate()
      dormant = false
      moving = false
      await host.storage().put?.('moving', false)
      let no = await start()
      if (no) return no
      await arm()
      return Response.json({ ok: true })
    },
    forget: () => {
      dormant = null
      moving = false
    },
  }
}
