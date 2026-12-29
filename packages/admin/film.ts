// `yak admin film`: a page of yaks.app filmed as a test account, in Chromium in
// a container on another host, and encoded here. The browser is a transient
// low-priority unit that ends with the command, driven over ssh through its
// DevTools pipe, so nothing listens and no sign-in is kept there.
import * as fs from '@yaks/file/io'
import { command } from '@yaks/process/command'
import type { CliCommand } from '@yaks/cli/host'
import { checking } from '@yaks/browser/checking'
import { film, type Script, type Send } from '@yaks/browser/film'
import { COOKIE } from '@yaks/platform/cookie'
import { account } from './account.ts'
import { zone } from './api.ts'
import { Refused } from './refusal.ts'

let CHROMIUM = [
  '/usr/bin/chromium',
  '--headless',
  '--remote-debugging-pipe',
  '--user-data-dir=/tmp/profile',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-dev-shm-usage',
  '--hide-scrollbars',
  '--ignore-gpu-blocklist',
].join(' ')

let gpu = '--enable-gpu --use-angle=vulkan --ozone-platform=headless'
let cpu = '--use-angle=swiftshader --enable-unsafe-swiftshader'

/** Split a stream on NUL, as the DevTools pipe ends each message. */
let messages = async function* (source: ReadableStream<Uint8Array>) {
  let parts: string[] = []
  let decode = new TextDecoder()
  for await (let chunk of source) {
    let texts = decode.decode(chunk, { stream: true }).split('\0')
    parts.push(texts.shift()!)
    for (let text of texts) {
      yield parts.join('')
      parts = [text]
    }
  }
}

let browser = (machine: string) => {
  let [host, container] = machine.split('/')
  if (!/^[\w.-]+$/.test(host) || !/^\d+$/.test(container ?? '')) {
    throw new Refused('Name the machine as <ssh host>/<container id>')
  }
  let hardware = host == 'pve' && container == '117'
  let backend = hardware
    ? `if [[ -r /dev/dri/renderD128 && -w /dev/dri/renderD128 ]]; then set -- ${gpu}; else set -- ${cpu}; fi; `
    : `set -- ${cpu}; `
  let unit = `yak-film-${crypto.randomUUID().slice(0, 8)}`
  let run = 'systemd-run --quiet --pipe --wait --collect ' +
    `--unit=${unit} -p DynamicUser=yes -p PrivateTmp=yes -p Nice=15 ` +
    '-p MemoryMax=3G -p RuntimeMaxSec=6h -E HOME=/tmp ' +
    (hardware ? '-p SupplementaryGroups=render ' : '') +
    `bash -c '${backend}exec ${CHROMIUM} "$@" about:blank 3<&0 4>&1 1>/dev/null 2>/dev/null'`
  let ssh = (line: string) => ({
    args: ['-o', 'BatchMode=yes', host, `pct exec ${container} -- ${line}`],
  })
  let child = command('ssh', {
    ...ssh(run),
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'inherit',
  }).spawn()
  let writer = child.stdin.getWriter()
  type Wait = { ok: (v: unknown) => void; no: (e: Error) => void }
  let waits = new Map<number, Wait>(), ids = 0, gone = false
  let heard: (message: { method: string; params: unknown }) => void = () => {}
  let reading = (async () => {
    for await (let text of messages(child.stdout)) {
      let m = JSON.parse(text)
      if (!m.id) heard(m)
      else if (m.error) waits.get(m.id)?.no(new Error(m.error.message))
      else waits.get(m.id)?.ok(m.result)
      waits.delete(m.id)
    }
  })().catch(() => {}).finally(() => {
    gone = true
    for (let w of waits.values()) w.no(new Error('The browser went away'))
  })
  let send = (method: string, params = {}, sessionId?: string) =>
    // deno-lint-ignore no-explicit-any
    new Promise<any>((ok, no) => {
      if (gone) return no(new Error('The browser went away'))
      let id = ++ids
      waits.set(id, { ok, no })
      let line = JSON.stringify({ id, method, params, sessionId }) + '\0'
      writer.write(new TextEncoder().encode(line)).catch(no)
    })
  return {
    page: async (): Promise<Send> => {
      let { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
      })
      let { sessionId } = await send('Target.attachToTarget', {
        targetId,
        flatten: true,
      })
      return (method, params) => send(method, params, sessionId)
    },
    heard: (fn: typeof heard) => heard = fn,
    close: async () => {
      await writer.close().catch(() => {})
      await command('ssh', ssh(`systemctl stop ${unit}`)).output()
      await reading
    },
  }
}

