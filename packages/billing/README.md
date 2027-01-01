# @yaks/billing

What a space on a hosting platform pays and uses: its month's meter and budget,
where it stands against its plan, its trial, comps and subscription. The plans
themselves, their prices and ceilings, are
[@yaks/platform](../platform/README.md)'s `plans`; this package imports
@yaks/platform, which never imports it. What it reads of a host it takes as an
option: a directory (`billing-host`), a ledger, a payment provider.

## Terms

- A **space** is where a person's apps live and what a plan is bought for. Its
  **tier** is the plan in effect: free, plus or pro.
- The **meter** is what a space used this month.
- A **budget** is the dollars of model, voice, text and storage use a space may
  spend in a month.
- A **hold** is budget kept for a model call before it runs, settled at what it
  cost.

## A space's month

- `rows-bought`: `rowsBought(host)`, what an app's store spends past its
  windows, bought from its space's budget
- `meter`: a space's month as its plan and meter read it (`Metered`,
  `meteredOf`, `Meter`, `spent`): its budget, credit and visitors' share
  (`budget`, `limitOf`, `credited`, `visiting`, `left`), and the patches a spend
  makes (`added`, `trended`)
- `standing`: where a space stands against its plan, said aloud: the plan by
  name and what it allows (`planName`, `planned`), what the Pro plan gives
  beyond the Plus plan (`beyond`), its gauges (`gauges`, `level`, `gauged`,
  `standingOf`) and every refusal there (`atCeiling`, `unaffordable`,
  `refusedSpend`, `atStored`, `tooManySpaces`)
- `limit-notices`: telling a space's owners once that it reached a limit of its
  plan, from the hourly reading or a refused write (`owed`, `tellLimits`)
- `usage`: the hour's reading of what every space's apps used and hold
  (`reading`, `metered`), and the room a space has left for a write (`full`,
  `fullFiles`, `mediaRoom`), over the directory, bucket and analytics a host
  lends (`UsageHost`)
- `provider-credits`: the credit providers gave the platform: what each grant
  has left, its daily rate and when it runs out (`creditPools`, `billedPool`,
  `runsOut`, `shortfall`, `creditFacts`)
- `usage-alert`: when the whole account's use is worth a letter (`warning`)
- `budget`: `SpaceBudget`, a space's monthly model and voice budget, and
  `budgetLines`, the lines a person reads it in
- `trial-sweep`: the hour's keeping of every trial (`trials`), over the
  directory and letters a host lends (`TrialHost`)
- `plan-door`, `comp-door`, `free-spaces-door`, `invite-credit-door`: where an
  owner of the platform's space gives a plan, a comp, an allowance of free
  spaces or an invite's credit, over what a host lends (`OwnerDoors`)
- `ceiling-line`: the line a connected agent hears when a space nears a ceiling,
  said once

## The plugin

A config that names `@yaks/billing` takes its `./vocab` (what a space used and
holds) and its `./graph`: a spend added to its space's month in the write's own
transaction, refused where it is held past what is left, and the hourly meter
and each held number's month asked of the host (`Lent.job`). The directory also
gives `paidStatus`, which adds the sweeps of its trials.

## Spending

`@yaks/billing/counted-spend` records mail, store bytes, model dollars,
container seconds, realtime and texts through a directory write.
`@yaks/billing/model-spend` reserves and settles a call's cost against the
shared space budget. Its `Ledger` supplies directory reads and transactional
writes. `@yaks/billing/model-accounting` quotes hosted model calls and settles
measured usage. A completed call with no measurement releases its reservation;
its estimate does not count against the budget. A recovered result uses the same
receipt as the original call.

`@yaks/billing/script-spend` holds the most a script may cost while it runs, as
many at once as the space's plan allows (`RUNS`), and charges what its run took.
A run stops counting when its result returns, and its hold stays until its CPU
reading settles it. An app's test files count as one run. A run a restart cut
off ends its hold as an estimate, so its place is free for the next.
`@yaks/billing/browser-spend` holds and settles a managed browser's cost a
stretch at a time. `@yaks/billing/space-post` picks the mailbox a space's letter
leaves from and counts it against that space. `@yaks/billing/withheld` tells an
embedder that a spent budget is a wait until next month.

`@yaks/billing/text-spend` holds a text's cost on the same budget before it goes
and charges it once it went (`charged`). `@yaks/billing/line-spend` charges a
space for a phone line and moves the line's mark in the same write, so a charge
asked for twice is made once (`spendLine`).

`@yaks/billing/billing` derives plan entitlement and billing terms from provider
subscriptions. `@yaks/billing/plan-billing` opens a plan's checkout, portal and
invoice, applies what a subscription changing does to the plan, and bills use
past it. `@yaks/billing/plan-news` is the owners' news of a plan paid, refunded,
cancelled or ended. `@yaks/billing/domain-billing` sells and renews domains.
Both take a `Billing` host (`@yaks/billing/billing-host`): the payment
provider's plans, the directory, the registrar and the signed-in buyer.
`@yaks/billing/budget-door` reads and updates the space budget using the host's
identity check and directory.

## The Billing page

`plan-rows` is what a space's Billing page is drawn from and what it writes
(`planCard{space, tier}`, `billedTo{space, email, name}`,
`allowances{space, limits, budget}`), `plan-view` draws it, and `plan-browser`
keeps it current in the browser. `plan-page` is the page as the server sends it.
`plan-reads` reads the rows (`planRead`, `allowancesRead`) and does the writes
as the space's owner (`planApply`), over the payment provider and `Billing` its
host lends.

## Trials

`trial` is a space's 30-day trial of the Plus plan, whose clock pauses once its
owners have been away for a week.

```ts
import { begun, trialOf } from '@yaks/billing/trial'
import { equal } from '@yaks/testing'

let day = 86_400_000
let at = Date.parse('2026-01-01')
let trial = begun(at)
equal(trialOf(trial, at + day).state, 'running')
equal(trialOf(trial, at + 40 * day, at + 2 * day).state, 'paused')
equal(trialOf(trial, at + 31 * day, at + 30 * day).state, 'ended')
```

## Limits

The amounts, plan names and refusals are yaks.app's. A host with other plans
needs other words.
