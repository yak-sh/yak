import { equal, test, throws } from '@yaks/testing'
import { strToU8, zipSync } from 'fflate'
import { extensionFiles } from './machine-extension.ts'

let files = async (tree: Record<string, string>) =>
  (await extensionFiles(
    zipSync(
      Object.fromEntries(
        Object.entries(tree).map(([path, text], i) => [
          path,
          [strToU8(text), { level: i % 2 ? 0 : 6 }],
        ]),
      ),
    ),
  )).map(({ path, data }) => [path, new TextDecoder().decode(data)])

test('an extension unpacks from the folder holding its manifest', async () => {
  let manifest = '{"manifest_version":3}'
  equal(
    await files({
      'build/manifest.json': manifest,
      'build/ui/panel.html': '<p>panel',
      'notes.txt': 'outside',
    }),
    [['manifest.json', manifest], ['ui/panel.html', '<p>panel']],
  )
  equal(await files({ 'manifest.json': manifest, 'a.js': 'a' }), [
    ['manifest.json', manifest],
    ['a.js', 'a'],
  ])
})

test('a ZIP without a manifest, or with a path outside it, is refused', async () => {
  await throws(() => files({ 'a.js': 'a' }), 'not a usable ZIP')
  await throws(
    () => files({ 'manifest.json': '{}', '../escape.js': 'x' }),
    'not a usable ZIP',
  )
  await throws(() => extensionFiles(strToU8('not a zip')), 'not a usable ZIP')
})
