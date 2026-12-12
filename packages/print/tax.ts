// Sales tax on a printed book. The seller collects it only in a state it is
// registered in, and only from the day the printer stopped charging the
// seller tax on books shipped there. Everywhere else the tax the printer
// charges is part of what printing costs the seller: books are priced from
// it like the rest of printing, and the buyer is shown no tax, since an
// amount called tax is one the seller must remit, and it is registered
// nowhere else.

/** A state the seller collects sales tax in: its rate in basis points, on
 * the books alone (shipping is stated apart, which leaves it out of the
 * base), from `from`, the day (YYYY-MM-DD) the printer stopped charging the
 * seller its tax there. Without `from` the seller does not collect yet. */
export type Registration = { state: string; bps: number; from?: string }

/** Yak Shaving LLC's one registration: Michigan, 6% statewide, delivery
 * charges stated apart left out of the base (Michigan Treasury, "Delivery
 * and Installation Charges", 2023 PA 20). */
export let REGISTRATIONS: Registration[] = [{ state: 'MI', bps: 600 }]

/// registered(undefined) -> []
/// registered('2027-01-04') -> [{ state: 'MI', bps: 600, from: '2027-01-04' }]
/** The registrations the seller collects in from `from`, the day Lulu
 * applied its resale exemption to the account (a seller's
 * `print_service.sales_tax_from`), and none before that day is set. */
export let registered = (from?: string): Registration[] =>
  from ? REGISTRATIONS.map((r) => ({ ...r, from })) : []

/// salesTax([{ state: 'MI', bps: 600, from: '2027-01-01' }], 'MI', '2027-01-02T10:00:00Z', 4900) -> 294
/// salesTax([{ state: 'MI', bps: 600, from: '2027-01-01' }], 'MI', '2026-12-31T10:00:00Z', 4900) -> 0
/// salesTax([{ state: 'MI', bps: 600, from: '2027-01-01' }], 'OH', '2027-01-02T10:00:00Z', 4900) -> 0
/// salesTax([{ state: 'MI', bps: 600 }], 'MI', '2027-01-02T10:00:00Z', 4900) -> 0
/** The sales tax the seller collects at `now` on books sold for `subtotal`
 * and shipped to `state`. */
export let salesTax = (
  registrations: Registration[],
  state: string,
  now: string,
  subtotal: number,
): number => {
  let day = now.slice(0, 10)
  let held = registrations.find((r) =>
    r.state === state && r.from !== undefined && r.from <= day
  )
  return held ? Math.round(subtotal * held.bps / 10_000) : 0
}
