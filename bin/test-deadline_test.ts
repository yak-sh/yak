// The local run's wrapper (bin/test) under its deadline. A run the deadline
// cuts is not a pass when dependency setup had not finished or a test failed
// before the cut, and a child's own exit 124 is not the deadline. The runtime
// is a fake deno on PATH, so this runs the real wrapper and no suite.
import { equal, ok, test } from '@yaks/testing'

let wrapper = new URL('test', import.meta.url).pathname

let fake = `#!/bin/sh
case "$*" in
  *workspace-dependencies*)
    if [ "$FAKE_SETUP" = hang ]; then exec sleep 30; fi
    exit 0 ;;
esac
case "$FAKE_RUN" in
  red-then-hang)
    echo 'a ... FAILED (1ms)'
    echo 'FAILED | 0 passed | 1 failed'
    exec sleep 30 ;;
  hang) echo 'ok | 1 passed'; exec sleep 30 ;;
  red) echo 'FAILED | 0 passed | 1 failed'; exit 1 ;;
  exit124) exit 124 ;;
  *) exit 0 ;;
esac
`

let run = async (fakeRun: string, fakeSetup = '') => {
  let dir = await Deno.makeTempDir()
  try {
    await Deno.writeTextFile(`${dir}/deno`, fake)
    await Deno.chmod(`${dir}/deno`, 0o755)
    let r = await new Deno.Command(wrapper, {
      // A directory with no install, so the wrapper runs its setup.
      cwd: dir,
      env: {
        PATH: `${dir}:${Deno.env.get('PATH') ?? ''}`,
        TASKS_TEST_DEADLINE: '1',
        FAKE_RUN: fakeRun,
        FAKE_SETUP: fakeSetup,
      },
      stdout: 'piped',
      stderr: 'piped',
    }).output()
    return {
      code: r.code,
      out: new TextDecoder().decode(r.stdout),
      err: new TextDecoder().decode(r.stderr),
    }
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}

test('a red test printed before the deadline cut still fails the run', async () => {
  let r = await run('red-then-hang')
  equal(r.code, 1)
  ok(r.out.includes('FAILED'))
  ok(r.err.includes('INCOMPLETE'))
})

test('a deadline cut during dependency setup is not a pass', async () => {
  let r = await run('green', 'hang')
  equal(r.code, 1)
  ok(r.err.includes('INCOMPLETE'))
})

test("a child's own exit 124 before the deadline is not the deadline", async () => {
  let r = await run('exit124')
  ok(r.code !== 0)
  ok(!r.err.includes('INCOMPLETE'))
})

test('a run that ends inside the deadline keeps its own verdict', async () => {
  let green = await run('green')
  equal(green.code, 0)
  ok(!green.err.includes('INCOMPLETE'))
  equal((await run('red')).code, 1)
})

test("a run cut before its closing line ends by naming the command for the change's own", async () => {
  let r = await run('hang')
  equal(r.code, 0)
  let last = (r.out + r.err).trimEnd().split('\n').at(-1)!
  ok(last.startsWith('INCOMPLETE'))
  ok(last.endsWith('deno task test --own'))
})
