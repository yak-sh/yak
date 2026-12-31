// Send the iOS shell (native/) to TestFlight when its native side changed:
//
//   deno run -A bin/testflight.ts [variant]           build if needed, and send
//   deno run -A bin/testflight.ts [variant] --sign    make the signing files only
//   deno run -A bin/testflight.ts [variant] --phone   build for registered phones
//
// `--phone` needs no app in App Store Connect: it registers with Apple each
// phone registered on Expo, builds for those alone, and prints an install link.
//
// EAS builds it, on the Expo account this box is signed in to. Apple is called
// through yaks.app (`platform_connection_request`), which signs each call, so
// the App Store Connect key is never here. A build whose fingerprint EAS has
// already built is not built again, and one Apple already took is not sent
// again, so running it twice does nothing the second time.
//
// The signing key is made here, once, and kept in the box's vault as
// `APPLE_DISTRIBUTION_KEY`; the certificate and profile come from Apple.
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmod, mkdir, open, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { type Key, variantOf } from '../native/variants.ts'

type Row = {
  id: string
  // deno-lint-ignore no-explicit-any
  attributes: Record<string, any>
}
/** One call to App Store Connect, answering the `data` it holds. */
export type Apple = <T = Row[]>(
  method: string,
  path: string,
  data?: Record<string, unknown>,
) => Promise<T>

let ref = (type: string, id: string) => ({ data: { type, id } })

/** A phone, as Expo lists the ones registered with it. */
export type Phone = { identifier: string; name?: string; createdAt: string }

/** The certificate and profile a build of `bundle` is signed with, each made
 * where Apple has none that works with `key`: for the app store, or for
 * `phones` alone where they are given. */
export let signingFor = async (
  apple: Apple,
  { bundle, name, key, csr, phones }: {
    bundle: string
    name: string
    phones?: Phone[]
    /** whether a certificate, in base64 DER, is for the key kept here */
    key: (certificate: string) => boolean
    csr: () => Promise<string>
  },
): Promise<{ certificate: string; profile: string }> => {
  let ids = await apple(
    'GET',
    `/bundleIds?filter[identifier]=${bundle}&limit=200`,
  )
  // Apple's filter also answers identifiers that only begin with it.
  let id = ids.find((b) => b.attributes.identifier == bundle) ??
    await apple<Row>('POST', '/bundleIds', {
      type: 'bundleIds',
      attributes: {
        identifier: bundle,
        // Apple takes only letters, digits and spaces here.
        name: name.replace(/[^A-Za-z0-9]+/g, ' ').trim(),
        platform: 'IOS',
      },
    })
  let can = await apple('GET', `/bundleIds/${id.id}/bundleIdCapabilities`)
  if (!can.some((c) => c.attributes.capabilityType == 'PUSH_NOTIFICATIONS')) {
    await apple('POST', '/bundleIdCapabilities', {
      type: 'bundleIdCapabilities',
      attributes: { capabilityType: 'PUSH_NOTIFICATIONS' },
      relationships: { bundleId: ref('bundleIds', id.id) },
    })
  }
  let made = await apple('GET', '/certificates?limit=200')
  let certificate =
    made.find((c) =>
      /DISTRIBUTION$/.test(c.attributes.certificateType) &&
      Date.parse(c.attributes.expirationDate) > Date.now() &&
      key(c.attributes.certificateContent)
    ) ?? await apple<Row>('POST', '/certificates', {
      type: 'certificates',
      attributes: { certificateType: 'DISTRIBUTION', csrContent: await csr() },
    })
  let devices: string[] = []
  if (phones) {
    let known = await apple('GET', '/devices?limit=200')
    for (let { identifier, name } of phones) {
      let device = known.find((d) =>
        d.attributes.udid.toLowerCase() == identifier.toLowerCase()
      ) ?? await apple<Row>('POST', '/devices', {
        type: 'devices',
        attributes: {
          name: name || 'iPhone',
          platform: 'IOS',
          udid: identifier,
        },
      })
      devices.push(device.id)
    }
  }
  let profileType = phones ? 'IOS_APP_ADHOC' : 'IOS_APP_STORE'
  // A profile lists its phones for good, so its name says which they are.
  let title = [bundle, certificate.id, ...devices.sort()].join(' ')
  let profiles = await apple('GET', '/profiles?limit=200')
  let profile = profiles.find((p) =>
    p.attributes.profileType == profileType &&
    p.attributes.name.replace(/ \d+$/, '') == title &&
    p.attributes.profileState == 'ACTIVE' &&
    Date.parse(p.attributes.expirationDate) > Date.now()
  ) ?? await apple<Row>('POST', '/profiles', {
    type: 'profiles',
    attributes: {
      name: `${title} ${Date.now()}`,
      profileType,
    },
    relationships: {
      bundleId: ref('bundleIds', id.id),
      certificates: { data: [{ type: 'certificates', id: certificate.id }] },
      ...phones
        ? { devices: { data: devices.map((id) => ({ type: 'devices', id })) } }
        : {},
    },
  })
  return {
    certificate: certificate.attributes.certificateContent,
    profile: profile.attributes.profileContent,
  }
}

