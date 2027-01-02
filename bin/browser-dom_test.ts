import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Api, browserDom } from './browser-dom.ts'

let since = (version: string | false) => ({
  __compat: {
    support: {
      safari: { version_added: version },
      chrome: { version_added: '1' },
    },
  },
})
let api: Api = {
  URL: { ...since('1'), parse_static: since('18'), href: since('1') },
  Element: { ...since('1'), moveBefore: since(false), append: since('10') },
  Navigation: since('26'),
  Window: { ...since('1'), requestIdleCallback: since(false) },
  Response: { ...since('1'), json_static: since('17') },
}
let changed = (lib: string) => browserDom(lib, api).split('\n')

test('a static the oldest browsers lack may be undefined, and its neighbours stay', () => {
  assertEquals(
    changed(`declare var URL: {
    new(url: string): URL;
    parse(url: string): URL | null;
    createObjectURL(obj: Blob): string;
};`),
    [
      'declare var URL: {',
      '    new(url: string): URL;',
      '    parse?(url: string): URL | null;',
      '    createObjectURL(obj: Blob): string;',
      '};',
    ],
  )
})

test("a mixin's member is asked of the interfaces that have it", () => {
  assertEquals(
    changed(`interface Element extends Node, ParentNode {
}
interface ParentNode extends Node {
    append(...nodes: Node[]): void;
    moveBefore(node: Node): void;
}`).slice(3, 5),
    [
      '    append(...nodes: Node[]): void;',
      '    moveBefore?(node: Node): void;',
    ],
  )
})

test('a global the oldest browsers lack may be undefined', () => {
  assertEquals(
    changed(`declare var Navigation: {
    new(): Navigation;
};
declare function requestIdleCallback(run: () => void): number;
declare function atob(data: string): string;`),
    [
      'declare var Navigation: undefined | {',
      '    new(): Navigation;',
      '};',
      'declare var requestIdleCallback: undefined | ((run: () => void) => number);',
      'declare function atob(data: string): string;',
    ],
  )
})

test('what only a server calls stays as it is', () => {
  let lib = `declare var Response: {
    json(data: any): Response;
};`
  assertEquals(browserDom(lib, api), lib)
})
