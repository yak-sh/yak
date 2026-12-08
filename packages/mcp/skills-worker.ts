import { Refused } from '@yaks/graph/errors'

export let localFiles = (
  _cwd: string,
): Promise<{ scope: string; files: Map<string, Uint8Array> }> => {
  return Promise.reject(
    new Refused('Local skill files require a host with a checkout.'),
  )
}
