import { browserReport } from './browser-source.ts'
import type { Strip } from './mod.ts'
import type { Entry } from './types.ts'
import { fileModule } from './files.ts'

export let timedOut = (wallMs: number) =>
  `execution exceeded ${wallMs / 1000} seconds`

/** What an execution says when its caller withdrew it. */
export let STOPPED = 'execution was stopped before the script finished; ' +
  'calls it had already started may have completed'

/** How long one of a script's browser's DevTools commands may go unanswered:
 * half its run. */
export let commandMs = (wallMs: number): number => Math.floor(wallMs / 2)

/** What a call says when its execution ended before the call ran: the
 * script returned, threw or ran out of time while the call was on its way,
 * as when one of several calls in a `Promise.all` throws. */
export let ENDED = 'execution has ended: this call reached its tool after ' +
  'the script returned, threw or ran out of time, so it did not run. Read ' +
  "the execution's error, await every tool call before returning, and run " +
  'the calls it still needs in another code_mode call'

/** What each limit says, with what to do instead. */
export let TOO = {
  script: 'script exceeds 64 KiB; read large data with a tool inside the ' +
    'script, or split the work across code_mode calls',
  args: (bytes: number | string, files?: boolean) =>
    `tool arguments are ${bytes} bytes, over the 64 KiB (65536 bytes) limit ` +
    'of one call; split rows or files across several calls' +
    (files
      ? '. Write one larger app file with fs.writeFile (up to 1 MiB), and ' +
        'copy a file the app already holds, from any of its drafts, with ' +
        'app_files files: [{path, sha}], which sends no bytes'
      : ''),
  calls: (n: number) =>
    `execution allows ${n} tool calls, and this would be call ${n + 1}; ` +
    `the ${n} before it ran, so don't repeat them. Batch instead of calling ` +
    'once per row or file: one graph_apply({bundles: [...]}) writes every ' +
    'row, one graph_query reads many, and one app_files call writes files: ' +
    '[{path, content}, …] or reads paths: [...]. fs.readFile calls under /apps ' +
    'started together in one Promise.all share one call. Continue the rest in ' +
    'another code_mode call',
  system: 'result exceeds the 32 MiB system safety limit; this is likely an ' +
    'accidental result, so narrow the query or calculation',
}

/** What a script is given beside its tools. */
export type Given = {
  wallMs?: number
  /** `fs`, over /tmp and the app mount */
  files?: boolean
  /** puppeteer's module, as `puppeteer.js`, for a script given `browser`: it
   * launches on the evaluator's `env.BROWSER`, kept alive for as long as the
   * run may last, and every browser it launched is closed when the run ends */
  browser?: string
  /** A browser-capable REPL can add puppeteer after restoring declarations. */
  browserInCell?: boolean
  /** a REPL's cell: the Worker exports `Cell`, a Durable Object class whose
   * storage is the REPL's, and keeps the cell's top-level values there
   * (./repl.ts) */
  cell?: boolean
}

/** Where a cell keeps its top-level values, in its storage's kv. */
export let VALUES = '$repl:values'

// The signature user code runs in, and a cell's two more: its storage and
// what it carries from the cells before it.
let signature = (cell?: boolean) =>
  `export default async function execute(tools, results, fs, browser, console${
    cell ? ', storage, $carried' : ''
  }) {`
/** Where ./repl.ts `carry` declares what a cell carries, before its code. */
export let CARRIED = '/*carried*/'

/** User code lives in its own module, its TypeScript read as JavaScript by
 * the host's `strip`. The trusted entrypoint loads it inside its catch, with
 * no bindings and no lexical access to the bridge. */
