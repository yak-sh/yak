import type { Graph } from '@yaks/graph'
import { dropTool } from './drop.ts'
import type { Deps, Tool } from './react.ts'
import { expandTool, summarizeTool } from './summarize.ts'

type Idle = NonNullable<Deps['compactIdle']>

/** Automatic context management for a native runner. Project answered calls,
 * their results, and old turn notes out of cold requests. Above 28,000 input
 * tokens, prepare the next checkpoint once the model has replied. The host
 * supplies the lifetime for background work and may narrow eligibility. */
export let contextManagement = (
  idle: Pick<Idle, 'schedule' | 'applies'>,
): Pick<Deps, 'elideCold' | 'compactIdle'> => ({
  elideCold: true,
  compactIdle: { ...idle, tokens: 28_000 },
})

/** The tools a session uses to manage its own context. Drop marks lines it
 * has finished with, summarize replaces lines with its own summary, and
 * expand reads the original lines again. */
export let contextTools = (g: Graph): Tool[] => [
  dropTool(g),
  summarizeTool(g),
  expandTool(),
]
