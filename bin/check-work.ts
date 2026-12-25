import { getPriority, setPriority } from 'node:os'

let REMOTE = 'YAK_CHECK_REMOTE'

/** How a check runs on the run machine: compared with the commit it is given,
 * never dispatched again from there, and within its share of the slice. */
export let CHECKED: { env: Record<string, string>; limits: string[] } = {
  env: { TASKS_TEST_BASE: 'HEAD', YAK_MACHINE: '', [REMOTE]: '1' },
  limits: ['MemoryMax=6G', 'MemorySwapMax=0', 'CPUWeight=100', 'IOWeight=10'],
}

/** Verification yields CPU and disk bandwidth to the work it checks. */
export let backgroundCheck = async (): Promise<void> => {
  if (Deno.build.os != 'linux') return
  try {
    setPriority(0, Math.max(8, getPriority()))

    let priority = await new Deno.Command('ionice', {
      args: ['-c', '2', '-n', '7', '-p', String(Deno.pid)],
      stdout: 'null',
      stderr: 'piped',
    }).output()
    if (!priority.success) {
      console.warn(new TextDecoder().decode(priority.stderr).trim())
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      console.warn('check priority:', error)
    }
  }
}

/** Send checks to the run machine with the same comparison and source files
 * they would see here. A run there does not dispatch itself again. Its install
 * is frozen, so the lockfile is brought up to the manifests first: a dependency
 * just added would otherwise bring the run back here. `args` still being worked
 * out may come to none, and then nothing runs there. */
export let onRunner = async (
  task: string,
  args: string[] | Promise<string[] | undefined>,
  before?: (from: string) => Promise<unknown>,
): Promise<number | undefined> => {
  if (Deno.env.get('YAK_MACHINE') === '') return
  let { elsewhere } = await import('./elsewhere.ts')
  let { base } = await import('./test-changes.ts')
  let { relock } = await import('../packages/cli/dependencies.ts')
  let at: Promise<string> | undefined
  let from = () => at ??= base()
  let whole = Array.isArray(args) && args.includes('--all')
  let argv = (a: string[]) => ['deno', 'task', task, ...a]
  let line = Array.isArray(args) ? argv(args) : args.then((a) => a && argv(a))
  return await elsewhere(line, {
    ...CHECKED,
    from,
    before: async () => {
      await relock()
      await before?.(await from())
    },
    whole,
  })
}
