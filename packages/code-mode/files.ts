// The script's two mounts, and its browser. Workerd owns the request-local
// /tmp filesystem; the app mount sees its draft through the caller's recorded
// tool calls.
export const FILE_BYTES = 1024 * 1024

export type FileScope = { space?: string; app?: string; draft?: string }

/** Where an app path leads: the app as `app_files` takes it, and the file's
 * path in it. */
export type Mounted = { app: string; path: string }

export let fileDeclarations = `
declare const fs: {
  readFile(path: string): Promise<Uint8Array>
  readFile(path: string, encoding: 'utf8' | { encoding: 'utf8' }): Promise<string>
  writeFile(path: string, data: string | Uint8Array): Promise<void>
  readdir(path: string): Promise<string[]>
  unlink(path: string): Promise<void>
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
}`

export let browserDeclarations = `
/** A puppeteer Browser (@cloudflare/puppeteer) on Cloudflare's headless Chrome. */
declare const browser: {
  /** Name the current walkthrough step and optionally save a JSON value for a timeout report. */
  checkpoint(step: string, value?: unknown): void
  /** Keep a line for the timeout report. */
  log(...values: unknown[]): void
  /** lab: true opens the browser that draws WebGL, on the CPU; the ordinary one answers null for a WebGL context. */
  launch(options?: { keep_alive?: number; protocolTimeout?: number; lab?: boolean }): Promise<import('@cloudflare/puppeteer').Browser>
}`

export let fileModule = `import * as tmp from 'node:fs/promises';
import { Buffer } from 'node:buffer';

function locate(path) {
  if (typeof path !== 'string' || path.includes('\\0') || path.includes('\\\\')) {
    throw new TypeError('fs takes an absolute /tmp or /apps/<app> path');
  }
  let parts = path.split('/');
  let [, mount, app, ...file] = parts;
  if (parts[0] || !['tmp', 'apps'].includes(mount) || parts.includes('..') ||
      (mount === 'apps' && !/^[a-z0-9][a-z0-9-]*$/.test(app ?? ''))) {
    throw new TypeError('fs takes an absolute /tmp or /apps/<app> path without ..');
  }
  return mount === 'tmp' ? null : {app, path: file.filter(p => p && p !== '.').join('/')};
}

export function filesystem(call, mount) {
  // Only the host knows which apps there are, so it says whether the segment
  // after the first is the app of a space or a folder in an app.
  async function resolve(path) {
    let at = locate(path);
    return at?.path ? (await mount(at.app, [at.path]))[0] : at;
  }
  async function appFile(at, op, args) {
    let result = await call(at.app, JSON.stringify({op, path: at.path || undefined, ...args}));
    if (result.isError) throw new Error(result.content.map(c => c.text).join('\\n'));
    return result.structuredContent;
  }
  function file(at, path) {
    if (!at.path) throw new Error('EISDIR: ' + path);
    return at;
  }
  // App files whose reads start together, as in a Promise.all, are asked for
  // together: one lookup and one tool call for each app, not one for each
  // file. A call answers as many as its byte budget holds, and the rest are
  // asked for again.
  let waiting = [];
  function read(at, name) {
    return new Promise((resolve, reject) => {
      if (waiting.push({at, name, resolve, reject}) === 1) queueMicrotask(send);
    });
  }
  function send() {
    let asked = waiting;
    waiting = [];
    for (let reads of grouped(asked, r => r.at.app).values()) {
      together(reads, () => mounted(reads));
    }
  }
  function grouped(all, key) {
    let groups = new Map();
    for (let one of all) {
      let k = key(one);
      groups.has(k) ? groups.get(k).push(one) : groups.set(k, [one]);
    }
    return groups;
  }
  // What fails for the whole group fails each read still waiting in it.
  async function together(reads, work) {
    try {
      await work();
    } catch (error) {
      for (let r of reads) r.reject(error);
    }
  }
  async function mounted(reads) {
    let ats = await mount(reads[0].at.app, reads.map(r => r.at.path));
    let found = [];
    reads.forEach((r, i) => {
      if (ats[i].path) found.push({...r, at: ats[i]});
      else r.reject(new Error('EISDIR: ' + r.name));
    });
    for (let some of grouped(found, r => r.at.app).values()) {
      together(some, () => fetched(some));
    }
  }
  async function fetched(reads) {
    let {app} = reads[0].at;
    let byPath = grouped(reads, r => r.at.path);
    let paths = [...byPath.keys()];
    if (paths.length === 1) {
      let {base64} = await appFile(reads[0].at, 'read', {encoding: 'base64'});
      for (let r of reads) r.resolve(base64);
      return;
    }
    while (paths.length) {
      let {files, unread} = await appFile({app}, 'read', {paths, encoding: 'base64'});
      for (let f of files) for (let r of byPath.get(f.path)) r.resolve(f.base64);
      for (let u of unread) {
        if (u.why === 'budget') continue;
        for (let r of byPath.get(u.path)) {
          r.reject(new Error(u.why === 'missing'
            ? 'ENOENT: no such file ' + r.name
            : r.name + ' is ' + u.size + ' bytes, and an fs read holds at most 1 MiB. ' +
              "Read it in ranges with app_files op: 'read', path, encoding: 'base64' and offset"));
        }
      }
      let left = unread.filter(u => u.why === 'budget').map(u => u.path);
      if (left.length === paths.length) throw new Error('app_files read none of ' + left.join(', '));
      paths = left;
    }
  }
  return {
    async readFile(path, options) {
      let at = locate(path);
      if (!at) return tmp.readFile(path, options);
      let encoding = typeof options === 'string' ? options : options?.encoding;
      let data = Buffer.from(await read(file(at, path), path), 'base64');
      return encoding == null ? data : data.toString(encoding);
    },
    async writeFile(path, data) {
      let at = await resolve(path);
      if (!at) return tmp.writeFile(path, data);
      if (typeof data !== 'string' && !ArrayBuffer.isView(data)) {
        throw new TypeError('fs.writeFile takes a string or bytes');
      }
      let bytes = Buffer.from(data);
      if (bytes.length > ${FILE_BYTES}) throw new Error('app files are limited to 1 MiB per fs write');
      await appFile(file(at, path), 'write', {base64: bytes.toString('base64')});
    },
    async readdir(path) {
      let at = await resolve(path);
      if (!at) return tmp.readdir(path);
      let {files} = await appFile(at, 'list', {path: undefined});
      let prefix = at.path ? at.path + '/' : '';
      let entries = files.filter(f => f.path.startsWith(prefix))
        .map(f => f.path.slice(prefix.length).split('/')[0]);
      if (at.path && !entries.length) {
        let code = files.some(f => f.path === at.path) ? 'ENOTDIR' : 'ENOENT';
        throw new Error(code + ': ' + path);
      }
      return [...new Set(entries)].sort();
    },
    async unlink(path) {
      let at = await resolve(path);
      if (!at) return tmp.unlink(path);
      await appFile(file(at, path), 'delete');
    },
    async mkdir(path, options) {
      if (locate(path)) throw new Error('app directories are created by writing a file in them');
      return tmp.mkdir(path, options);
    },
  };
}`
