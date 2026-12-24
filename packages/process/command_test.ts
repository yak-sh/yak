// A signal sent to a child is only a signal: its IPC channel stays open.
import { execPath, pid } from 'node:process'
import { equal, test, throws } from '@yaks/testing'
import { command, pids } from './command.ts'

// Says `up` once listening, then what it heard: the signal, and whether its
// channel to this parent closed before it ended.
let CHILD = `
import process from 'node:process'
let heard = []
process.once('disconnect', () => heard.push('disconnect'))
process.on('SIGTERM', () => setTimeout(() => {
  console.log(['SIGTERM', ...heard].join(' '))
  process.exit(143)
}, 50))
console.log('up')
setInterval(() => {}, 1000)
`

test('a child tied over IPC drains on a forwarded signal', async () => {
  let child = command(execPath, {
    args: ['eval', CHILD],
    stdout: 'piped',
    ipc: true,
  }).spawn()
  let lines = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
  equal((await lines.read()).value?.trim(), 'up')
  child.kill('SIGTERM')
  let said = ''
  for (let r = await lines.read(); !r.done; r = await lines.read()) {
    said += r.value
  }
  equal([said.trim(), (await child.status).code], ['SIGTERM', 143])
})

// Starts a child that would run for a minute, with every stream piped,
// unrefs it, and says its pid.
let PARENT = `
import { command } from ${
  JSON.stringify(new URL('./command.ts', import.meta.url).href)
}
let child = command('sleep', {
  args: ['60'],
  stdin: 'piped',
  stdout: 'piped',
  stderr: 'piped',
}).spawn()
await child.started
child.unref()
console.log(child.pid)
`

test("a parent exits past an unref'd child, its pipes included", async () => {
  let out = await command(execPath, { args: ['eval', PARENT] }).output()
  let pid = Number(new TextDecoder().decode(out.stdout))
  Deno.kill(pid, 'SIGKILL')
  equal(out.code, 0)
})

test('a missing program is refused as it starts', async () => {
  let child = command('/nonexistent/program', { stdin: 'piped' }).spawn()
  await throws(() => child.started, 'ENOENT')
  await throws(() => child.status, 'ENOENT')
})

// Apple's ps has no numeric sid column. Ask the same kernel for both IDs.
let DARWIN_IDS = `
let libc = Deno.dlopen('/usr/lib/libSystem.B.dylib', {
  getpgid: { parameters: ['i32'], result: 'i32' },
  getsid: { parameters: ['i32'], result: 'i32' },
})
let { getpgid, getsid } = libc.symbols
console.log(getpgid(0), getsid(0))
libc.close()
`

test('a detached child leads its own session and group under its pid', async () => {
  let [program, ...args] = Deno.build.os == 'darwin'
    ? [execPath, 'eval', DARWIN_IDS]
    : ['sh', '-c', 'ps -o pgid= -o sid= -p $$']
  let child = command(program, {
    args,
    stdout: 'piped',
    stderr: 'piped',
    detached: true,
  }).spawn()
  let out = await child.output()
  let decode = new TextDecoder()
  equal(out.success, true, decode.decode(out.stderr))
  let said = decode.decode(out.stdout)
  equal(said.trim().split(/\s+/).map(Number), [child.pid, child.pid])
})

test('a missing detached program is refused as it starts', async () => {
  let child = command('no-such-program-anywhere', { detached: true }).spawn()
  await throws(() => child.started, 'ENOENT')
  await throws(() => child.status, 'ENOENT')
})

test('a missing detached program named by its path is refused as it starts', async () => {
  let child = command('/nonexistent/program', { detached: true }).spawn()
  await throws(() => child.started, 'ENOENT')
  await throws(() => child.status, 'ENOENT')
})

let listed = await pids()

test('the running processes include this one, and none that cannot be', () => {
  equal(listed.includes(pid), true)
  equal(listed.includes(2147483647), false)
})
