// Infer the part of a vocabulary that a program knows at compile time.
// A loaded document still has dynamic names and open payloads.
import type { VocabDoc } from './types.ts'

/** Keep literal types, enums and required names when authoring a vocabulary
 * in TypeScript. The document is ordinary data for loadVocab and toolsIn. */
export let vocabulary = <const D extends VocabDoc>(doc: D): D => doc

type ElementOf<T> = T extends readonly (infer E)[] ? E : T

type ValueOf<S> = S extends { const: infer V } ? V
  : S extends { enum: readonly (infer V)[] } ? V
  : S extends { type: infer T } ? Value<S, ElementOf<T>>
  : unknown

type Value<S, T> = T extends 'string' ? string
  : T extends 'integer' | 'number' ? number
  : T extends 'boolean' ? boolean
  : T extends 'null' ? null
  : T extends 'array' ? S extends { items: infer I } ? ValueOf<I>[] : unknown[]
  : T extends 'object' ? ObjectOf<S>
  : unknown

// Only a component's own scalar can be stored as bytes. Tool arguments
// and values nested in JSON keep the encoded string.
type Binary = { type: 'string'; contentEncoding: 'base64' }
type Property<S, Stored> = [Stored, S] extends [true, Binary] ? Uint8Array
  : ValueOf<S>

type RequiredNames<S> = S extends { required: readonly (infer R)[] }
  ? string extends R ? never : R
  : never

type Values<P, Stored> = { -readonly [K in keyof P]: Property<P[K], Stored> }

type Fields<S, P, Stored = false> =
  & Partial<Values<P, Stored>>
  & Pick<Values<P, Stored>, keyof P & RequiredNames<S>>

type ObjectOf<S> = S extends { properties: infer P } ? Fields<S, P>
  : Record<string, unknown>

/** Validated arguments of a tool declaration or a tool's published schema.
 * A tool with a dynamic schema retains the open argument object. */
export type ToolArgs<T> = T extends { inputSchema: infer S } ? ObjectOf<S>
  : T extends { input: infer P } ? Fields<T, P>
  : Record<string, unknown>

type Component<S> =
  & (S extends { properties: infer P } ? Fields<S, P, true>
    : Record<never, never>)
  & (S extends { status: infer L } ? { readonly status: L[keyof L] }
    : Record<never, never>)

/** A component name to its properties on a whole read. Only the fields the
 * declaration requires are guaranteed when the component is present. */
export type Components<D> = D extends { $defs: infer Defs } ? {
    [K in keyof Defs as Defs[K] extends { component: true } ? K : never]:
      Component<Defs[K]>
  }
  : never
