# Sentinel Mobile (Expo, Android)

Agents list, chat with approval cards, routines, run history and the vault — talking to your
own Sentinel server.

## Try it

1. `cd mobile && npm install`
2. `npx expo start` — open in Expo Go on your phone.
3. Enter your deployed Sentinel server URL (`https://…`), then Sign in / Register.

## Install the release APK

Grab `Sentinel-<version>.apk` from the repo's **Releases** page and open it. Allow
"Install unknown apps" for your browser or file manager when Android asks. Every release is
signed with the same key, so new versions install over old ones.

## Cutting a release

The APK is built and published by `.github/workflows/build-apk.yml`:

1. Bump `expo.version` **and** `expo.android.versionCode` in `app.json` (`versionCode` must
   increase every release or Android will refuse the update).
2. Merge to `main`, then push a tag that matches the version: `git tag v1.0.1 && git push origin v1.0.1`.
3. The workflow builds a release APK, checks it is signed by the project's release
   certificate, and publishes it as GitHub Release `v1.0.1`.

A tag that does not match `app.json` fails the build. You can also run the workflow by hand
(Actions → build-apk → Run workflow); it releases whatever `app.json` says.

## How signing works

`expo prebuild` regenerates `android/` on every build, so the signing config is injected by
`app.plugin.js`, which reads four environment variables:

| Variable | Source in CI |
|---|---|
| `SENTINEL_ANDROID_KEYSTORE_PATH` | keystore written from `ANDROID_KEYSTORE_BASE64` |
| `SENTINEL_ANDROID_KEYSTORE_PASSWORD` | `ANDROID_KEYSTORE_PASSWORD` |
| `SENTINEL_ANDROID_KEY_ALIAS` | `ANDROID_KEY_ALIAS` |
| `SENTINEL_ANDROID_KEY_PASSWORD` | `ANDROID_KEY_PASSWORD` |

Without these variables (a local `expo run:android`) release builds fall back to the template's
debug key, which is fine for testing and must never be published — the workflow verifies the
signer's SHA-256 against `EXPECTED_SIGNER_SHA256` and fails on anything else.

If you ever rotate the key: generate a new keystore, update the four secrets, and update
`EXPECTED_SIGNER_SHA256` in the workflow. Existing installs will have to be uninstalled first.
