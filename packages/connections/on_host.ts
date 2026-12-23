// A `secret` verb given `--app`, run on the host that keeps the app's keys.
import type { CliCommand } from '@yaks/cli/host'
import { printed, toolCall } from '@yaks/cli'

type Context = Parameters<CliCommand['run']>[2]

/** The host's tool of the same name, called with the words this command was
 * given. A value already read here is handed on as the host schema's own
 * `secret: true` read, so it is never a word on any line. */
export let onHost = async (
  context: Context,
  name: string,
  args: Record<string, unknown>,
): Promise<number> => {
  let { app, value, ...rest } = args
  let words = Object.entries(rest).map(([k, v]) => `--${k}=${v}`)
  let reads = value == null ? context.reads : {
    ...context.reads,
    hidden: undefined,
    stdin: () => String(value),
  }
  let answer = await toolCall(context.ask, name, words, {
    app: String(app),
    reads,
  })
  return printed(context, null, name, answer)
}
