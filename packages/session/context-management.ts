import type { Comp, Eid, Graph } from '@yaks/graph'
import { dropTool } from './drop.ts'
import { type Deps, type Tool, ToolError } from './react.ts'
import { expandTool, summarizeTool } from './summarize.ts'
import { transcript } from './transcript.ts'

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

/** Run one of the {@link contextTools} as `session` did, for a harness that
 * runs its own loop and names the call by its own id for it (`call.id`):
 * Claude Code, through plugins/drop (`session_manage`). The call must be read
 * into the session's transcript already. Reports the number of entries read
 * to `count`, if provided, and answers what the tool says. */
export let contextCall = async (
  g: Graph,
  session: Eid,
  id: string,
  name: string,
  args: Record<string, unknown>,
  count?: (entries: number) => void,
): Promise<string> => {
  let tool = contextTools(g).find((t) => t.name == name)
  if (!tool) throw new ToolError('tool', `${name} is no context tool`)
  let entries = await transcript(g, session)
  count?.(entries.length)
  let call = entries.find((b) =>
    String((b.call as Comp | undefined)?.id ?? '') == id
  )
  if (!call) throw new ToolError('call', `${id} is no call of this session`)
  let said = await tool.run(args, {
    session,
    call,
    entries: () => Promise.resolve(entries),
  })
  return typeof said == 'string' ? said : said.text
}
