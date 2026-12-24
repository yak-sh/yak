// A yaks.app tool called by its name through `command`. A client keeps the
// tool list it read when it connected, and a directory serves the snapshot it
// took at submission, so a tool or an argument shipped since is one that list
// cannot call. `command` is in every such list and its own arguments never
// change, so `command {app: 'yaks.app', name, args}` is that tool's call.
import type { Rpc } from '@yaks/mcp'

/** Where `command` finds the platform's own tools. No app is spelled so: a slug
 * holds no dot. */
export let PLATFORM = 'yaks.app'

/** The tool whose listing a call made by name is answered under. */
export let CARRIER = 'command'

let CALL_NOW = `A ${PLATFORM} tool your own tool list does not show yet is ` +
  `called through \`${CARRIER}\` with app "${PLATFORM}", its name and its ` +
  `args; \`commands\` with app "${PLATFORM}/<name>" says what it takes.`

/** How an agent calls a tool before its client lists it, said wherever the
 * agent may meet news of one, or nothing where the door it came through lists
 * no `command` (a directory listing's address) or no list is known.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(callNow(['about', 'command'])?.includes('`command`'), true)
 * assertEquals(callNow(['about']), undefined)
 * ```
 */
export let callNow = (names: string[] = []): string | undefined =>
  names.includes(CARRIER) ? CALL_NOW : undefined

/** The platform tool an address names: '' for all of them, and nothing for an
 * address that is not the platform's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(toolAt('yaks.app/app_transfer'), 'app_transfer')
 * assertEquals(toolAt('yaks.app'), '')
 * assertEquals(toolAt('yourname/recipes'), undefined)
 * ```
 */
export let toolAt = (at: string): string | undefined =>
  at == PLATFORM
    ? ''
    : at.startsWith(`${PLATFORM}/`)
    ? at.slice(PLATFORM.length + 1)
    : undefined

/**
 * The call a request makes: the named tool's own, where it came through
 * `command`, or nothing. Everything after reads the tool's call, so its
 * schema, its reach and its refusals are the ones a direct call gets. What a
 * client with an older tool list sends beside them (`person_said`, `timing`)
 * goes along.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let call = (args: Record<string, unknown>) => ({
 *   jsonrpc: '2.0' as const,
 *   id: 1,
 *   method: 'tools/call',
 *   params: { name: 'command', arguments: args },
 * })
 * assertEquals(
 *   carried(call({ app: 'yaks.app', name: 'app_list', args: { a: 1 } }))?.params,
 *   { name: 'app_list', arguments: { a: 1 } },
 * )
 * assertEquals(carried(call({ app: 'recipes', name: 'add_recipe' })), undefined)
 * ```
 */
export let carried = (rpc: Rpc): Rpc | undefined => {
  if (rpc.method != 'tools/call' || rpc.params?.name != CARRIER) return
  let { app, name, args, ...beside } = (rpc.params.arguments ?? {}) as Record<
    string,
    unknown
  >
  if (app != PLATFORM || typeof name != 'string' || !name) return
  let given = args ?? {}
  return {
    ...rpc,
    params: {
      ...rpc.params,
      name,
      // Anything but an object is left for the door to refuse as it refuses a
      // direct call's (@yaks/mcp `misread`).
      arguments: typeof given == 'object' && !Array.isArray(given)
        ? { ...beside, ...given }
        : given,
    },
  }
}
