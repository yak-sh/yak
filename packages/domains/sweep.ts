// The sweep over a host's domains with nobody looking. A hostname's setup moves
// forward only when something looks at it: a visitor, a page of its owners or
// domain_status. So the host also sweeps them on a schedule: often the ones not
// live, where new records arrive and a provider gives up on a name that does
// not point at it, and now and then the live ones, which a provider can drop or
// refuse a certificate for with nobody told.

/** A hostname as a sweep picks from them. */
export type Swept = {
  name: string
  serves?: unknown
  trashed?: unknown
  stage?: string | null
  verified?: unknown
  verification?: unknown
}

/** Whether a hostname serves its place: provisioned, and shown to be its
 * owner's where its provider asked for that. */
export let live = (
  h: Pick<Swept, 'stage' | 'verified' | 'verification'>,
): boolean => h.stage == 'active' && (!!h.verified || h.verification == null)

/** What a sweep reaches of its host. */
export type SweepPorts<Row> = {
  /** every hostname there is */
  hosts: () => Promise<Swept[]>
  /** the domains connected by their nameservers (./zone) */
  zones: () => Promise<string[]>
  /** `name`'s hostname as it stands now, or null where it serves nothing: it
   * was detached, or it, its space or its app is in the trash */
  standing: (name: string) => Promise<Row | null>
  /** look at one, which moves its setup forward */
  look: (row: Row) => Promise<unknown>
  /** a look that failed, which leaves the rest to go on */
  failed: (error: unknown, name: string) => void
}

// Look at each attached hostname that is live, or each still waiting to be, one
// at a time. Each is read again just before its look, so one detached while the
// sweep ran is not asked of the provider anew.
let sweep = async <Row>(p: SweepPorts<Row>, up: boolean): Promise<void> => {
  let [hosts, zones] = await Promise.all([p.hosts(), p.zones()])
  let connected = new Set(zones)
  // A connected domain not switched yet is attached once it is (./zone
  // `kept`), which asks the provider for its hostnames then.
  let unswitched = (h: Swept) =>
    !h.verified && connected.has(h.name.replace(/^www\./, ''))
  let due = hosts.filter((h) =>
    h.serves && !h.trashed && live(h) == up && !unswitched(h)
  )
  for (let { name } of due) {
    try {
      let row = await p.standing(name)
      if (row) await p.look(row)
    } catch (error) {
      p.failed(error, name)
    }
  }
}

/** The handlers of the two effects `./vocab` declares for a host's schedules:
 * `sweep_waiting_domains` looks at each attached hostname that is not live, and
 * `sweep_live_domains` at each that is. */
export let sweeping = <Row>(
  p: SweepPorts<Row>,
): Record<
  'sweep_waiting_domains' | 'sweep_live_domains',
  () => Promise<void>
> => ({
  sweep_waiting_domains: () => sweep(p, false),
  sweep_live_domains: () => sweep(p, true),
})
