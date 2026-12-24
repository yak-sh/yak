// A conversation embedded in an app offers only new rows of that app’s
// kinds. Named rows can resolve to an existing entity, as can an identity
// derived from a property. An app’s own commands may do more than add a row.
import { type Bundle, mint } from '@yaks/graph'
import { floor, GOVERNED, stands } from '@yaks/member'
import type { Tool, ToolContext } from '@yaks/session'
import { schemaOf, type ToolDef } from '@yaks/tools/declared'
import type { VocabDoc } from '@yaks/vocab'
import { floorsOf } from '@yaks/platform/app-authority'
import type { Caller } from '@yaks/connector/app-command'
import { addKind, kindsOf } from '@yaks/connector/app-commands'

type Run = (
  name: string,
  tool: ToolDef,
  ctx: ToolContext,
  args: Record<string, unknown>,
) => Promise<string>

export let visitorTools = (
  manifest: VocabDoc,
  at: string,
  who: Caller,
  run: Run,
  link: (eid: string) => string,
): Tool[] => {
  if (manifest.tools === false || who.reads === false) return []
  let defs = manifest.$defs ?? {}
  let floors = floorsOf(manifest)
  let writable = (name: string) => {
    let comp = defs[name]
    if (name == 'doc' && !comp) return true
    if (
      !comp?.component || comp.computed || GOVERNED.includes(name) ||
      comp.identity ||
      Object.values(comp.properties ?? {}).some((p) => p.identity)
    ) return false
    let least = floors[name] ?? comp.floor
    return least === undefined || stands(who.person, null, floor(least))
  }
  return kindsOf(manifest).flatMap((kind): Tool[] => {
    let name = `add_${kind.name}`
    if (!kind.is.every(writable) || !Object.keys(kind.with).every(writable)) {
      return []
    }
    let add = addKind(kind, at, defs, false)
    return [{
      name,
      description: add.description,
      parameters: schemaOf(add),
      run: async (args, ctx) => {
        let source = ctx!.call.entity.eid
        let eid = mint()
        let tool = {
          ...add,
          apply: { ...add.apply as Bundle, entity: { eid } },
        }
        let reply = await run(name, tool, ctx!, args)
        let value = { eid, link: link(eid) }
        return {
          text: `${reply}\n${value.link}`,
          with: { output: { source, value } },
        }
      },
    }]
  })
}
