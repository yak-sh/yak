// The machine tools (@yaks/machine) on a person's sandbox in a space. A host
// lends the sandbox, woken on the space's budget; what a command, a wait or a
// file does there is the machine's own.
import type { Comp } from '@yaks/graph'
import { machineTools, shellReceipt } from '@yaks/machine/tools'
import { CWD, TIMEOUT } from './cloudflare.ts'
import { refuse, text } from '@yaks/tools/arguments'
import { uploadBytes, type UploadsAt } from '@yaks/blob/upload-read'
import type { Opened } from './workbench.ts'

/** What a sandbox tool answers, and the space it worked in. */
export type Said<Space> = { text: string; space?: Space }

type Work<Space, Who> = {
  sandbox: {
    open: <T>(space: Space, body: (box: Opened) => Promise<T>) => Promise<T>
    ran: <T>(work: () => Promise<T>) => Promise<T>
    doing?: (step: string) => void
  }
  attachmentBytes: (space: Space, id: string, who: Who) => Promise<Uint8Array>
  making: { call?: string }
  deploying: { beforeEffect?: () => Promise<void> }
}
/** The host's way to the space a call names, and the caller there. */
type Spaces<Space, Who> = {
  space: (args: Comp, write?: boolean) => Promise<{ space: Space; who: Who }>
  /** the app a call names, whose uploads are read as the caller */
  rows: (args: Comp) => Promise<UploadsAt>
}

// What a call still running says it is doing.
let DOING: Record<string, string> = {
  shell: 'the sandbox is running the command',
  wait: 'the sandbox is checking the process',
}

// What sandbox_write writes from an attachment, or from an upload of the app
// the call names, refused where neither keeps a file by that id; none where it
// writes the text sent as content.
let attachedFile = async <Space, Who>(
  reach: Spaces<Space, Who>,
  work: Work<Space, Who>,
  space: Space,
  args: Comp,
  who: Who,
) => {
  if ((args.content == null) == (args.attachment == null)) {
    throw refuse('arguments', 'one of content or attachment')
  }
  if (args.attachment == null) return undefined
  let id = text(args.attachment, 'attachment')
  let bytes = args.app == null
    ? await work.attachmentBytes(space, id, who)
    : await uploadBytes(await reach.rows(args), id)
  return { path: text(args.path, 'path'), bytes }
}

/** Run the machine tool `name` in the caller's sandbox. */
export let machined = async <Space, Who>(
  reach: Spaces<Space, Who>,
  work: Work<Space, Who>,
  name: string,
  args: Comp,
): Promise<Said<Space>> => {
  let { space, who } = await reach.space(args, true)
  let shell = name == 'shell'
  let file = name == 'write'
    ? await attachedFile(reach, work, space, args, who)
    : undefined
  let { sandbox, making, deploying } = work
  let said = await sandbox.open(
    space,
    async ({ workspace, provider, ref }) => {
      sandbox.doing?.(DOING[name] ?? 'the sandbox is handling your request')
      if (file) {
        await provider.put(ref, file)
        return `wrote ${file.path}`
      }
      if (shell) await deploying.beforeEffect?.()
      let run = async () =>
        await machineTools(workspace, { cwd: () => CWD, call: making.call })
          .find((m) => m.name == name)!.run(args)
      return await (shell ? sandbox.ran(run) : run())
    },
  )
  return { text: said, space }
}

/** What an interrupted sandbox_shell printed, by the receipt it left. */
export let shellRecovered = async <Space, Who>(
  reach: Spaces<Space, Who>,
  { sandbox, making }: Work<Space, Who>,
  args: Comp,
): Promise<Said<Space> | undefined> => {
  let { space } = await reach.space(args, true)
  let said = await sandbox.open(
    space,
    ({ workspace }) => shellReceipt(workspace, making.call),
  )
  return said == null ? undefined : { text: said, space }
}

/** Whether an interrupted sandbox_write landed: the file holds its bytes. */
export let writeRecovered = async <Space, Who>(
  reach: Spaces<Space, Who>,
  work: Work<Space, Who>,
  args: Comp,
): Promise<Said<Space> | undefined> => {
  let { space, who } = await reach.space(args, true)
  let said = await work.sandbox.open(
    space,
    async ({ workspace, provider, ref }) => {
      let file = await attachedFile(reach, work, space, args, who)
      let path = file?.path ?? text(args.path, 'path')
      let bytes = file?.bytes ?? new TextEncoder().encode(String(args.content))
      let [found] = await workspace.stat([path])
      if (found?.kind != 'file') return
      for await (let kept of provider.export(ref, [found.canonical])) {
        if (
          kept.bytes.length == bytes.length &&
          kept.bytes.every((byte, index) => byte == bytes[index])
        ) return `wrote ${path}`
      }
    },
  )
  return said == null ? undefined : { text: said, space }
}

/** sandbox_exec's arguments as sandbox_shell takes them: `cmd` and seconds.
 * TODO: delete it with sandbox_exec at the next directory listing. */
export let shellArgs = (args: Comp): Comp => {
  let secs = Number(args.timeout ?? 0)
  return {
    space: args.space,
    command: text(args.cmd, 'cmd'),
    cwd: args.cwd ?? CWD,
    timeout: secs > 0 ? Math.min(secs * 1000, TIMEOUT) : TIMEOUT,
  }
}
