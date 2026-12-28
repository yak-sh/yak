// Restore a night of yaks.app into a held, empty account, from an owner's
// trusted machine. Run it from a checkout of the commit the night names; the
// whole path is docs/yaks-disaster-restore.md. It never lifts the hold.
import '../workers/yak/runtime-resolve.ts'
import { recoverable } from '@yaks/backup/verify-command'
import { hidden } from '@yaks/backup/verify-night'
import { d1Over } from '@yaks/cloudflare/d1'
import { d1Vault, vaultKey } from '@yaks/d1'
import { localWorkspace } from '@yaks/directory/restore-local'
import { type Found, restoreNight } from '@yaks/directory/restore-run'
import { spaceHost } from '@yaks/platform/host'
import { STORES_AT } from '@yaks/platform/hosted-children'
import { objectName, stagedWords } from '../workers/yak/restore-words.ts'

let USAGE =
  `Usage: deno run -A bin/restore-yak.ts <held Worker origin> <account id> <vault database id> <private directory> <stopped at, ISO time or now> <B2 origin> <bucket> <prefix/> <GitHub owner/repo> <branch> <UTC date> [older dates...]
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
  let [origin, account, database, parent, stopped, ...night] = Deno.args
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
  let key = await hidden('RESTORE_KEY of the held Worker')
  let token = await hidden('Cloudflare token with D1 Edit on the new account')
  let done = await restoreNight({
    options,
    identity,
    commit,
    through,
    remote: { origin, key, at: STORES_AT },
    vault: (vault) =>
      d1Vault(d1Over({ account, database, token }), vaultKey(vault)),
    origin: (space) =>
      `https://${spaceHost({ APEX: Deno.env.get('APEX') }, space)}`,
    name: objectName,
    workspace: (resources) =>
      localWorkspace(
        {
          ...resources,
          keys: (sealed) =>
            Deno.writeTextFile(`${parent}/worker-keys.age`, sealed, {
              mode: 0o600,
            }),
        },
        stagedWords,
        parent,
      ),
    agree: (found) => {
      show(found)
      return Promise.resolve(
        prompt(
          '\nNone of this will run. Type "settle" to mark it so and install the night:',
        ) == 'settle',
      )
    },
    rejected: ({ name }, error) =>
      console.error(`Passed over ${name}: ${(error as Error).message}`),
  })
  console.log(
    done
      ? `\nInstalled. The Worker's own keys are in ${parent}/worker-keys.age, still encrypted. The platform is still held; the runbook says how to promote it.`
      : '\nNothing was installed, and the staged files were removed.',
  )
}
