import { equal, test } from '@yaks/testing'
import { refreshed } from './refresh.ts'

let at = '2026-12-28T00:00:00Z'
let later = '2026-12-29T00:00:00Z'
let name = 'gpt-6.2-sol'
let row = {
  entity: { eid: 'model' },
  model: { name },
  price: { input: 2, output: 10 },
}
let price = {
  input: 2,
  output: 10,
  long: { above: 272_000, input: 4, output: 15 },
}

test('legacy list prices receive the new tier; changed rates get a new date', () => {
  let [listed] = refreshed([row], { [name]: price }, at)
  equal(listed.price, price)
  equal((listed.listed_price as { at: string }).at, at)
  let held = { ...row, ...listed }
  equal(refreshed([held], { [name]: price }, later), [])
  let [changed] = refreshed([held], { [name]: { ...price, output: 11 } }, later)
  equal(changed.price, { ...price, output: 11 })
  equal((changed.listed_price as { at: string }).at, later)
})

test('a locally set price stands before or after any import', () => {
  let manual = { input: 3, output: 10 }
  equal(refreshed([{ ...row, price: manual }], { [name]: price }, at), [])
  let [listed] = refreshed([row], { [name]: price }, at)
  equal(
    refreshed([{ ...row, ...listed, price: manual }], { [name]: price }, later),
    [],
  )
})
