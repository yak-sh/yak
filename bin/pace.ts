// A plan window's usage against its pace, as @yaks/model `pace` judges it, for
// a script that reads the plan's meters itself (claude-budget), so it and the
// spawn's account pick (`freest`) cannot disagree:
//
//   bin/pace.ts <window minutes> <percent used> <resets, epoch seconds> [Fable share for the usage breakdown] [when each held reset expires, ISO]...
//
// prints the share of the window gone, the points used outside Fable and the
// points under pace based on total usage (below zero, over), then the hours left where the window is
// a week about to reset unused (@yaks/model `expiring`), else 0; one line,
// space-separated. A held reset counts as another week of room, as @yaks/model
// `weeks` counts it.

import { expiring, pace, weeks } from '@yaks/model/route'

let [window, used, resets, fable] = Deno.args.slice(0, 4).map(Number)
let now = Date.now()
let more = weeks({ resets: Deno.args.slice(4) }, used, now)
let left = resets * 1000 - now
let p = pace(
  {
    window,
    used,
    resets: resets ? new Date(resets * 1000).toISOString() : undefined,
  },
  now,
  more,
)
let soon = window == 10080 && expiring(p.under - more, left)
console.log(
  p.gone,
  Math.max(0, p.spent - (fable || 0)),
  p.under,
  soon ? Math.max(1, Math.floor(left / 3_600_000)) : 0,
)
