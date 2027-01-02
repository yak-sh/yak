// Publish the iOS shell's JavaScript (native/) to the phones that run it, when
// it changed:
//
//   node bin/native-update.ts            every variant
//   node bin/native-update.ts checks     one of them
//
// .github/workflows/native-update.yml runs it on each landing that could reach
// the shell. The shell is bundled once, since its variants differ only in
// their config, and Metro names a bundle by a hash of its JavaScript. Each
// update is stamped with that name (app.config.ts `YAKS_BUNDLE`), and Expo
// says it back in the manifest it serves a phone. So a landing that left the
// bundle as it was publishes nothing, and no list says which packages the
// shell is made of.
//
// It needs native/'s packages (`npm ci`) and an Expo sign-in, or `EXPO_TOKEN`.
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { type Key, variantOf, VARIANTS } from '../native/variants.ts'

/** Where one update goes: a variant's channel, for its own builds or, with
 * `go`, for Expo Go. */
export type Target = { key: string; channel: string; go: boolean }

/// targets('checks').map((t) => [t.channel, t.go]) -> [['checks', false], ['checks', true]]
/** The updates of the variant named `key`, or of every variant. */
export let targets = (key?: string): Target[] =>
  (key ? [key] : Object.keys(VARIANTS) as Key[]).flatMap((k) => {
    let { key, channel } = variantOf(k)
    return [false, true].map((go) => ({ key, channel, go }))
  })

/// bundleIn({ fileMetadata: { ios: { bundle: '_expo/static/js/ios/index-b837c2.hbc' } } }) -> 'index-b837c2'
/** The name of the bundle an export made, from its metadata.json. */
export let bundleIn = (
  made: { fileMetadata: { ios: { bundle: string } } },
): string =>
  made.fileMetadata.ios.bundle.replace(/^.*\//, '').replace(/\.\w+$/, '')

/// servedIn('--b\r\n\r\n{"launchAsset":{},"extra":{"expoClient":{"extra":{"bundle":"index-b8"}}}}\r\n--b--') -> 'index-b8'
/// servedIn('--b\r\n\r\n{"launchAsset":{},"extra":{}}\r\n--b--') -> undefined
/// servedIn('') -> undefined
/** The bundle named by the manifest in Expo's multipart answer to a phone;
 * none where it serves no update, or one published without the stamp. */
export let servedIn = (answer: string): string | undefined =>
  answer.split('\r\n').filter((l) => l.startsWith('{')).map((l) =>
    JSON.parse(l)
  ).find((part) => part.launchAsset)?.extra?.expoClient?.extra?.bundle

/** What publishing asks of Expo. */
export type Doors = {
  /** the bundle a phone at `to` is served now */
  served: (to: Target) => Promise<string | undefined>
  publish: (to: Target, bundle: string) => Promise<unknown>
}

/** Publishes `bundle` to each of `to` that serves another, and answers those.
 * One that fails keeps none of the others from theirs; it throws at the end. */
export let update = async (
  { served, publish }: Doors,
  bundle: string,
  to: Target[],
): Promise<Target[]> => {
  let sent: Target[] = [], failed: unknown[] = []
  for (let target of to) {
    try {
      if (await served(target) == bundle) continue
      await publish(target, bundle)
      sent.push(target)
    } catch (e) {
      failed.push(e)
    }
  }
  if (failed.length) {
    throw new AggregateError(failed, failed.map(String).join('\n'))
  }
  return sent
}

// What follows touches the checkout and Expo.

let NATIVE = fileURLToPath(new URL('../native/', import.meta.url))
let EAS = 'eas-cli@28.5.0'

let run = (
  command: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<string> =>
  new Promise((done, fail) => {
    let child = spawn(command, args, {
      cwd: NATIVE,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = '', err = ''
    child.stdout.on('data', (d) => out += d)
    child.stderr.on('data', (d) => err += d)
    child.on('error', fail)
    child.on('close', (code) =>
      code == 0
        ? done(out)
        : fail(Error(`${command} ${args[0]} exited ${code}: ${err}${out}`)))
  })

// Expo is asked three times before a landing's publish counts as failed.
let asked = async <T>(ask: () => Promise<T>, left = 2): Promise<T> => {
  try {
    return await ask()
  } catch (e) {
    if (!left) throw e
    console.error(`Asking Expo again: ${e}`)
    await pause(10_000)
    return asked(ask, left - 1)
  }
}

let envOf = ({ key, go }: Target) => ({
  YAKS_VARIANT: key,
  YAKS_EXPO_GO: go ? '1' : '',
})

let expo = (message: string): Doors => ({
  served: async (to) => {
    let { runtimeVersion } = JSON.parse(
      await run('npx', [
        'expo-updates',
        'runtimeversion:resolve',
        '--platform',
        'ios',
      ], envOf(to)),
    )
    let { expo } = JSON.parse(await readFile(join(NATIVE, 'app.json'), 'utf8'))
    let bundle = await asked(async () => {
      let res = await fetch(expo.updates.url, {
        headers: {
          accept: 'multipart/mixed',
          'expo-protocol-version': '1',
          'expo-platform': 'ios',
          'expo-channel-name': to.channel,
          'expo-runtime-version': runtimeVersion,
        },
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) throw Error(`Expo's manifest answered ${res.status}`)
      return servedIn(await res.text())
    })
    console.log(`${to.channel} for ${runtimeVersion} serves ${bundle}`)
    return bundle
  },
  publish: (to, bundle) =>
    asked(() =>
      run('npx', [
        '--yes',
        EAS,
        'update',
        '--channel',
        to.channel,
        '--platform',
        'ios',
        '--environment',
        'preview',
        '--skip-bundler',
        '--input-dir',
        'dist',
        '--message',
        message,
        '--non-interactive',
      ], { ...envOf(to), YAKS_BUNDLE: bundle })
    ),
})

if (import.meta.main) {
  let to = targets(process.argv[2])
  await run('npx', ['expo', 'export', '--platform', 'ios'])
  let bundle = bundleIn(
    JSON.parse(await readFile(join(NATIVE, 'dist/metadata.json'), 'utf8')),
  )
  console.log(`This checkout makes ${bundle}`)
  let message = (await run('git', ['log', '-1', '--format=%s'])).trim()
  let sent = await update(expo(message), bundle, to)
  for (let { channel, go } of sent) {
    console.log(`Published to ${channel}${go ? ' for Expo Go' : ''}`)
  }
  if (!sent.length) console.log('Every phone is already served it')
}
