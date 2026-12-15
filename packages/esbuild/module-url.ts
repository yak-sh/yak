import { parse } from 'es-module-lexer/js'

let trivia = /(?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*)+/y
let afterTrivia = (source: string, at: number) => {
  trivia.lastIndex = at
  return trivia.test(source) ? trivia.lastIndex : at
}

// The lexer finds `import.meta`. Only a static access to its URL can move
// without exposing the rest of the original metadata to the caller.
let url = /url(?![$\p{ID_Continue}\u200c\u200d\\])/uy
export let metaURLAt = (source: string, at: number) => {
  at = afterTrivia(source, at)
  let optional = source.startsWith('?.', at)
  if (optional) at = afterTrivia(source, at + 2)
  if (source[at] == '[') {
    at = afterTrivia(source, at + 1)
    let quote = source[at]
    return (quote == '"' || quote == "'") &&
      source.startsWith(`url${quote}`, at + 1) &&
      source[afterTrivia(source, at + 5)] == ']'
  }
  if (!optional) {
    if (source[at] != '.') return false
    at = afterTrivia(source, at + 1)
  }
  url.lastIndex = at
  return url.test(source)
}

/** Give a module that uses `import.meta.url` its own address, even when it
 * shares a bundle with other modules. Keep the property writable: codecs
 * such as @jsquash/webp set a fallback URL, and replacing the property with
 * a string makes that assignment invalid. Other reads of this module's
 * `import.meta` see the same object. */
export let moved = (
  source: string,
  value: () => string | undefined,
): string => {
  let meta = parse(source)[0].filter((i) => i.d == -2)
  let urls = meta.filter(({ e }) => metaURLAt(source, e)).length
  if (!urls) return source
  let to = value()
  if (to == null) return source

  // Identifiers can also contain escapes. Decode ASCII escapes even in
  // strings and comments, where they can only rule out an otherwise safe name.
  let names = source.includes('\\u')
    ? source.replace(
      /\\u(?:\{0*([\da-fA-F]{2})\}|00([\da-fA-F]{2}))/g,
      (_, a: string, b: string) => String.fromCharCode(parseInt(a ?? b, 16)),
    )
    : source
  let name = '__yaks_meta'
  while (names.includes(name)) name += '_'
  // Only carry other host properties if the module can read them. In
  // particular, an absolute package home needs no import.meta in the output
  // just to read its URL, so a subsequent page pack can still bundle it.
  let other = urls < meta.length ? '...import.meta,' : ''
  // An importer in a cycle can call this module's exported functions before
  // its body has run. A hoisted function and var keep the URL available then,
  // and appending them preserves the source's hashbang and directives.
  let cell = name + '_value'
  // `new f()` is a member expression like `import.meta` and, unlike a
  // parenthesized call, cannot continue the preceding line as a call. The
  // function returns the same object each time.
  let out = '', at = 0
  for (let { s, e } of meta) {
    out += source.slice(at, s) + `new ${name}()`
    at = e
  }
  return out + source.slice(at) +
    `\nvar ${cell};function ${name}(){return ${cell}??={__proto__:null,${other}url:${to}};}\n`
}
