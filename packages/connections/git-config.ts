import { command } from '@yaks/process/command'

let scope = 'credential.https://*.yaks.app.'
let helper = '!yak git credential'
let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

let config = (args: string[]) =>
  command('git', { args: ['config', '--global', ...args] }).output()

/** Use the same space grant for clone, fetch and push. */
export let installGitCredential = async (run = config): Promise<void> => {
  let key = scope + 'helper'
  let existing = await run(['--null', '--get-all', key])
  if (!existing.success && existing.code != 1) {
    throw new Error(decode(existing.stderr).trim())
  }
  let helpers = decode(existing.stdout).split('\0').slice(0, -1)
  let write = async (args: string[]) => {
    let result = await run(args)
    if (!result.success) throw new Error(decode(result.stderr).trim())
  }
  await write(['--replace-all', scope + 'useHttpPath', 'true'])
  if (helpers.at(-2) == '' && helpers.at(-1) == helper) return
  await write(['--add', key, ''])
  await write(['--add', key, helper])
}
