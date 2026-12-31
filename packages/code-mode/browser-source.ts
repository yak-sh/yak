// Browser diagnostics read Puppeteer's local events, never a DevTools command
// that might be stuck at the same deadline as the script.
export let browserReport =
  `let plain = (url) => url.split(/[?#]/)[0].replace(/\\/~[^/]+/g, '/~token').slice(0, 160);
let changed = (error) => /execution context was destroyed|cannot find context with specified id|cannot find context with id|detached frame|frame was detached|argument should belong to the same javascript world as target object/i.test(String(error?.message ?? error));
let address = (page) => plain(page.url());
let request = (r, at) => {
  let status = r.response()?.status();
  return r.method() + ' ' + plain(r.url()) + ' (' + Math.round((Date.now() - at) / 1000) + ' s, ' +
    (status ? 'status ' + status + ', body unfinished' : 'no response') + ')';
};
function follow(page, name, waiting) {
  let run = page[name];
  if (typeof run != 'function') return;
  page[name] = async function (...args) {
    let step = name + (name == 'goto' && typeof args[0] == 'string' ? ' ' + plain(args[0]) :
      ['waitForSelector', 'click', 'tap', 'type'].includes(name) && typeof args[0] == 'string' ? ' ' + args[0].slice(0, 120) : '');
    let token = {};
    waiting.set(token, step);
    try {
      return await Reflect.apply(run, this, args);
    } catch (error) {
      // An action may already have changed the page. Do not replay it.
      if (changed(error)) throw new Error('The page changed during ' + step + ': ' + address(page) + '. Use the current page and reacquire any element handles.', {cause: error});
      throw error;
    } finally {
      waiting.delete(token);
    }
  };
}
function watch(page) {
  let open = new Map(), waiting = new Map();
  page.on('request', (r) => open.set(r, Date.now()));
  for (let ended of ['requestfinished', 'requestfailed']) {
    page.on(ended, (r) => open.delete(r));
  }
  for (let name of ['goto', 'reload', 'waitForNavigation', 'waitForSelector', 'waitForFunction', 'waitForRequest', 'waitForResponse', 'waitForNetworkIdle', 'evaluate', 'evaluateHandle', 'click', 'tap', 'type', 'screenshot', '$', '$$', '$eval', '$$eval']) {
    follow(page, name, waiting);
  }
  return {page, open, waiting};
}
export let snapshot = (pages) => pages.slice(-4).map(({page, waiting, open}) => ({
  url: address(page), waiting: [...waiting.values()].slice(-8),
  requests: [...open].slice(0, 6).map(([r, at]) => request(r, at)),
}));
export async function describe(message, pages, signal, wait, race) {
  let [, method] = /^(\\S+) timed out\\. /.exec(message) ?? [];
  if (!method) return changed(message)
    ? 'The page changed during the browser walkthrough. Use the current page and reacquire any element handles.'
    : message;
  let said = await Promise.all(pages.filter(({page}) => !page.isClosed()).map(async ({page, open}) => {
    let asked = [...open].slice(0, 3).map(([r, at]) => request(r, at));
    let answers = await race([page.evaluate('1').then(() => true, () => false), wait(2000, {signal}).then(() => false)]);
    return ' The page ' + address(page) + (answers
      ? ' still answers other commands'
      : ' answers no other command: its own code may be busy, or a dialog open') +
      (asked.length
        ? '. Its open requests: ' + asked.join('; ') + (open.size > 3 ? '; and ' + (open.size - 3) + ' more' : '')
        : ', and has no request open') + '.';
  }));
  return method + ' timed out: the browser did not answer it within the limit for one command.' + said.join('');
}`
