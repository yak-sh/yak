/** Addresses and dimensions shared by the profile picture editor and its door. @module */
export const PICTURE: string = '/manage/account/profile'
export const CROP: number = 256

/** Account-owned object keys share this prefix so permanent erasure can remove them. */
export let picturesOf = (person: string): string => `${person}/.profile/`

/** A picture's address is only given out with a person row that carries its version. */
export let pictureAt = (person: string, version?: string): string | undefined =>
  version ? `${PICTURE}?picture=${person}/${version}` : undefined
