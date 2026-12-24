// The addresses a stylesheet loads.

// A URL token, a quoted @import, or a comment or string to skip.
let CSS_URL =
  /\/\*[\s\S]*?\*\/|(@import\s+)(["'])((?:\\[\s\S]|(?!\2)[^\\])*)\2|\burl\(\s*(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|((?:\\[\s\S]|[^)'"\s\\])*))\s*\)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/gi

let cssRef = (ref: string) =>
  ref.replace(
    /\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|(\r\n|[\n\r\f])|([^\n]))/gi,
    (_, hex?: string, line?: string, char?: string) => {
      if (line) return ''
      if (!hex) return char ?? ''
      let code = parseInt(hex, 16)
      return code && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
    },
  )

let cssQuoted = (ref: string, quote: string) =>
  ref.replace(
    /[\s\\'"()]/g,
    (char) =>
      (quote ? char == quote || char == '\\' : true)
        ? `\\${char.charCodeAt(0).toString(16)} `
        : char,
  )

/** A stylesheet with each address it loads passed through `move`. */
/// cssUrls("a{background:url('x.png')}", (r) => 'v/' + r) -> "a{background:url('v/x.png')}"
/// cssUrls('@import "a.css";', (r) => 'v/' + r) -> '@import "v/a.css";'
export let cssUrls = (css: string, move: (ref: string) => string): string =>
  css.replace(
    CSS_URL,
    (
      whole,
      at?: string,
      q?: string,
      imp?: string,
      dq?: string,
      sq?: string,
      bare?: string,
    ) => {
      let raw = imp ?? dq ?? sq ?? bare
      if (raw == null) return whole
      let ref = cssRef(raw)
      let next = move(ref)
      if (next == ref) return whole
      let quote = q ?? (dq != null ? '"' : sq != null ? "'" : '')
      let url = cssQuoted(next, quote)
      return at ? `${at}${quote}${url}${quote}` : `url(${quote}${url}${quote})`
    },
  )
