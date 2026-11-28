import type { Detection, Rect } from './geometry.ts'

export const PHOTO_LIMIT: number = 32 * 1024 * 1024
export const CROP_LIMIT: number = 2 * 1024 * 1024
export const FACE_LIMIT: number = 100

export type Found = { detection: Detection; jpeg?: string }
export type Photo = { bytes: ReadableStream<Uint8Array>; size: number }
export type Scan = (photo: Photo, crop: boolean) => AsyncIterable<Found>
export type Crop = (photo: Photo, box: Rect) => Promise<Uint8Array>
export type Photos = {
  scan: Scan
  crop: Crop
  embed: (photo: Photo, box: Rect) => Promise<Float32Array>
}

export const FACE_MODEL: string = 'auraface-v1'
