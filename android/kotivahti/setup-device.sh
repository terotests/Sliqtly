#!/bin/sh
# Kotivahti on a child's Android device, from the Mac with adb.
# Plan and the order of steps: README.md.
#
#   setup-device.sh inventory          model, Android, accounts, packages → ~/tmp/kotivahti/<serial>/
#   setup-device.sh install [apk]      Kotivahti + Warden (latest main builds) or the given APK
#   setup-device.sh owner              make Kotivahti the Device Owner (no accounts on the device!)
#   setup-device.sh roles              call screening + call redirection roles (family calls)
#   setup-device.sh photos             let "Omat kuvat" read a USB camera
#   setup-device.sh pin 4821           set the parent's PIN
#   setup-device.sh config --es hide a,b --es unhide c ...   any CONFIG extras (see Config.java)
#   setup-device.sh yle ID KEY         Yle Teksti-TV beside the events (free keys: developer.yle.fi)
#   setup-device.sh screensaver        Warden's calendar as the screensaver while charging
#   setup-device.sh uninstall <file>   remove the listed packages for user 0 (pm uninstall -k --user 0)
#   setup-device.sh restore            bring back everything 'uninstall' removed
#   setup-device.sh parent [min]       open the parent's time without the PIN
#   setup-device.sh status             owner, PIN, kiosk apps, hidden count
#   setup-device.sh release            give the device back (kiosk, restrictions, owner off)
set -eu

PKG=fi.sliqtly.kotivahti
REL=https://github.com/terotests/Sliqtly/releases/download
SERIAL=$(adb get-serialno)
DIR="$HOME/tmp/kotivahti/$SERIAL"
mkdir -p "$DIR"

cfg() {
    adb shell am broadcast -n $PKG/.Config -a $PKG.CONFIG "$@" | sed -n 's/.*data="\(.*\)"/\1/p'
}

# incoming calls screened, outgoing calls checked: only the family's numbers
roles() {
    adb shell cmd role add-role-holder android.app.role.CALL_SCREENING $PKG || true
    adb shell cmd role add-role-holder android.app.role.CALL_REDIRECTION $PKG || true
    cfg >/dev/null   # policies again: calls go on once the roles are there
}

# "Omat kuvat" reads a camera plugged in by USB
photos() {
    adb shell appops set --uid $PKG MANAGE_EXTERNAL_STORAGE allow
}

cmd=${1:-status}
[ $# -gt 0 ] && shift
case "$cmd" in
inventory)
    {
        echo "model:   $(adb shell getprop ro.product.model)"
        echo "android: $(adb shell getprop ro.build.version.release)"
        echo "accounts: $(adb shell dumpsys account | grep -c 'Account {' || true)"
        adb shell pm list users
    } | tee "$DIR/device.txt"
    adb shell pm list packages | sed 's/^package://' | sort > "$DIR/packages.txt"
    adb shell pm list packages -s | sed 's/^package://' | sort > "$DIR/packages-system.txt"
    echo "$(wc -l < "$DIR/packages.txt") packages → $DIR/packages.txt"
    ;;
install)
    if [ $# -gt 0 ]; then
        apk=$1
    else
        apk="$DIR/Kotivahti.apk"
        curl -sSfL -o "$apk" "$REL/kotivahti-android-latest/Kotivahti.apk"
        if ! adb shell pm path fi.sliqtly.warden >/dev/null 2>&1; then
            curl -sSfL -o "$DIR/Warden.apk" "$REL/warden-android-latest/Warden.apk"
            adb install "$DIR/Warden.apk"
        fi
    fi
    adb install -r "$apk"
    # an update stops the app: the kiosk's home in front again
    adb shell am start -n $PKG/.HomeActivity >/dev/null 2>&1 || true
    ;;
owner)
    n=$(adb shell dumpsys account | grep -c 'Account {' || true)
    if [ "$n" != "0" ]; then
        echo "The device has $n accounts: remove them in Settings → Accounts first (or factory reset)." >&2
        exit 1
    fi
    adb shell dpm set-device-owner $PKG/.Admin
    roles
    photos

    adb shell am start -n $PKG/.HomeActivity
    echo "Kotivahti is the owner. Next: the PIN on the device or 'setup-device.sh pin <4-8 numbers>'."
    ;;
roles)
    roles
    ;;
photos)
    photos
    ;;
pin)
    cfg --es pin "$1"
    ;;
config)
    cfg "$@"
    ;;
yle)
    cfg --es yle-id "$1" --es yle-key "$2" >/dev/null
    adb shell am start -n $PKG/.HomeActivity >/dev/null
    echo "Teksti-TV keys set."
    ;;
screensaver)
    adb shell settings put secure screensaver_enabled 1
    adb shell settings put secure screensaver_components fi.sliqtly.warden/.DisplayDream
    adb shell settings put secure screensaver_activate_on_sleep 1   # while charging
    adb shell settings put secure screensaver_activate_on_dock 1
    echo "Warden's calendar shows while the device charges."
    ;;
uninstall)
    while read -r p; do
        case "$p" in ''|\#*) continue ;; esac
        if adb shell pm uninstall -k --user 0 "$p" | grep -q Success; then
            echo "$p" >> "$DIR/removed.txt"
            echo "removed $p"
        else
            echo "skip    $p"
        fi
    done < "$1"
    ;;
restore)
    [ -f "$DIR/removed.txt" ] || { echo "nothing removed on $SERIAL"; exit 0; }
    sort -u "$DIR/removed.txt" | while read -r p; do
        adb shell cmd package install-existing "$p" || true
    done
    mv "$DIR/removed.txt" "$DIR/removed-restored-$(date +%Y%m%d%H%M).txt"
    ;;
parent)
    cfg --ei parent "${1:-15}"
    ;;
status)
    adb shell dumpsys device_policy | grep -iA2 'Device Owner' || true
    cfg
    ;;
release)
    cfg --ez release true
    ;;
*)
    sed -n '2,20p' "$0"
    exit 1
    ;;
esac
