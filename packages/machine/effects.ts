// The file-and-command effects take their target from the committed inputs.
import type { Operation } from '@yaks/effects/invocation'
import type { Actor, Comp, Eid, Graph } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { processWorkspace, targetFor } from './targets.ts'
import { unbase64, type Workspace } from './workspace.ts'
import { machineDeclared, machineOperations, rooted } from './tools.ts'

let text = (v: unknown): v is string =>
  typeof v == 'string' && !v.includes('\0')
let path = (v: unknown) => text(v) && v.length > 0

let validate = (name: string, args: Comp) => {
  if (name == 'wait' || name == 'stop') {
    if (!path(args.process)) {
      throw new CallError('process', 'Name a process id.')
    }
  } else if (name == 'shell') {
    if (!text(args.command)) {
      throw new CallError('command', 'Pass a command string.')
    }
  } else if (name == 'read' && args.paths != null) {
    if (
      args.path != null || !Array.isArray(args.paths) || !args.paths.every(path)
    ) {
      throw new CallError('path', 'Pass a path or a list of paths to stat.')
    }
  } else if (!path(args.path)) {
    throw new CallError('path', 'Pass a file path.')
  }

  for (let key of ['timeout', 'grace']) {
    let value = args[key]
    if (
      value != null &&
      (typeof value != 'number' || !Number.isFinite(value) || value < 0)
    ) {
      throw new CallError(key, key + ' must be a nonnegative number.')
    }
  }
}

/** Machine effects over the host's workspace capability. */
export let workspaceEffects = (
  g: Graph,
  use: <T>(
    id: Eid,
    actor: Actor | undefined,
    run: (workspace: Workspace) => Promise<T>,
  ) => Promise<T>,
): Record<string, Operation> =>
  Object.fromEntries(
    machineDeclared().map(({ name }) => [
      name,
      async (args: Comp, ctx: Parameters<Operation>[1]) => {
        validate(name, args)
        let target = name == 'wait' || name == 'stop'
          ? {
            workspace: await processWorkspace(g, String(args.process)),
            cwd: undefined,
          }
          : await targetFor(g, undefined, args)
        return await use(target.workspace, ctx.actor, async (workspace) => {
          let body = args.body ?? args.content
          if (name == 'write' && typeof body != 'string') {
            let encoded = (body as Comp | undefined)?.base64
            if (typeof encoded != 'string') {
              throw new CallError('body', 'Pass text or a base64 body.')
            }
            let bytes: Uint8Array
            try {
              bytes = unbase64(encoded)
            } catch {
              throw new CallError('body', 'The body is not base64.')
            }
            if (!workspace.writeBytes) {
              throw new CallError('body', 'This workspace takes text only.')
            }
            let path = String(args.path)
            await workspace.writeBytes(
              rooted(path) ? path : `${target.cwd}/${path}`,
              bytes,
            )
            return { body: `wrote ${path}` }
          }
          return await machineOperations(workspace, {
            cwd: () => target.cwd,
            call: ctx.id,
            session: ctx.actor?.via,
            signal: ctx.signal,
          })[name](args)
        })
      },
    ]),
  )
