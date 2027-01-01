// Tracker's portable core: vocabulary, grouping and retention. Runtime sinks
// and effects are separate facets so a browser does not load a box service.

export { bugDoc, trackerDoc } from './vocab.ts'
export { bugEid, faultKey, faultOf, normalize, OUTSIDE } from './fault.ts'
export {
  type Enrich,
  group,
  groupAll,
  grouped,
  regresses,
  release,
  retained,
  trim,
} from './group.ts'
export { type Crumb, type Frame, type Level } from './model.ts'

export { enrichFrames, type Resolve, stackFrames } from './frames.ts'
export { remoteBug, reopened } from './reading.ts'

export { attemptEid } from './attempt.ts'

export { minuteRate } from './activity.ts'