/** One part of a file, as Apple says to put it. */
export type Part = {
  method: string
  url: string
  offset: number
  length: number
  requestHeaders?: { name: string; value: string }[]
}

/** Send a build to TestFlight, unless Apple already took that build number.
 * Answers whether it was sent. */
export let sending = async (
  apple: Apple,
  { app, version, number, size, put }: {
    app: string
    version: string
    number: string
    size: number
    put: (part: Part) => Promise<void>
  },
): Promise<string | undefined> => {
  let had = await apple('GET', `/apps/${app}/buildUploads?limit=200`)
  if (
    had.some(({ attributes: a }) =>
      a.cfBundleVersion == number &&
      a.cfBundleShortVersionString == version &&
      ['PROCESSING', 'COMPLETE'].includes(a.state?.state)
    )
  ) return undefined
  let upload = await apple<Row>('POST', '/buildUploads', {
    type: 'buildUploads',
    attributes: {
      cfBundleShortVersionString: version,
      cfBundleVersion: number,
      platform: 'IOS',
    },
    relationships: { app: ref('apps', app) },
  })
  let file = await apple<Row>('POST', '/buildUploadFiles', {
    type: 'buildUploadFiles',
    attributes: {
      assetType: 'ASSET',
      fileName: 'app.ipa',
      fileSize: size,
      uti: 'com.apple.ipa',
    },
    relationships: { buildUpload: ref('buildUploads', upload.id) },
  })
  for (let part of file.attributes.uploadOperations as Part[]) await put(part)
  await apple('PATCH', `/buildUploadFiles/${file.id}`, {
    type: 'buildUploadFiles',
    id: file.id,
    attributes: { uploaded: true },
  })
  return upload.id
}

/** Let the account holder install every build of `app` from TestFlight: an
 * internal group that takes each build, with them in it, made where missing. */
export let testing = async (apple: Apple, app: string): Promise<void> => {
  let groups = await apple('GET', `/apps/${app}/betaGroups?limit=200`)
  let group =
    groups.find(({ attributes: a }) =>
      a.isInternalGroup && a.hasAccessToAllBuilds
    ) ?? await apple<Row>('POST', '/betaGroups', {
      type: 'betaGroups',
      attributes: {
        name: 'Team',
        isInternalGroup: true,
        hasAccessToAllBuilds: true,
      },
      relationships: { app: ref('apps', app) },
    })
  let users = await apple('GET', '/users?limit=200')
  let holder = users.find((u) => u.attributes.roles.includes('ACCOUNT_HOLDER'))
  if (!holder) throw Error('App Store Connect names no account holder')
  let { username, firstName, lastName } = holder.attributes
  let testers = await apple(
    'GET',
    `/betaGroups/${group.id}/betaTesters?limit=200`,
  )
  if (
    testers.some((t) =>
      t.attributes.email?.toLowerCase() == username.toLowerCase()
    )
  ) return
  await apple('POST', '/betaTesters', {
    type: 'betaTesters',
    attributes: { email: username, firstName, lastName },
    relationships: {
      betaGroups: { data: [{ type: 'betaGroups', id: group.id }] },
    },
  })
}

// What follows touches the box, EAS and Apple.

let NATIVE = new URL('../native/', import.meta.url).pathname
let KEY = 'APPLE_DISTRIBUTION_KEY'

let run = (
  command: string,
  args: string[],
  { input, env, show }: {
    input?: string
    env?: Record<string, string>
    show?: boolean
  } = {},
): Promise<string> =>
  new Promise((done, fail) => {
    let child = spawn(command, args, {
      cwd: NATIVE,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', show ? 'inherit' : 'pipe'],
    })
    let out = '', err = ''
    child.stdout!.on('data', (d) => out += d)
    child.stderr?.on('data', (d) => err += d)
    child.on('error', fail)
    child.on('close', (code) =>
      code == 0
        ? done(out)
        : fail(Error(`${command} ${args[0]} exited ${code}: ${err || out}`)))
    child.stdin!.end(input)
  })

