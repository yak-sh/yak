/** An immutable model source. The owner of the input preprocessing supplies
 * the model and its input names and shapes. A `file:` model kept in `pieces`
 * is that many files read as one, in order: its URL then `.0`, `.1` and on. */
export type Model = { url: string; sha256: string; pieces?: number }

type Data =
  | Float32Array
  | Float64Array
  | Int32Array
  | Uint32Array
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | BigInt64Array
  | BigUint64Array
  | readonly boolean[]
  | readonly string[]

/** One CPU tensor. Boolean and half-precision data use the ONNX Runtime
 * representation: bytes for bool and unsigned 16-bit words for float16. */
export type Tensor = {
  type:
    | 'float32'
    | 'float64'
    | 'int32'
    | 'uint32'
    | 'int8'
    | 'uint8'
    | 'int16'
    | 'uint16'
    | 'int64'
    | 'uint64'
    | 'bool'
    | 'string'
    | 'float16'
    | 'int4'
    | 'uint4'
  data: Data
  dims: readonly number[]
}

export type Tensors = Record<string, Tensor>
export type Run = (model: Model, inputs: Tensors) => Promise<Tensors>

/** Decoded, oriented RGB pixels, row-major. */
export type Pixels = { w: number; h: number; rgb: Uint8Array }
