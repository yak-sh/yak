import * as fs from '@yaks/file/io'
import { command, needGit } from './deploys.ts'

/** Deploy production from a clean, detached checkout of the observed main.
 * The normal deploy command guards each promotion against a newer live SHA. */
export let directDeploy = async (
  root: string,
  sha: string,
  stopping: AbortSignal,
): Promise<void> => {
  let scratch = `${root}/.scratch`
  await fs.mkdir(scratch, { recursive: true })
  let dir = await fs.makeTempDir({ dir: scratch, prefix: 'yak-deploy-' })
  let tree = `${dir}/checkout`
  await needGit(root, ['worktree', 'add', '--detach', tree, sha], stopping)
  try {
    let main = await needGit(
      root,
      ['ls-remote', 'origin', 'refs/heads/main'],
      stopping,
    )
    if (main.split('\t')[0] == sha) {
      await command(tree, './bin/build-yak', ['production'], stopping)
    }
  } finally {
    await needGit(
      root,
      ['worktree', 'remove', '--force', tree],
      new AbortController().signal,
    )
    await fs.remove(dir)
  }
}
