# RandomLock

Native Android app (Kotlin, no third-party deps) that rotates your **lockscreen** wallpaper through a set of images you choose.

- Pick any number of images (system photo picker, persisted permissions).
- Every time the screen turns off, a new image is chosen with `SecureRandom` (cryptographically strong randomness, never the same one twice in a row) and set as the lock wallpaper only (`WallpaperManager.FLAG_LOCK`) — home screen untouched.
- "Shuffle now" button, long-press a thumbnail to remove it.
- Restarts automatically after reboot / app update.

Requires Android 8.0+ (API 26). A small ongoing notification is needed because Android only delivers screen-off events to running apps.

## Build
Push to GitHub — the `Build RandomLock APK` workflow produces `app-debug.apk` as an artifact.
Locally: open `RandomLock/` in Android Studio, or run `gradle assembleDebug`.

> Note: some OEM skins (e.g. Samsung, Xiaomi) control the lockscreen with their own wallpaper services and may ignore third-party lock wallpapers or kill background services — exempt the app from battery optimisation if it stops rotating.

## Samsung (One UI) notes
The app handles the known Samsung issues:
- Holds a short wake lock while setting the wallpaper (One UI suspends the CPU quickly after screen-off).
- Passes an explicit screen-aspect crop so One UI doesn't zoom/shift the image.
- In-app button to exempt from battery optimisation, plus a setup dialog on Samsung devices:
  turn off *Lock screen → Wallpaper services* (Dynamic Lock Screen) and keep RandomLock out of *Sleeping apps*.
