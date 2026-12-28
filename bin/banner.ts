#!/usr/bin/env -S deno run -A
// A banner picture from the home page's scene (packages/site/home/banner.tsx):
//
//   deno run -A bin/banner.ts x x-words x-night --to ~/shared/x-banner
//   deno run -A bin/banner.ts --guides youtube     # with what the site covers
//   deno run -A bin/banner.ts                      # the names there are
//
// Each is written as <to>/<name>.png, or .jpg when the PNG is over the site's
// limit. The page is drawn in Cloudflare's browser (`yak admin browse
// --mockup`) and scaled down with ImageMagick; nothing else runs here.
import { banner, scaleOf } from '../packages/site/home/banner.tsx'
import { BANNERS } from '../packages/site/home/banners.ts'

let args = [...Deno.args], names: string[] = [], to = '.scratch/banner'
let guides = false
while (args.length) {
  let a = args.shift()!
  if (a == '--to') to = args.shift()!
  else if (a == '--guides') guides = true
  else names.push(a)
}
if (!names.length) {
  console.log(Object.keys(BANNERS).join('\n'))
  Deno.exit(0)
}
to = to.replace(/^~(?=\/)/, Deno.env.get('HOME')!)

let site = new URL('../packages/site/', import.meta.url)
let FILES: [string, URL][] = [
  ['linen.css', new URL('../ui/linen.css', site)],
  ['nunito.css', new URL('nunito.css', site)],
  ['sky.css', new URL('home/sky.css', site)],
  ['sky.js', new URL('home/sky.js', site)],
  ['yak.webp', new URL('static/mascot/idle-rest-128-3x.webp', site)],
  ...['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese'].map(
    (n): [string, URL] => [
      `nunito-${n}.woff2`,
      new URL(`static/nunito-${n}.woff2`, site),
    ],
  ),
]

let run = async (cmd: string, args: string[]) => {
  let { code, stdout, stderr } = await new Deno.Command(cmd, { args }).output()
  let said = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr)
  if (code) throw new Error(`${cmd} ${args.join(' ')}\n${said}`)
  return said
}

await Deno.mkdir(to, { recursive: true })
for (let name of names) {
  let b = BANNERS[name]
  if (!b) throw new Error(`No banner named ${name}: ${Object.keys(BANNERS)}`)
  let scale = scaleOf(b.size), [w, h] = b.size
  let dir = await Deno.makeTempDir({ prefix: 'banner-' })
  try {
    await Deno.mkdir(`${dir}/page`)
    await Deno.writeTextFile(
      `${dir}/page/index.html`,
      banner(b, { scale, guides }),
    )
    for (let [file, from] of FILES) {
      await Deno.copyFile(from, `${dir}/page/${file}`)
    }
    await run('yak', [
      'admin',
      'browse',
      'index.html',
      '--mockup',
      `${dir}/page`,
      '--width',
      String(w * scale),
      '--height',
      String(h * scale),
      '--touch=false',
      '--wait',
      '2500',
      '--to',
      `${dir}/shot`,
      ...b.night ? ['--dark'] : [],
    ])
    let out = `${to}/${name}${guides ? '-guides' : ''}`
    await run('magick', [
      `${dir}/shot/end.png`,
      '-filter',
      'Lanczos',
      '-resize',
      `${w}x${h}!`,
      '-strip',
      `${out}.png`,
    ])
    let file = `${out}.png`
    if (b.bytes && (await Deno.stat(file)).size > b.bytes) {
      await run('magick', [file, '-quality', '93', `${out}.jpg`])
      await Deno.remove(file)
      file = `${out}.jpg`
    }
    console.log(`${file} ${w}x${h} ${(await Deno.stat(file)).size} bytes`)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}
