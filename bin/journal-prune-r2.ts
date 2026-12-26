// T-11489. Upload an already verified redacted archive to the private backup
// bucket, outside the rotating snapshots, then download-verify its SHA-256.
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { vaultOf } from '../packages/cli/vault.ts'
import { reveal } from '@yaks/secrets'
import { verify } from './journal-prune-export.ts'

let sha256 = async (bytes: ReadableStream<Uint8Array>) => {
  let hash = createHash('sha256'), size = 0
  for await (let chunk of bytes) {
    hash.update(chunk)
    size += chunk.length
  }
  return { size, sha256: hash.digest('hex') }
}

let archive = async (path: string) => {
  let zstd = new Deno.Command('zstd', {
    args: ['-dc', '--', path],
    stdout: 'piped',
    stderr: 'null',
  }).spawn()
  let lines = createInterface({
    input: Readable.from(zstd.stdout),
    crlfDelay: Infinity,
  })
  try {
    let body = await verify(lines)
    if (!(await zstd.status).success) {
      throw new Error('archive decompression failed')
    }
    return body
  } catch (error) {
    try {
      zstd.kill('SIGTERM')
    } catch { /* Already exited. */ }
    await zstd.status
    throw error
  } finally {
    lines.close()
  }
}

let envOf = async () => {
  let vault = vaultOf(`${Deno.env.get('HOME')}/.yak/yak.db`)
  let key = async (name: string) => {
    let value = await reveal(vault, `YAK_BACKUP_R2_${name}`)
    if (!value) throw new Error('authorized R2 credential is unavailable')
    return value
  }
  return {
    RCLONE_CONFIG: '/dev/null',
    RCLONE_CONFIG_R2_TYPE: 's3',
    RCLONE_CONFIG_R2_PROVIDER: 'Cloudflare',
    RCLONE_CONFIG_R2_ENDPOINT:
      'https://0f9613dfd3f0451df0bd0f12a1372ea3.r2.cloudflarestorage.com',
    RCLONE_CONFIG_R2_NO_CHECK_BUCKET: 'true',
    RCLONE_CONFIG_R2_CHUNK_SIZE: '64M',
    RCLONE_CONFIG_R2_ACCESS_KEY_ID: await key('ACCESS_KEY_ID'),
    RCLONE_CONFIG_R2_SECRET_ACCESS_KEY: await key('SECRET_ACCESS_KEY'),
  }
}

if (import.meta.main) {
  let [mode, path, ...rest] = Deno.args
  if (!['check', 'put'].includes(mode) || !path || rest.length) {
    throw new Error(
      'usage: journal-prune-r2.ts check|put <redacted .ndjson.zst>',
    )
  }
  // Do not allow a relative option-like path to be interpreted by rclone.
  path = await Deno.realPath(path)
  let verified = await archive(path)
  let local = await sha256((await Deno.open(path)).readable)
  if (mode == 'check') {
    console.log(JSON.stringify({ ...verified, ...local }))
  } else {
    let remote =
      `r2:yak-graph-backups/journal-prune/T-11489/${local.sha256}.ndjson.zst`
    let env = await envOf()
    let rclone = (args: string[]) =>
      new Deno.Command('rclone', {
        args,
        env,
        stdout: 'piped',
        stderr: 'null',
      }).spawn()
    let put = rclone(['copyto', '--immutable', '--', path, remote])
    await put.stdout.cancel()
    if (!(await put.status).success) throw new Error('R2 upload failed')
    let get = rclone(['cat', '--', remote])
    let back = await sha256(get.stdout)
    if (
      !(await get.status).success || back.size != local.size ||
      back.sha256 != local.sha256
    ) {
      throw new Error('R2 readback did not match')
    }
    console.log(JSON.stringify({ remote, ...verified, ...back }))
  }
}
