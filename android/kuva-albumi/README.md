# Kuva-albumi

Photos chosen on the Mac, shown on the kids' tablets on an offline map of
Finland and Sweden (zoom with two fingers, + / − / ⌂), or as a grid of all
photos. Tapping a bubble zooms in or opens the photos taken there; a photo
opens big and swipes to the next. "▶ Kuvashow" shows all photos in a random
order, 5 seconds each, round and round (the screen stays on).

The photos never go to GitHub or any server: they go from the Mac's photo
folder straight to the tablet over USB (adb), into the app's own folder
`/sdcard/Android/data/fi.sliqtly.kuvaalbumi/files/Kuva-albumi/`.

## On the Mac

    android/kuva-albumi/mac/Kuva-albumi.command          # double-click, or:
    python3 android/kuva-albumi/mac/kuva-albumi.py [folder]   # default ~/photoalbum

The page (http://127.0.0.1:8765) shows the photos by month with a tick box,
and a map: "Rastita kartalla näkyvät" ticks every photo in the map's view.
With the tablet on USB, "Siirrä tablettiin" makes the tablet hold exactly
the ticked photos: new ones are copied (JPEG, 2048 px, made with `sips`;
HEIC works), unticked ones are removed. If the app is missing it is
installed from the release `kuva-albumi-android-latest`. With two tablets
connected both get the same photos.

Only the standard library and macOS tools: `python3`, `sips`, `adb`
(`brew install android-platform-tools`). The cache and the ticks are in
`~/.kuva-albumi`. Photos without a place (EXIF GPS) show only in the grid.

## Kiosk

Kotivahti (android/kotivahti) has `fi.sliqtly.kuvaalbumi` in its default
kiosk apps. A device with its own list needs it added:
`setup-device.sh config --es allow <list>,fi.sliqtly.kuvaalbumi`.

## Map

`app/src/main/assets/map.bin` is made by `tools/build-map.py` from
[Natural Earth](https://www.naturalearthdata.com/) 10m (public domain):
land, lakes, rivers, regions, borders, main roads and towns. It is detailed
enough for towns and regions, not streets.

## Build

CI: `.github/workflows/kuva-albumi-android.yml`. Locally:
`cd android/kuva-albumi && gradle assembleRelease` (Android SDK 34).