let apple: Apple = async (method, path, data) => {
  let said = JSON.parse(
    await run('yak', [
      'command',
      'platform_connection_request',
      '--binding',
      'APP_STORE_CONNECT',
      '--url',
      `https://api.appstoreconnect.apple.com/v1${path}`,
      '--method',
      method,
      ...data ? ['--body', '-'] : [],
      '--as',
      'admin',
      '--json',
    ], data && { input: JSON.stringify({ data }) }),
  )
  let answer = answerIn(said)
  if (!answer) throw Error(`No answer from App Store Connect to ${path}`)
  if (answer.status >= 300) {
    throw Error(`App Store Connect: ${method} ${path}: ${answer.body}`)
  }
  return answer.body ? JSON.parse(answer.body).data : undefined
}

// The service's answer among what the tool says.
let answerIn = (
  said: unknown,
): { status: number; body: string } | undefined => {
  if (!said || typeof said != 'object') return undefined
  let o = said as { status?: unknown; body?: unknown }
  if (typeof o.status == 'number' && typeof o.body == 'string') {
    return o as { status: number; body: string }
  }
  for (let v of Object.values(said)) {
    let found = answerIn(v)
    if (found) return found
  }
}

let signingKey = async () => {
  let { fileVault } = await import('@yaks/cli/vault')
  let { reveal } = await import('@yaks/secrets')
  let kept = () =>
    reveal(fileVault(join(homedir(), '.yak/secrets')), KEY, {
      env: () => undefined,
    })
  let held = await kept()
  if (held) return held
  let pem = await run('openssl', ['genrsa', '2048'])
  await run('yak', ['graph', 'apply', '--bundles', '-'], {
    input: JSON.stringify([{
      secret: { name: KEY, value: pem },
      doc: {
        title: 'Apple distribution signing key',
        body: 'Signs the iOS shell for TestFlight (bin/testflight.ts). ' +
          'If it is lost, the script makes another, with a new certificate.',
      },
    }]),
  })
  if (await kept() != pem) throw Error(`The vault did not keep ${KEY}`)
  return pem
}

// The files `eas build` reads (`credentialsSource: local`), git-ignored.
let sign = async (
  variant: { bundle: string; name: string },
  phones?: Phone[],
) => {
  let pem = await signingKey()
  let certs = join(NATIVE, 'certs')
  await mkdir(certs, { recursive: true, mode: 0o700 })
  await chmod(certs, 0o700)
  let at = (name: string) => join(certs, name)
  let keep = (path: string, bytes: string | Uint8Array) =>
    writeFile(path, bytes, { mode: 0o600 })
  let privateKey = createPrivateKey(pem)
  let { certificate, profile } = await signingFor(apple, {
    ...variant,
    phones,
    key: (der) =>
      new X509Certificate(Buffer.from(der, 'base64'))
        .checkPrivateKey(privateKey),
    csr: () =>
      run('openssl', [
        'req',
        '-new',
        '-key',
        '/dev/stdin',
        '-subj',
        '/CN=Yak Shaving LLC',
      ], { input: pem }),
  })
  await keep(at('app.mobileprovision'), Buffer.from(profile, 'base64'))
  let password = crypto.randomUUID()
  await run('openssl', [
    'pkcs12',
    '-export',
    '-out',
    at('dist.p12'),
    '-passout',
    'env:P12_PASSWORD',
    // The ciphers EAS and macOS's keychain read.
    '-certpbe',
    'PBE-SHA1-3DES',
    '-keypbe',
    'PBE-SHA1-3DES',
    '-macalg',
    'sha1',
  ], {
    input: pem + new X509Certificate(Buffer.from(certificate, 'base64')),
    env: { P12_PASSWORD: password },
  })
  await chmod(at('dist.p12'), 0o600)
  await keep(
    join(NATIVE, 'credentials.json'),
    JSON.stringify({
      ios: {
        provisioningProfilePath: 'certs/app.mobileprovision',
        distributionCertificate: { path: 'certs/dist.p12', password },
      },
    }),
  )
}

