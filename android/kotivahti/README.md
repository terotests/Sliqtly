# Kotivahti

The family's own controller for a child's Android device, without Family
Link or Samsung Kids. Kotivahti is the device's **Device Owner**:

- **Kiosk**: its home shows big tiles for RangerGames (`fi.rangergames`) and
  Warden (`fi.sliqtly.warden`); only these open. No notifications, no recent
  apps, no Settings.
- **Parent's PIN**: hold the top right corner for 5 s, type the PIN → 15 min
  of the parent's time (Settings, +15 min, change PIN, lock now, give the
  device back). The PIN is set on the first start or from the Mac, and kept
  as a salted PBKDF2 hash. Five wrong tries lock it for a minute.
- **No calls or SMS**: `DISALLOW_OUTGOING_CALLS`, `DISALLOW_SMS`, incoming
  calls rejected by the call screening role. Emergency calls always work.
  Mobile data and Wi-Fi work as usual.
- **Other apps hidden** (`setApplicationHidden`): browsers, search, stores,
  video, dialer, messages. Also `DISALLOW_INSTALL_UNKNOWN_SOURCES`,
  `DISALLOW_FACTORY_RESET`, `DISALLOW_SAFE_BOOT`, `DISALLOW_ADD_USER`.
  Applied again at every boot and update.
- **Family DNS**: private DNS `family.cloudflare-dns.com`.
- **Screensaver**: Warden's calendar while charging.
- **Give back**: "Vapauta laite" (or `setup-device.sh release`) undoes all of
  it without a factory reset.

## A new device, from the Mac

    cd android/kotivahti
    ./setup-device.sh inventory          # check the model and the package list
    # remove every account on the device: Settings → Accounts (or factory reset, skipping accounts)
    ./setup-device.sh install            # Kotivahti + Warden from the latest main builds
    ./setup-device.sh owner
    ./setup-device.sh pin 4821           # or type it on the device
    ./setup-device.sh screensaver
    ./setup-device.sh uninstall remove-samsung.txt   # optional; edit the list from the inventory first
    ./setup-device.sh status

Then install RangerGames as usual and pair Warden with its code. Check: a
call and an SMS are blocked, browsers are gone, mobile data works, the
corner + PIN opens the parent's time.

Per-device changes: `./setup-device.sh config --es hide a,b --es unhide c
--es allow fi.rangergames,fi.sliqtly.warden --es dns ""` (see Config.java).

## Build

`.github/workflows/kotivahti-android.yml` builds the APK; on main it is the
release `kotivahti-android-latest`. Updates: `./setup-device.sh install`
(same public sideload key, the owner stays).
