// Effect, lease and provisional declarations, independent of their workers.
import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

/**
 * This package's components, to load beside your own when effects should be
 * written down and worked by a pool: `loadVocab([effectDoc, ...mine])`. The
 * pool keeps each run in `effect` and advances `backfill{after}` on a target
 * with each page. Bulk jobs use `bulk_job{name, target, part}`,
 * `bulk_planned{}` and `bulk_output{job}`.
 * `effect_hour` counts how long each handler's runs waited and ran.
 * A `lease` holds a duty for one process, `worker` records
 * a process working the pool, and `provisional` marks an unfinished step.
 */
export let effectDoc: VocabDoc = doc
