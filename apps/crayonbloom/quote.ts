import type { Paid, ShippingLevel } from '@yaks/print/shared-checkout'

// The studio and assistant can also have a single rate already quoted.
export type Quote =
  | { pending: true }
  | { pending?: false; failed: string }
  | Priced

// Older quotes kept the total and service without a cost breakdown.
type Single = Pick<ShippingLevel, 'id' | 'total' | 'copies'> & {
  shipping: { name: string; cents?: number }
  tax?: number
  arrival?: ShippingLevel['arrival']
}
export type Priced = {
  pending?: false
  preview?: boolean
  quantity?: number
  subtotal?: number
  currency: string
  destination?: Paid['destination']
  expires: string
} & ({ levels: ShippingLevel[] } | Single)

// Hosted checkout needs half an hour left on the quote when it opens.
export let checkoutBy = (expires: string) => Date.parse(expires) - 30 * 60_000
