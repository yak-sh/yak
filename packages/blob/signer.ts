// What a host lends the doors that hand out a bearer link: values only the
// holder of the host's key can have written, each signed for one label
// (@yaks/secrets/signed `signer`).

export type Signer = {
  signed: (label: string, value: unknown) => Promise<string>
  /** what a token carries, or null where it was not signed for this label */
  opened: <T>(label: string, token: string) => Promise<T | null>
}