let ffmpeg = async (...args: string[]) => {
  let out = await command('ffmpeg', {
    args: ['-hide_banner', '-loglevel', 'error', '-y', ...args],
  }).output()
  if (!out.success) throw new Error(new TextDecoder().decode(out.stderr))
}

let encoder = (to: string, rate: number) => {
  let child = command('ffmpeg', {
    args: [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(rate)],
      ...['-i', '-', '-threads', '2', '-c:v', 'libx264', '-crf', '16'],
      ...['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709'],
      ...['-color_trc', 'bt709', to],
    ],
    stdin: 'piped',
    stdout: 'null',
    stderr: 'inherit',
  }).spawn()
  let writer = child.stdin.getWriter()
  return {
    write: (jpeg: Uint8Array<ArrayBuffer>) => writer.write(jpeg),
    done: async () => {
      await writer.close().catch(() => {})
      if (!(await child.status).success) throw new Error('ffmpeg failed')
    },
  }
}

let page = (url: string) => {
  let at = new URL(url, `https://${zone()}`)
  let ours = at.hostname == zone() || at.hostname.endsWith('.' + zone())
  if (at.protocol != 'https:' || !ours) {
    throw new Refused(`Name a page of ${zone()}: the film is made signed in`)
  }
  return checking(at.href)
}

export let filming = (): CliCommand['run'] => async (args, host) => {
  let url = page(String(args.url))
  let [width, height] = String(args.size ?? '1920x1080').split('x').map(Number)
  let seconds = Number(args.seconds ?? 20), rate = 60
  if (![width, height].every((n) => n > 0 && n % 2 == 0) || !(seconds > 0)) {
    throw new Refused('Give an even size such as 1920x1080, and a length')
  }
  let script: Script & { watch?: string } = args.script
    ? JSON.parse(await fs.readTextFile(String(args.script)))
    : {}
  let to = String(args.to ?? '.scratch/film.mp4')
  let scout = args.scout === true
  let at = await account(host)(String(args.as ?? 'checks'))
  let session = at.signedIn ? await at.signedIn() : at.session
  if (!session) throw new Refused(`${at.address} has no website session`)

  await fs.mkdir(scout ? to : to.replace(/[^/]*$/, '') || '.', {
    recursive: true,
  })
  let silent = to + '.silent.mp4', pcm = to + '.pcm'
  let video = scout ? null : encoder(silent, rate)
  let chromium = browser(String(args.machine ?? 'pve/117'))
  let began = Date.now()
  try {
    chromium.heard(({ method, params }) => {
      if (method == 'Runtime.exceptionThrown') {
        console.error('page error', JSON.stringify(params).slice(0, 400))
      }
    })
    let made = await film(await chromium.page(), {
      url,
      width,
      height,
      seconds,
      rate,
      every: scout ? rate : 1,
      script,
      watch: scout ? script.watch : undefined,
      cookies: [{
        name: COOKIE,
        value: session,
        domain: '.' + zone(),
        path: '/',
        secure: true,
        httpOnly: true,
      }],
    }, async (jpeg, frame, watched) => {
      if (video) {
        await video.write(jpeg)
        if (frame % rate == 0) {
          let spent = Math.round((Date.now() - began) / 1000)
          console.error(`${frame / rate} of ${seconds} s filmed in ${spent} s`)
        }
        return
      }
      let name = String(frame / rate).padStart(3, '0')
      await fs.writeFile(`${to}/${name}.jpg`, jpeg)
      console.log(name, watched ?? '')
    })
    if (video) {
      await video.done()
      if (made.sound) await fs.writeFile(pcm, made.sound)
      await ffmpeg(
        ...['-i', silent],
        ...made.sound
          ? ['-f', 's16le', '-ar', '48000', '-ac', '2', '-i', pcm]
          : [],
        ...['-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k'],
        ...['-movflags', '+faststart', to],
      )
    }
    console.log(
      `${to}: ${made.frames} frames, ${made.repeats} repeated, ${
        made.sound ? 'with sound' : 'the page made no sound'
      }, in ${Math.round((Date.now() - began) / 1000)} s`,
    )
    return 0
  } finally {
    await chromium.close()
    await video?.done().catch(() => {})
    for (let file of [silent, pcm]) await fs.remove(file).catch(() => {})
  }
}
