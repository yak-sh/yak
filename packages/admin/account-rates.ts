// Budgets and fees as a saved account reaches them, over yaks.app's admin
// doors. The server answers only an account with a seat in the `yak` space.
import {
  budgetNow,
  feeNow,
  freeBudgetNow,
  setBudget,
  setCompute,
  setFee,
  setFreeBudget,
} from './api.ts'
import type { Rates } from './rates.ts'

export let accountRates = (bearer: string): Rates => ({
  budget: (space) => budgetNow(bearer, space),
  freeBudget: () => freeBudgetNow(bearer),
  fee: (space) => feeNow(bearer, space),
  set: {
    budget: (space, dollars) => setBudget(bearer, space, dollars),
    compute: (space, fields) => setCompute(bearer, space, fields),
    freeBudget: (dollars) => setFreeBudget(bearer, dollars),
    fee: (bps, space) => setFee(bearer, bps, space),
  },
})