export let source = async (
  script: string,
  entries: Entry[],
  most: number,
  strip: Strip,
  { wallMs = 30_000, files = false, browser, browserInCell, cell }: Given = {},
): Promise<Record<string, string>> => ({
  ...files ? { 'files.js': fileModule } : {},
  ...browser ? withBrowser({}, browser) : browserInCell
    ? {
      'browser.js':
        'export const launching = () => undefined; export const describe = (message) => message; export const snapshot = () => [];',
    }
    : {},
  'user.js': cell
    ? `${signature(cell)}\n${CARRIED}\n${
      body(await strip('user.ts', `${signature(cell)}\n${script}\n}`))
    }\n}`
    : await strip('user.ts', `${signature()}\n${script}\n}`),
  'script.js': `import { ${
    cell ? 'DurableObject' : 'WorkerEntrypoint'
  } } from 'cloudflare:workers';
${files ? "import { filesystem } from './files.js';" : ''}
${
    browser || browserInCell
      ? "import { launching, describe, snapshot } from './browser.js';"
      : ''
  }
const wait = scheduler.wait.bind(scheduler);
const race = Promise.race.bind(Promise);
const stringify = JSON.stringify.bind(JSON);
const encode = new TextEncoder().encode.bind(new TextEncoder());
const Controller = AbortController;
const nativeConsole = globalThis.console;
const recordedConsole = (log) => Object.assign(Object.create(nativeConsole),
  Object.fromEntries(['log', 'info', 'debug', 'warn', 'error'].map(name => [name, (...args) => {
    log(...args);
    nativeConsole[name](...args);
  }])));
${cell ? keeping : ''}
${
    cell
      ? 'export class Cell extends DurableObject {'
      : 'export default class extends WorkerEntrypoint {'
  }
  async run(bridge) {
    let timer = new Controller();
    let cancel = timer.abort.bind(timer);
    let deadline = bridge.until?.().then(error => ({error, expired: true}));
    let expired = false;
    let step, checkpoint, logs = [];
    let progress = (label, value) => {
      if (expired) return;
      step = String(label).slice(0, 240);
      checkpoint = undefined;
      try {
        let text = stringify(value);
        if (text !== undefined && encode(text).length <= 8192) checkpoint = JSON.parse(text);
      } catch {}
    };
    let log = (...values) => {
      if (expired) return;
      let text = values.map(value => {
        try { return typeof value == 'string' ? value : stringify(value) ?? String(value); }
        catch { return '[not JSON]'; }
      }).join(' ').slice(0, 1024);
      if (logs.length == 12) logs.shift();
      logs.push(text);
    };
    let launched = [];
    let pages = [];${
    cell
      ? `
    let kv = this.ctx.storage.kv;
    let carried = {values: kv.get(${
        JSON.stringify(VALUES)
      }) ?? {}, capture: null};`
      : ''
  }
    let diagnostics = () => ({step, checkpoint, logs, pages: ${
    browser || browserInCell ? 'snapshot(pages)' : '[]'
  }});
    let answer;
    try {
      let tools = Object.create(null);
      for (let [set, name] of ${JSON.stringify(entries.map((e) => e.path))}) {
        tools[set] ??= Object.create(null);
        tools[set][name] = (args) => {
          let text = JSON.stringify(args);
          let size = new TextEncoder().encode(text).length;
          if (size > 65536) throw new Error(${
    JSON.stringify(TOO.args('{size}', files))
  }.replace('{size}', size));
          return bridge.call(set, name, text);
        };
      }
      // A path outside the catalog says which ones exist, rather than a
      // TypeError reading a property of undefined.
      let named = (of, what, list) => new Proxy(of, {
        get(o, k) {
          if (typeof k != 'string' || k in o || k == 'then') return o[k];
          throw new Error(what(k) + list());
        },
      });
      for (let set in tools) {
        tools[set] = named(tools[set], (k) => \`tools.\${set}.\${k} is not a tool; this set has \`, () => Object.keys(tools[set]).join(', '));
      }
      tools = named(tools, (k) => \`tools.\${k} is not a tool set; the sets are \`, () => Object.keys(tools).map((s) => 'tools.' + s).join(', '));
      let work = async () => {
        let {default: execute} = await import('./user.js');
        let value = await execute(tools, {read: (id) => bridge.read(id)}, ${
    files
      ? 'filesystem((app, args) => bridge.file(app, args), (app, paths) => bridge.mount(app, paths))'
      : 'undefined'
  }, ${
    browser || browserInCell
      ? `launching(this.env, launched, pages, ${wallMs}, ${
        commandMs(wallMs)
      }, progress, log, () => expired)`
      : 'undefined'
  }, recordedConsole(log)${
    cell ? ', {sql: this.ctx.storage.sql, kv}, carried' : ''
  });
        return {value: value === undefined ? null : value};
      };
      answer = await (deadline ? race([work(), deadline]) : work());
      expired = !!answer.expired;
      if (expired) {
        delete answer.expired;
        answer.diagnostics = diagnostics();
      }
      ${cell ? '\n      Object.assign(answer, keep(kv, carried));' : ''}
    } catch (error) {
      answer = {error: ${
    browser || browserInCell
      ? '(await describe(String(error?.message ?? error), pages, timer.signal, wait, race))'
      : 'String(error?.message ?? error)'
  }.slice(0,1024)${cell ? ', ...keep(kv, carried)' : ''}};
    } finally {
      cancel();
      let closing = Promise.allSettled(launched.map(async (opened) => opened.close()));
      if (expired) {
        let cleanup = new Controller();
        try { await race([closing, wait(500, {signal: cleanup.signal})]); }
        finally { cleanup.abort(); }
      } else if (deadline) {
        let end = await race([closing, deadline]);
        if (end?.expired) {
          expired = true;
          // A completed return still belongs to the caller, even if closing stalls.
          answer = {...answer, error: end.error, diagnostics: diagnostics()};
        }
      } else await closing;
    }
    let text;
    try { text = stringify(answer); }
    catch (error) { return stringify({error: String(error?.message ?? error).slice(0,1024)}); }
    if (encode(text).length > ${most}) return stringify({error: ${
    JSON.stringify(TOO.system)
  }});
    return text;
  }
}`,
})

