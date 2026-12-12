// Run deno run -A bin/yak-sh-npm.ts after publishing a CLI release to JSR.
// npm pack includes the executable and its release config. Deno comes from
// npm for the user's platform, and loads the same CLI as the JSR installer.
import { pinned, released } from '../packages/cli/release.ts'

let version = pinned['@yaks/cli']
let dir = await Deno.makeTempDir()
try {
  await Deno.writeTextFile(
    dir + '/package.json',
    JSON.stringify({
      name: '@yaks/yak',
      version,
      license: 'Apache-2.0',
      bin: { yak: 'yak.mjs' },
      dependencies: { '@effect-native/libsqlite': '3.51.0', deno: '^2.9.0' },
    }),
  )
  await Deno.writeTextFile(
    dir + '/deno.json',
    JSON.stringify({ ...released, nodeModulesDir: 'none' }),
  )
  await Deno.writeTextFile(
    dir + '/yak.mjs',
    `#!/usr/bin/env node
process.env.YAK_SQLITE_PATH ??= (await import('@effect-native/libsqlite')).pathToLibSqlite
process.argv.splice(2, 0, 'run', '-A', '--quiet', '--no-lock',
  '--config', import.meta.dirname + '/deno.json', 'jsr:@yaks/cli@${version}/yak')
await import('deno/bin.cjs')
`,
    { mode: 0o755 },
  )
  let result = await new Deno.Command('npm', {
    cwd: dir,
    args: ['pack', '--silent', '--ignore-scripts'],
  }).output()
  if (!result.success) throw new Error(new TextDecoder().decode(result.stderr))
  let file = new TextDecoder().decode(result.stdout).trim()
  await Deno.copyFile(
    dir + '/' + file,
    new URL('../apps/yak-sh/yak.tar.gz', import.meta.url),
  )
} finally {
  await Deno.remove(dir, { recursive: true })
}
