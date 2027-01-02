// The shell's Expo config: app.json made into the variant `YAKS_VARIANT`
// names (variants.ts), yaks.app's where it names none, stamped with the
// commit it is published from.
import { execSync } from 'node:child_process'
import type { ConfigContext, ExpoConfig } from 'expo/config'
import { configOf, variantOf } from './variants.ts'

let commit = (() => {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()
  } catch {
    return undefined
  }
})()

// A build takes the updates made for its own native side (app.json's
// `fingerprint`). Expo Go takes only those made for its SDK, so an update for
// it is published with YAKS_EXPO_GO=1.
let expoGo = process.env.YAKS_EXPO_GO
  ? { runtimeVersion: { policy: 'sdkVersion' as const } }
  : {}

// The bundle an update is published with (bin/native-update.ts), which its
// manifest says back.
let bundle = process.env.YAKS_BUNDLE

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...configOf(
    {
      ...config as ExpoConfig,
      extra: { ...config.extra, ...(bundle ? { bundle } : {}) },
    },
    variantOf(process.env.YAKS_VARIANT),
    commit,
  ),
  ...expoGo,
})