/** Add puppeteer and the browser facade, with a new binding per Worker. */
export let withBrowser = (
  modules: Record<string, string>,
  puppeteer: string,
) => ({
  ...modules,
  'puppeteer.js': puppeteer,
  'browser.js': `import puppeteer from './puppeteer.js';
export let launching = (env, launched, pages, wallMs, commandMs, checkpoint, log, expired) => ({ checkpoint, log, launch: async (options) => {
  // Cloudflare closes a browser after 60 seconds without a DevTools
  // message, and a script awaiting the page sends none. Puppeteer
  // waits 180 seconds for a command to answer, longer than the run,
  // so one that never answers fails at half the run, naming its
  // method, while the script can still catch and say so.
  let opened = await puppeteer.launch(env.BROWSER, {
    ...options,
    keep_alive: Math.max(options?.keep_alive ?? 0, wallMs),
    protocolTimeout: Math.min(options?.protocolTimeout ?? Infinity, commandMs),
  });
  if (expired()) {
    await opened.close();
    throw new Error('The execution has ended');
  }
  launched.push(opened);
  let session = await opened.target().createCDPSession();
  // Chrome draws only a window's front tab: a page behind another
  // gets no frames, so a tap or animation frame on it waits until
  // the run ends. Every page the script opens, in any context, is
  // made here, and each gets a window of its own.
  opened._createPageInContext = async (browserContextId) => {
    let {targetId} = await session.send('Target.createTarget', {url: 'about:blank', newWindow: true, browserContextId: browserContextId || undefined});
    let page = await (await opened.waitForTarget((t) => t._targetId === targetId)).page();
    pages.push(watch(page));
    return page;
  };
  return opened;
}});
${browserReport}`,
})

// The body of a stripped cell, between the generated signature and
// its closing brace.
let body = (stripped: string) =>
  stripped.slice(stripped.indexOf('{\n') + 2, stripped.lastIndexOf('}'))

// What a cell keeps of its top-level values once it ends, however it ended:
// each a structured clone can copy, together in one value so two names for
// one object stay one object. Each other (a function, a promise, a socket)
// is dropped, and the answer names it. A Durable Object refuses a value over
// 2 MB, so past that they are added one at a time, those carried from earlier
// cells first, and each that does not fit is dropped and named too.
let keeping = `function keep(kv, carried) {
  let values = carried.capture ? carried.capture() : carried.values;
  let kept = {};
  let dropped = [];
  for (let [name, value] of Object.entries(values)) {
    try {
      structuredClone(value);
      kept[name] = value;
    } catch {
      dropped.push(name);
    }
  }
  let put = (held) => kv.put(${JSON.stringify(VALUES)}, held);
  try {
    try {
      put(kept);
    } catch {
      let all = kept;
      kept = {};
      put(kept);
      let earlier = (name) => Object.hasOwn(carried.values, name);
      for (let name of Object.keys(all).sort((a, b) => earlier(b) - earlier(a))) {
        try {
          put({...kept, [name]: all[name]});
          kept[name] = all[name];
        } catch {
          dropped.push(name);
        }
      }
    }
  } catch (error) {
    return {$kept: [], dropped: Object.keys(values), unkept: String(error?.message ?? error).slice(0, 1024)};
  }
  return {$kept: Object.keys(kept), ...dropped.length ? {dropped} : {}};
}`
