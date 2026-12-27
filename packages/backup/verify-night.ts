// Standalone local command: it does not open a Yak graph or a hosted session.
import { verifyNight } from './verify-command.ts'

/** Ask for a secret at the terminal without showing it. */
export let hidden = async (label: string): Promise<string> => {
  let keys: number[] = [], byte = new Uint8Array(1)
  Deno.stderr.writeSync(new TextEncoder().encode(`${label} (input hidden): `))
  Deno.stdin.setRaw(true)
  try {
    while (await Deno.stdin.read(byte)) {
      let b = byte[0]
      if (b === 3 || b === 4) throw new Error('verification cancelled')
      if (b === 10 || b === 13) break
      if (b === 127 || b === 8) keys.pop()
      else if (b >= 32) keys.push(b)
      if (keys.length > 4096) throw new Error('credential exceeds input limit')
    }
  } finally {
    Deno.stdin.setRaw(false)
    Deno.stderr.writeSync(new Uint8Array([10]))
  }
  return new TextDecoder().decode(new Uint8Array(keys)).trim()
}

if (import.meta.main) {
  let [endpoint, bucket, prefix, repository, branch, ...nights] = Deno.args
  if (!branch || !nights.length || Deno.args.includes('--help')) {
    console.log(
      'Usage: deno run --allow-net packages/backup/verify-night.ts <B2 origin> <bucket> <prefix/> <GitHub owner/repo> <branch> <UTC date> [older dates...]',
    )
  } else if (!Deno.stdin.isTerminal()) {
    console.error(
      'Run on the owner’s trusted terminal; credentials are not accepted as arguments or piped input.',
    )
    Deno.exitCode = 1
  } else {
    try {
      let { inventory, skipped } = await verifyNight(
        endpoint,
        bucket,
        prefix,
        repository,
        branch,
        nights,
        { hidden },
      )
      console.log(
        `Verified ${inventory.createdAt}: ${inventory.entries} entries, ${inventory.bytes} bytes, written by commit ${
          inventory.commit ?? 'unknown'
        }. ${
          inventory.missing ?? 0
        } entries could not be copied that night. Skipped ${skipped} candidates. No data was installed.`,
      )
    } catch {
      console.error(
        'Verification failed. Check the independent witness, read credentials and backup dates. No data was installed.',
      )
      Deno.exitCode = 1
    }
  }
}
