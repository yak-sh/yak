# Space budgets and metering

- **Spending**: one model and voice budget per space (D-398), spent against
  @yaks/platform's `plans`, `meter` and `standing`, where new spending code
  goes; `models.ts` and `meter.ts` are the Worker's older half (T-163670). A
  spend names its source (a provider, speech's included, `voice` for calls, `texts`, `browser`;
  @yaks/platform/meter `SOURCES`), which the space's `trend` keeps by the day
  beside what a paying plan covered; /admin/spending (@yaks/spend/ui) reads
  those. Each Operator's store tallies its own requests (@yaks/spend/effects),
  drawn for the admin at `/admin/<space>/_web/spend`. A new thing that
  costs money names its source too. An app's builders are `builders-and-builds`.

- **Money spends from one budget per space** (D-398), whatever the source.
  Something new that costs money spends from it rather than growing an allowance
  of its own; embedding calls don't count yet (T-59279).
