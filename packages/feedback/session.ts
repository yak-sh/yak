/** The last app opened in each of a person's verified MCP sessions. @module */

export type Target = { space: string; app: string; at: number }

let TOOLS = new Set(['app_new', 'app_deploy', 'app_files', 'app_preview'])

export let followsApp = (tool: string): boolean => TOOLS.has(tool)

/** Keep the most recently active sessions, without replacing a newer target. */
export let following = (
  held: Record<string, Target>,
  session: string,
  target: Target,
  limit: number,
): Record<string, Target> => {
  let previous = held[session]
  if (
    previous && (previous.at > target.at ||
      previous.at == target.at && previous.app == target.app)
  ) return held
  return Object.fromEntries(
    Object.entries({
      ...held,
      [session]: target,
    }).sort(([, a], [, b]) => b.at - a.at).slice(0, limit),
  )
}