type Build = {
  id: string
  createdAt: string
  appVersion: string
  appBuildVersion: string
  artifacts: { applicationArchiveUrl?: string; buildUrl?: string }
}

// The Apple team the App Store Connect key belongs to.
let TEAM = 'C6W2GQLJYP'

// EAS and Expo, run for one variant.
let easFor = (key: Key) => {
  let env = { YAKS_VARIANT: key, YAKS_EXPO_GO: '' }
  let eas = <T = Build[]>(args: string[], show = false): Promise<T> =>
    run('npx', ['--yes', 'eas-cli', ...args, '--json', '--non-interactive'], {
      env,
      show,
    }).then(JSON.parse)
  return {
    eas,
    /** The newest finished build of `profile` with today's native side. */
    built: async (profile: string): Promise<Build | undefined> => {
      let { runtimeVersion } = JSON.parse(
        await run('npx', [
          'expo-updates',
          'runtimeversion:resolve',
          '--platform',
          'ios',
        ], { env }),
      )
      let [build] = await eas([
        'build:list',
        '--platform',
        'ios',
        '--status',
        'finished',
        '--build-profile',
        profile,
        '--runtime-version',
        runtimeVersion,
        '--limit',
        '1',
      ])
      return build
    },
    build: async (profile: string): Promise<Build> => {
      console.log(`Building ${profile}`)
      let [build] = await eas(
        ['build', '--platform', 'ios', '--profile', profile, '--wait'],
        true,
      )
      return build
    },
  }
}

// A build for the phones registered on Expo, and the link that installs it.
let install = async (key: Key) => {
  let { eas, built, build: make } = easFor(key)
  let phones = await eas<Phone[]>(['device:list', '--apple-team-id', TEAM])
  if (!phones.length) throw Error('No phone is registered on Expo yet')
  let profile = `${key}-phone`
  let build = await built(profile)
  // A build runs only on the phones registered before it was made.
  if (!build || phones.some((p) => p.createdAt > build!.createdAt)) {
    await sign(variantOf(key), phones)
    build = await make(profile)
  }
  console.log(
    `Install it from https://expo.dev/accounts/justyaks/projects/yaks-app/builds/${build.id}`,
  )
}

let release = async (key: Key, signOnly: boolean) => {
  let variant = variantOf(key)
  if (signOnly) {
    await sign(variant)
    return console.log('The signing files are in native/certs.')
  }
  // Asked before building, so a build is never made with nowhere to go.
  let apps = await apple('GET', `/apps?filter[bundleId]=${variant.bundle}`)
  let app = apps.find((a) => a.attributes.bundleId == variant.bundle)
  if (!app) {
    throw Error(`App Store Connect has no app for ${variant.bundle} yet`)
  }
  await testing(apple, app.id)
  let { built, build: make } = easFor(key)
  let build = await built(key)
  if (!build) {
    await sign(variant)
    build = await make(key)
  }
  let from = build.artifacts.applicationArchiveUrl ?? build.artifacts.buildUrl
  let res = await fetch(from!)
  if (!res.ok || !res.body) throw Error(`EAS answered ${res.status}`)
  let path = join(NATIVE, 'dist', `${build.id}.ipa`)
  await mkdir(join(NATIVE, 'dist'), { recursive: true })
  await writeFile(path, res.body)
  let ipa = await open(path)
  try {
    let sent = await sending(apple, {
      app: app.id,
      version: build.appVersion,
      number: build.appBuildVersion,
      size: (await stat(path)).size,
      put: async ({ method, url, offset, length, requestHeaders = [] }) => {
        let bytes = new Uint8Array(length)
        await ipa.read(bytes, 0, length, offset)
        let res = await fetch(url, {
          method,
          headers: requestHeaders.map((h): [string, string] => [
            h.name,
            h.value,
          ]),
          body: bytes,
        })
        await res.body?.cancel()
        if (!res.ok) throw Error(`Apple's upload answered ${res.status}`)
      },
    })
    let name = `${build.appVersion} (${build.appBuildVersion})`
    console.log(
      sent
        ? `Sent ${name} to TestFlight as upload ${sent}.`
        : `TestFlight already has ${name}; the native side has not changed.`,
    )
  } finally {
    await ipa.close()
  }
}

if (import.meta.main) {
  let args = process.argv.slice(2)
  let key = args.find((a) => !a.startsWith('--')) ?? 'yaks-app'
  if (args.includes('--phone')) await install(key as Key)
  else await release(key as Key, args.includes('--sign'))
}
