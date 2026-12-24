// The generic tier's own declarations: the `./vocab` subpath of this package
// (`@yaks/graph/vocab`) — the five tools every graph answers, declared in
// ./vocab.json and implemented in ./tools.ts, which @yaks/mcp `core` shapes
// for one server.
//
// They are declared the same way any other package declares its tools:
// `graph apply`, `graph query`, `graph show`, `graph schema` and `search`,
// written `graph_apply` and the rest on a transport that gives a tool one flat
// name. Declaring them here rather than writing them into each listing is what
// makes the command line and an MCP tool list describe the same tools — and
// they belong to this package, because what they do is the graph itself, not
// whatever transport carried the call.
//
// No component is declared here: the tier describes a store, it does not add
// anything to one.

import { extendMeta, type Keywords, type VocabDoc } from '@yaks/vocab/runtime'
import { toolsSaid } from '@yaks/vocab/tools'
import type { NamedTool } from './tool_meta.ts'
export { offered, type ToolId, toolName } from './tool_meta.ts'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** Largest explicit page size for entity reads through graph_query. */
export const MOST = 10_000

export const queryPages: string =
  `Use .limit=${MOST} or smaller for each page. For a single store, keep the ` +
  'same filters, fields, and order and set .after to the last row’s entity.eid. ' +
  'Use .count for the total.'

let query = doc.$defs.graph_query

/** The tool declarations the generic tier is listed and typed from. */
export let graphDoc: VocabDoc = {
  ...doc,
  $defs: {
    ...doc.$defs,
    graph_query: {
      ...query,
      description: `${queryPages} ${query.description}`,
      input: {
        ...query.input,
        limit: { ...query.input.limit, description: queryPages },
      },
    },
  },
}

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this package declares. */
export let docs: VocabDoc[] = [graphDoc]

// The meta-schema's prose is written for a person authoring a vocabulary. A
// client checking an answer needs its shape, and every tool listing carries
// it, so the answer's schema is the shape alone: each `description` keyword
// goes, and what a value holds (`const`, `enum`, `default`, `examples`) is left
// as written. The authoring schema's closed entries open too: an answer gives a
// declaration as it was written, in any JSON Schema keyword (`minimum`,
// `$comment`) or a package's own (`governed`), and the meta-schema names only
// the keywords the loader reads.
let DATA = new Set(['const', 'enum', 'default', 'examples'])
let bare = (s: unknown): unknown =>
  Array.isArray(s)
    ? s.map(bare)
    : s && typeof s == 'object'
    ? Object.fromEntries(
      Object.entries(s)
        .filter(([k, v]) => k != 'description' || typeof v != 'string')
        .filter(([k, v]) => k != 'additionalProperties' || v !== false)
        .map(([k, v]) => [
          k,
          DATA.has(k)
            ? v
            : k == 'properties' && v && typeof v == 'object'
            ? Object.fromEntries(
              Object.entries(v).map((
                [name, prop],
              ) => [name, prop === true ? {} : bare(prop)]),
            )
            : k == 'items' && v === true
            ? {}
            : bare(v),
        ]),
    )
    : s

// An answer describes a composed vocabulary. Its component, property and
// kind names come from the loaded graph, which can contain names outside the
// authoring rules. Keep the meta-schema's value shapes for each of those maps.
let named = (s: unknown) => {
  let { propertyNames: _, ...rest } = s as Record<string, unknown>
  return rest
}

let reports = new WeakMap<Keywords[], Record<string, unknown>>()
let reported = (keywords: Keywords[]): Record<string, unknown> => {
  let held = reports.get(keywords)
  if (held) return held
  let { $schema: _, ...meta } = extendMeta(keywords)
  let properties = meta.properties as Record<string, unknown>
  let defs = meta.$defs as Record<string, unknown>
  let component = defs.component as { properties: Record<string, unknown> }
  // Tool schemas are already read as 2020-12. Omit the dialect line, which
  // clients defaulting to an older draft can refuse before checking a value.
  let schema = bare({
    ...meta,
    properties: {
      ...properties,
      $defs: named(properties.$defs),
      kinds: named(properties.kinds),
    },
    $defs: {
      ...defs,
      component: {
        ...component,
        properties: {
          ...component.properties,
          properties: named(component.properties.properties),
        },
      },
    },
  }) as Record<string, unknown>
  reports.set(keywords, schema)
  return schema
}

/** The generic tools a graph offers, without their implementations. Search
 * appears only where the host has that capability. The schema answer admits
 * the extension keywords and internal component names that host reports.
 * Authored declarations are read without checking them again at startup. */
export let declared = (
  { keywords = [], search = false }: {
    keywords?: Keywords[]
    search?: boolean
  } = {},
): Omit<NamedTool, 'run'>[] =>
  toolsSaid(graphDoc)
    .filter((decl) => decl.name != 'search' || search)
    .map((decl) => ({
      ...decl,
      name: decl.name!,
      // The keywords come from this graph, so no authored tool declaration
      // could state the complete schema before composition.
      ...(decl.name == 'graph_schema'
        ? { outputSchema: reported(keywords) }
        : {}),
    }))
