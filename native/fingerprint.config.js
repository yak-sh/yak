// What the native fingerprint leaves out, so it moves only when a binary would:
// Expo's balanced defaults, `extra` (app.config.ts stamps each commit there)
// and .gitignore.
module.exports = {
  sourceSkips: [
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'ExpoConfigVersions',
    'ExpoConfigRuntimeVersionIfString',
    'EasJson',
    'Easignore',
    'AutolinkingConfigPaths',
    'ExpoConfigExtraSection',
    'GitIgnore',
  ],
}
