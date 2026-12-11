// Passkeys (WebAuthn) for a relying party: see README.md.
export {
  type Asserted,
  asserted,
  challenge,
  type Created,
  creation,
  type CreationOptions,
  decode,
  encode,
  enrolled,
  handle,
  type Passkey,
  PasskeyError,
  type Relying,
  request,
  type RequestOptions,
} from './webauthn.ts'
