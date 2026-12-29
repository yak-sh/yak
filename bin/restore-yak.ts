// Restore a night of yaks.app to a directory on this machine, then read all of
// it back. It needs the backup's own keys and no Cloudflare account. Run it
// from a checkout of the commit the night names; the whole path is
// docs/yaks-disaster-restore.md. It serves nothing and runs nothing owed.
import '../workers/yak/runtime-resolve.ts'
import { recoverable } from '@yaks/backup/verify-command'
import { hidden } from '@yaks/backup/verify-night'
import { type Checked, checkRestored } from '@yaks/directory/restore-check'
import { diskPlatform } from '@yaks/directory/restore-disk'
import { localWorkspace } from '@yaks/directory/restore-local'
import { type Found, restoreNight } from '@yaks/directory/restore-run'
import { dirname, mkdir, resolve } from '@yaks/file/io'
import { spaceHost } from '@yaks/platform/host'
import { stagedWords } from '../workers/yak/restore-words.ts'

let USAGE =
  `Usage: deno run -A bin/restore-yak.ts <new directory> <stopped at, ISO time or now> <B2 origin> <bucket> <prefix/> <GitHub owner/repo> <branch> <UTC date> [older dates...]
Set APEX to the source's domain when it isn't yaks.app, such as APEX=yaks.fyi for a night of staging.`

let show = ({ inventory, owed, unplaced, missing }: Found) => {
  console.log(
    `\nNight ${inventory.createdAt}, written by commit ${
      inventory.commit ?? 'unknown'
    }.`,
  )
  for (let [address, all] of owed) {
    console.log(`\n${address.kind} ${address.handle}`)
    for (let { kind, eid, what, target, at, attempts } of all) {
      console.log(
        '  ' + [
          kind,
          eid,
          what,
          target && `about ${target}`,
          at,
          attempts && `${attempts} attempts begun`,
        ].filter(Boolean).join(' · '),
      )
    }
  }
  if (missing.length) console.log('\nMissing from this night:')
  for (let { name, reason } of missing) console.log(`  ${name} · ${reason}`)
  for (let app of unplaced) console.log(`\nApp ${app} needs a space.`)
}

let report = (
  { stores, entities, files, bytes, workbenches, credentials, failed }: Checked,
) => {
  console.log(
    `\nRead back: ${stores} stores holding ${entities} entities, ${files} files (${bytes} bytes), ${workbenches} workbenches and ${credentials} credentials.`,
  )
  if (!failed.length) return console.log('Everything restored could be read.')
  console.log(`\n${failed.length} could not be read:`)
  for (let { name, reason } of failed) console.log(`  ${name} · ${reason}`)
}

let commitHere = async () => {
  let git = async (...args: string[]) => {
    let out = await new Deno.Command('git', { args }).output()
    if (!out.success) throw new Error('run this from a git checkout')
    return new TextDecoder().decode(out.stdout).trim()
  }
  if (await git('status', '--porcelain', '--untracked-files=no')) {
    throw new Error('this checkout has changes; use a clean one')
  }
  return await git('rev-parse', 'HEAD')
}

if (import.meta.main) {
  let [directory, stopped, ...night] = Deno.args
  let through = stopped == 'now' ? Date.now() : Date.parse(stopped)
  if (night.length < 6 || !Number.isFinite(through)) {
    console.log(USAGE)
    Deno.exit(1)
  }
  if (!Deno.stdin.isTerminal()) {
    console.error('Run on a trusted terminal; keys are not taken as arguments.')
    Deno.exit(1)
  }
  let commit = await commitHere()
  let [endpoint, bucket, prefix, repository, branch, ...dates] = night
  let { options, identity } = await recoverable(
    endpoint,
    bucket,
    prefix,
    repository,
    branch,
    dates,
    { hidden },
  )
  let path = resolve(directory), parent = dirname(path)
  await mkdir(parent, { recursive: true })
  let done = await restoreNight({
    options,
    identity,
    commit,
    through,
    target: () =>
      diskPlatform({
        path,
        origin: (space) =>
          `https://${spaceHost({ APEX: Deno.env.get('APEX') }, space)}`,
      }),
    workspace: (target) => localWorkspace(target, stagedWords, parent),
    agree: (found) => {
      show(found)
      return Promise.resolve(
        prompt(
          '\nNone of this will run. Type "settle" to mark it so and keep the night:',
        ) == 'settle',
      )
    },
    rejected: ({ name }, error) =>
      console.error(`Passed over ${name}: ${(error as Error).message}`),
  })
  if (!done) {
    console.log('\nNothing was kept, and the staged files were removed.')
    Deno.exit(0)
  }
  console.log(`\nRestored to ${path}. Reading it back.`)
  let checked = await checkRestored(path, stagedWords, identity)
  report(checked)
  if (checked.failed.length) Deno.exitCode = 1
}
