// Local Expo config plugin: release signing for the Android app.
//
// `expo prebuild` regenerates android/ from the React Native template on every
// build, so signing has to be injected here rather than edited in place. The
// template hardcodes `signingConfig signingConfigs.debug` for release builds;
// this adds a `release` signing config fed from environment variables:
//
//   SENTINEL_ANDROID_KEYSTORE_PATH      path to the .jks / .keystore file
//   SENTINEL_ANDROID_KEYSTORE_PASSWORD
//   SENTINEL_ANDROID_KEY_ALIAS
//   SENTINEL_ANDROID_KEY_PASSWORD
//
// Without them (e.g. a local `expo run:android`) the release config falls back
// to the template's debug key so local builds still work. The release workflow
// (.github/workflows/build-apk.yml) checks the signer of the finished APK and
// refuses to publish one that is debug-signed.
const { withAppBuildGradle } = require("@expo/config-plugins");

// Indentation matches the template (4 spaces, LF). If the template changes,
// the build fails with a clear message instead of silently shipping the wrong
// signing config.
const DEBUG_CONFIG = `        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
`;

const RELEASE_CONFIG = `        release {
            // Added by app.plugin.js (Sentinel release signing).
            def releaseStore = System.getenv("SENTINEL_ANDROID_KEYSTORE_PATH")
            if (releaseStore) {
                storeFile file(releaseStore)
                storePassword System.getenv("SENTINEL_ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("SENTINEL_ANDROID_KEY_ALIAS")
                keyPassword System.getenv("SENTINEL_ANDROID_KEY_PASSWORD")
            } else {
                // No release key in the environment: keep the template's debug
                // key so local builds still work. Never ship a build like this.
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }
`;

const RELEASE_BUILD_TYPE_ANCHOR =
  "signingConfig signingConfigs.debug\n            def enableShrinkResources";

function replaceOnce(contents, search, replacement, what) {
  if (!contents.includes(search)) {
    throw new Error(
      `[sentinel] app.plugin.js could not find ${what} in android/app/build.gradle. ` +
        "The React Native template changed — update app.plugin.js before releasing."
    );
  }
  return contents.replace(search, replacement);
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    // The file lives at mod.modResults.contents in current config-plugins
    // (older releases aliased it to mod.contents) — support both.
    const file = mod.modResults ?? mod;
    if (typeof file.contents !== "string") {
      throw new Error("[sentinel] app.plugin.js could not read android/app/build.gradle");
    }
    let contents = file.contents;
    // 1. Add a `release` signing config next to the template's `debug` one.
    contents = replaceOnce(
      contents,
      DEBUG_CONFIG,
      `${DEBUG_CONFIG}\n${RELEASE_CONFIG}`,
      "the debug signingConfigs block"
    );
    // 2. Make the release build type use it.
    contents = replaceOnce(
      contents,
      RELEASE_BUILD_TYPE_ANCHOR,
      "signingConfig signingConfigs.release\n            def enableShrinkResources",
      "the release buildType's signingConfig"
    );
    file.contents = contents;
    return mod;
  });
};
