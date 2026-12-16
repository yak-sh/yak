// A page's module graph in its own window, loaded through the same addresses
// as the page. Only the browser's interfaces come from the fixture.
import type { ImportAttributes } from 'node:module'
import {
  type Context,
  createContext,
  SourceTextModule,
  SyntheticModule,
} from 'node:vm'
import { parse } from 'es-module-lexer/js'

type Exports = Record<string, unknown>
type Module = SourceTextModule | SyntheticModule
type Load = (specifier: string, from: string) => Promise<Exports>
type Page = {
  at: string
  globals?: Record<string, unknown>
  read: (url: string, type?: string) => Promise<string | Exports>
  resolve?: (specifier: string, from: string) => string
}

// Where a specifier is, as a browser resolves it: by its address, or a bare
// one through the page's import map (`imports`, read off its document).
let address =
  (imports: Record<string, string>) => (specifier: string, from: string) => {
    if (/^(?:\.{0,2}\/|[a-z][a-z\d+.-]*:)/i.test(specifier)) {
      return new URL(specifier, from).href
    }
    let mapped = imports[specifier]
    if (mapped) return new URL(mapped, from).href
    throw new TypeError(`Unmapped module specifier: ${specifier}`)
  }

// The import map a page's document holds, if any.
let mapOf = (doc: unknown): Record<string, string> => {
  let map = (doc as Document | undefined)?.querySelector?.(
    'script[type="importmap"]',
  )?.textContent
  return map ? JSON.parse(map).imports ?? {} : {}
}

// Deno's node:vm holds a module's callbacks outside the garbage collector's
// reach: every `importModuleDynamically` for the runtime's life
// (op_vm_dynamic_import_callback_register is never undone), and each
// `initializeImportMeta` as a root. A callback that reaches its window's
// modules keeps the window, its document and every page script forever. So no
// module is given an `importModuleDynamically`: a page's `import(…)` is read
// as `import.meta.import(…)`. And `import.meta` is set by a callback made out
// here, whose scope holds only the module's address and, weakly, its window.
let loaders = new WeakMap<Context, Load>()
let importMeta =
  (window: WeakRef<Context>, url: string) => (meta: ImportMeta) => {
    let load = loaders.get(window.deref()!)!
    meta.url = url
    Object.assign(meta, { import: (specifier: string) => load(specifier, url) })
  }
let dynamic = (code: string) =>
  parse(code)[0].reduceRight(
    (code, { d, ss }) =>
      d < 0 ? code : code.slice(0, ss) + 'import.meta.import' + code.slice(d),
    code,
  )

/** Run a page module and its imports without a browser, server or shared globals. */
export let pageModule = async (source: string, page: Page) => {
  let context = createContext({
    console,
    crypto,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    DOMException,
    Request,
    Response,
    Headers,
    FormData,
    Blob,
    File,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    structuredClone,
    performance,
    MessageChannel,
    reportError: (error: unknown) => globalThis.reportError(error),
    ...page.globals,
  })
  context.window = context.self = context
  let window = new WeakRef(context)
  let resolve = page.resolve ?? address(mapOf(page.globals?.document))
  let modules = new Map<string, Promise<Module>>()
  let running = new Map<string, Promise<Exports>>()
  let load = (url: string, type?: string) => {
    let key = type == null ? url : JSON.stringify([url, type])
    if (!modules.has(key)) {
      modules.set(
        key,
        page.read(url, type).then((value) =>
          typeof value == 'string'
            ? module(value, url)
            : new SyntheticModule(Object.keys(value), function () {
              for (let [name, exported] of Object.entries(value)) {
                this.setExport(name, exported)
              }
            }, { context, identifier: url })
        ),
      )
    }
    return modules.get(key)!
  }
  let link = (
    specifier: string,
    from: { identifier: string },
    request?: { attributes: ImportAttributes },
  ) => load(resolve(specifier, from.identifier), request?.attributes.type)
  // TODO: Deno's node:vm (ext/node/ops/vm.rs, `collect_link_graph`) keys each
  // module's imports by the module's V8 identity hash, a random number. Of two
  // modules in one instantiation that share one, only the first is recorded,
  // and V8 asking for the second's imports fails (ERR_VM_MODULE_LINK_FAILURE,
  // naming the first): about one load in 5,000 of a 673-module page. Until
  // Deno tells modules apart by more than that hash, `link()`, which
  // instantiates its whole graph at once, is not used. Every import is linked
  // first, then each group of modules that import each other is instantiated
  // after all it imports, so V8 asks only for that group's imports, and its
  // first module is the first Deno records.
  let imports = new WeakMap<Module, Promise<Module[]>>()
  let graph = new WeakMap<Module, Module[]>()
  let linked = (at: Module) => {
    if (!(at instanceof SourceTextModule)) return Promise.resolve([])
    if (!imports.has(at)) {
      imports.set(
        at,
        Promise.all(
          at.moduleRequests.map((request) =>
            link(request.specifier, at, request)
          ),
        ).then(
          (modules) => {
            if (at.status == 'unlinked') at.linkRequests(modules)
            graph.set(at, modules)
            return modules
          },
        ),
      )
    }
    return imports.get(at)!
  }
  let wire = async (at: Module, seen = new Set<Module>()) => {
    if (seen.has(at)) return
    seen.add(at)
    await Promise.all((await linked(at)).map((d) => wire(d, seen)))
  }
  let instantiated = new WeakSet<Module>()
  // Tarjan's order: a group of modules that import each other comes after
  // every module it imports.
  let instantiate = (root: Module) => {
    let index = new Map<Module, number>()
    let low = new Map<Module, number>()
    let stack: Module[] = []
    let visit = (at: Module) => {
      index.set(at, index.size)
      low.set(at, index.get(at)!)
      stack.push(at)
      for (let d of graph.get(at) ?? []) {
        if (instantiated.has(d)) continue
        if (!index.has(d)) visit(d)
        if (stack.includes(d)) low.set(at, Math.min(low.get(at)!, low.get(d)!))
      }
      if (low.get(at) != index.get(at)) return
      let group = stack.splice(stack.indexOf(at))
      if (at instanceof SourceTextModule) at.instantiate()
      for (let m of group) instantiated.add(m)
    }
    if (!instantiated.has(root)) visit(root)
  }
  let ready = async (at: Module) => {
    if (at instanceof SyntheticModule) {
      if (at.status == 'unlinked') await at.link(link)
      return
    }
    await wire(at)
    instantiate(at)
  }
  let run = (url: string) => {
    if (!running.has(url)) {
      running.set(
        url,
        (async () => {
          let dependency = await load(url)
          await ready(dependency)
          await dependency.evaluate()
          return dependency.namespace as Exports
        })(),
      )
    }
    return running.get(url)!
  }
  loaders.set(context, (specifier, from) => run(resolve(specifier, from)))
  let module = (code: string, url: string): SourceTextModule =>
    new SourceTextModule(dynamic(code), {
      context,
      identifier: url,
      initializeImportMeta: importMeta(window, url),
    })
  let root = module(source, page.at)
  modules.set(page.at, Promise.resolve(root))
  await ready(root)
  await root.evaluate()
  return root.namespace as Exports
}
