# Kotivahti

The family's own controller for a child's Android device, without Family
Link or Samsung Kids. Kotivahti is the device's **Device Owner**:

- **Kiosk**: its home shows big tiles for RangerGames (`fi.rangergames`),
  Solar Pilot, DeepDiver and Warden (`fi.sliqtly.warden`), those installed;
  only these open. No notifications, no recent apps, no Settings.
- **Family screen** ("Perhe" tile): the family's people (mother, father,
  grandma...) as big cards: Call, ready phrases ("Tule hakemaan minut"...),
  a text box and the messages with that person. The parent adds the names
  and numbers in the parent's mode ("Perheen numerot"); they are kept only
  on the device, never in this repository. Outgoing calls go only to these
  numbers (CallRedirectionService), incoming calls and messages only from
  them; other messages are not shown anywhere.
- **Parent's PIN**: hold the top right corner for 5 s, type the PIN → 15 min
  of the parent's time (Settings, +15 min, change PIN, lock now, give the
  device back). The PIN is set on the first start or from the Mac, and kept
  as a salted PBKDF2 hash. Five wrong tries lock it for a minute.
- **Home panel**: clock, the weather and today's and tomorrow's entries from the
  family's Warden (`WardenFeed`, sliqtly.com/apps/warden/tv/data). Kotivahti pairs as a
  display of its own: parent mode → "Liitä Warden" shows a code for Warden
  (📱 → Kotinäyttö tabletille → Liitä näyttö). Refreshes every 5 minutes; the last data
  stays on screen offline. Tiles are sized so all fit on one screen.
- **Teksti-TV** (`Teletext`, `TeletextActivity`): Yle's teletext pictures beside the
  events (100 etusivu, 102, 130, 201); a tap opens it on the whole screen with any page
  and its subpages. Needs the family's own free Yle API keys (developer.yle.fi), set in
  parent mode ("Teksti-TV-avain") or with `setup-device.sh yle ID KEY`; kept only on the device.
  The home panel uses the Unscii-16 font (Viznut, CC0; `assets/unscii-16.ttf`); Bedstead drew capital Ä and Ö like small letters.
  Yle's terms: pictures only in memory (never stored), Yle named as the source, keys used within a week.
- **Kalenteri** (tap the panel, `WeekActivity`): a month grid paged ‹ › up to 11
  months back and ahead, a dot per entry; below it the chosen day and the month's
  later days with times, places and who. Months come from `data?from=&days=42`
  (needs the Go server deployed; until then only the coming week shows).
- **Lasten uutiset** and **Helsingin Sanomat** tiles (`NewsActivity.KIDS` / `START`): a locked web view that opens only hs.fi and Sanoma's
  sign-in pages (`NewsActivity.HOSTS`); the parent signs in once with the family's
  own HS account. A blocked host is logged as `kotivahti-news blocked <host>`.
- **Omat kuvat** tile: a camera plugged in by USB (e.g. a Kodak Charmera
  keychain camera, which shows up as a USB drive) is offered at once
  ("Tuodaanko N uutta kuvaa?"); the JPEGs are copied into Kotivahti's own
  folder and stay only on the device, the camera keeps its copies. Grid,
  one big picture with ← →, delete. Needs `setup-device.sh photos` once.
- **No other calls or SMS**: with no family numbers `DISALLOW_OUTGOING_CALLS`
  and `DISALLOW_SMS` hold; incoming calls from others are rejected by the
  call screening role. Emergency calls always work. Mobile data and Wi-Fi
  work as usual.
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
    ./setup-device.sh owner              # also the call screening and redirection roles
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
