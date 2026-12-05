// Bytes named by their SHA-256, with nothing else imported, so the compiler's
// container, the Worker in front of it and the kernel share it.

/** Bytes as lowercase hex. */
export let hex = (bytes: Uint8Array) =>
  [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('')

/** The SHA-256 of some bytes, as lowercase hex. */
export let sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
