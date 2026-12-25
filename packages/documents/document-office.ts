// The words of a Word, OpenDocument or spreadsheet file, read with no model:
// a line to each paragraph or row, a tab between a table's cells.
import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom'
import { strFromU8, unzipSync } from 'fflate'

// The most a file may unpack to: a small zip can name gigabytes.
let MOST = 64 * 1024 * 1024

/** The named parts of a zip, unpacked, when the whole of it is small enough. */
let parts = (bytes: Uint8Array, ...names: string[]): string[] => {
  let size = 0
  let found = unzipSync(bytes, {
    filter: (file) => {
      if ((size += file.originalSize) > MOST) {
        throw new Error('it unpacks to more than 64 MiB')
      }
      return names.includes(file.name)
    },
  })
  return names.flatMap((name) => found[name] ? [strFromU8(found[name])] : [])
}

type Node = {
  nodeType: number
  nodeName: string
  nodeValue: string | null
  parentNode: Node | null
  childNodes: ArrayLike<Node>
  getAttribute?: (name: string) => string | null
}

// What an element makes of the words inside it; any other passes them on.
type Rules = Record<string, (inner: string, node: Node) => string>

let paragraph = (inner: string) => inner + '\n'
let cell = (inner: string) => inner.trim().replace(/\s*\n\s*/g, ' ') + '\t'
let row = (inner: string) => inner.trimEnd() + '\n'
let drop = () => ''
let tab = () => '\t'
let newline = () => '\n'

let WORD: Rules = {
  'w:p': paragraph,
  'w:tc': cell,
  'w:tr': row,
  'w:tab': tab,
  'w:br': newline,
  'w:cr': newline,
  'w:noBreakHyphen': () => '-',
  // Formatting, whose tab stops are no text.
  'w:pPr': drop,
  // The older copy of a text box, and where a tracked change moved text from.
  'mc:Fallback': drop,
  'w:moveFrom': drop,
}

let OPEN: Rules = {
  'text:p': paragraph,
  'text:h': paragraph,
  'table:table-cell': cell,
  'table:table-row': row,
  'text:tab': tab,
  'text:line-break': newline,
  // A run of spaces, counted.
  'text:s': (_, node) =>
    ' '.repeat(Math.min(Number(node.getAttribute?.('text:c')) || 1, 100)),
  // A footnote beside the word it notes, and a drawing's title and description.
  'text:note-citation': drop,
  'text:note-body': (inner) => ` [${inner.trim()}]`,
  'svg:title': paragraph,
  'svg:desc': paragraph,
  'text:tracked-changes': drop,
  'office:annotation': drop,
}

// The words under a node: every text node's, or only those `only` elements hold.
let said = (rules: Rules, node: Node, only?: RegExp): string => {
  if (node.nodeType == 3 || node.nodeType == 4) {
    return !only || only.test(node.parentNode?.nodeName ?? '')
      ? node.nodeValue ?? ''
      : ''
  }
  let inner = Array.from(
    node.childNodes ?? [],
    (child) => said(rules, child, only),
  ).join('')
  return rules[node.nodeName]?.(inner, node) ?? inner
}

let xml = new DOMParser({ onError: onErrorStopParsing })
let wordsIn = (rules: Rules, sources: string[], only?: RegExp): string => {
  if (!sources.length) throw new Error('it holds no document')
  return sources.map((source) => {
    let root = xml.parseFromString(source, 'application/xml').documentElement
    return said(rules, root as unknown as Node, only).trim()
  }).filter(Boolean).join('\n\n')
}

/** A Word document's text, its footnotes and endnotes after its body. */
export let docx = (bytes: Uint8Array): string =>
  wordsIn(
    WORD,
    parts(
      bytes,
      'word/document.xml',
      'word/footnotes.xml',
      'word/endnotes.xml',
    ),
    /^[wm]:t$/,
  )

/** An OpenDocument text's words. */
export let odt = (bytes: Uint8Array): string =>
  wordsIn(OPEN, parts(bytes, 'content.xml'))

// A zip's first bytes, which .xlsx, .ods and .numbers share.
let zipped = (bytes: Uint8Array) => bytes[0] == 0x50 && bytes[1] == 0x4b

/** Each sheet of a spreadsheet under its name, a line to a row. */
export let sheets = async (): Promise<(bytes: Uint8Array) => string> => {
  let { read, utils } = await import('@e965/xlsx')
  return (bytes) => {
    if (zipped(bytes)) parts(bytes)
    // The cells that hold something, however far apart: a sheet may claim a
    // range of billions.
    let book = read(bytes, { type: 'array', dense: true, nodim: true })
    // A cell far to the right is as many tabs, so the text has a bound too.
    let size = 0
    let bounded = (line: string) => {
      if ((size += line.length) > MOST) {
        throw new Error('its text is more than 64 MiB')
      }
      return line
    }
    return book.SheetNames.map((name) => {
      let rows = Object.values(book.Sheets[name]['!data'] ?? [])
        .map((cells) =>
          bounded(
            Array.from(cells, (held) =>
              held ? String(utils.format_cell(held)).replace(/\s+/g, ' ') : '')
              .join('\t').trimEnd(),
          )
        )
        .filter(Boolean)
      return [`## ${name}`, ...rows].join('\n')
    }).join('\n\n')
  }
}
