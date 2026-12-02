#!/bin/sh
# Shared helpers for the lifecycle scripts. Sourced, not executed.
PKG="synbee"
PKGVAR="${SYNOPKG_PKGVAR:-/var/packages/$PKG/var}"
PKGDEST="${SYNOPKG_PKGDEST:-/var/packages/$PKG/target}"
CONFIG="$PKGVAR/config.env"
PIDFILE="$PKGVAR/supervisor.pid"
MQTT_PORT=18830

log_err() { echo "$1" > "${SYNOPKG_TEMP_LOGFILE:-/dev/stderr}"; }

valid_share() { printf '%s' "$1" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'; }
valid_port() { printf '%s' "$1" | grep -Eq '^[0-9]{4,5}$' && [ "$1" -ge 1025 ] && [ "$1" -le 65535 ]; }
valid_coordinator() { [ -z "$1" ] || printf '%s' "$1" | grep -Eq '^[A-Za-z0-9.-]{1,253}:[0-9]{1,5}$'; }

# Succeeds if something is already listening on the TCP port.
port_in_use() {
    hex=$(printf '%04X' "$1")
    for f in /proc/net/tcp /proc/net/tcp6; do
        [ -r "$f" ] || continue
        if awk -v p=":$hex" 'NR > 1 && $4 == "0A" && substr($2, length($2) - 4) == p { found = 1 } END { exit !found }' "$f"; then
            return 0
        fi
    done
    return 1
}

load_config() {
    DATA_SHARE=$(sed -n 's/^DATA_SHARE=//p' "$CONFIG" 2>/dev/null | head -n 1)
    INTERNAL_PORT=$(sed -n 's/^INTERNAL_PORT=//p' "$CONFIG" 2>/dev/null | head -n 1)
    COORDINATOR=$(sed -n 's/^COORDINATOR=//p' "$CONFIG" 2>/dev/null | head -n 1)
    # Installs from before the app port was asked for have none, or an older PUBLIC_PORT: both mean the default.
    APP_PORT=$(sed -n 's/^APP_PORT=//p' "$CONFIG" 2>/dev/null | head -n 1)
    [ -n "$APP_PORT" ] || APP_PORT=$(sed -n 's/^PUBLIC_PORT=//p' "$CONFIG" 2>/dev/null | head -n 1)
    [ -n "$APP_PORT" ] || APP_PORT=8443
    valid_share "$DATA_SHARE" && valid_port "$INTERNAL_PORT" && valid_port "$APP_PORT" && valid_coordinator "$COORDINATOR"
}

# The database lives in the private folder (0006), never in the share.
db_dir() { printf '%s/hub' "$PKGVAR"; }

data_dir() { printf '/var/packages/%s/shares/%s/%s' "$PKG" "$DATA_SHARE" "$PKG"; }

apply_ports() {
    sed -i "s/\"port\": \"[0-9]*\"/\"port\": \"$INTERNAL_PORT\"/" "$PKGDEST/ui/config"
    sed -e "s/@INTERNAL@/$INTERNAL_PORT/" -e "s/@APP@/$APP_PORT/" "$PKGDEST/synbee.sc.template" > "$PKGDEST/synbee.sc"
}

supervisor_running() {
    [ -r "$PIDFILE" ] || return 1
    pid=$(cat "$PIDFILE")
    printf '%s' "$pid" | grep -Eq '^[0-9]+$' || return 1
    [ -r "/proc/$pid/cmdline" ] || return 1
    tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "$PKGDEST/hub/supervisor/supervisor.mjs"
}

# The admin password from the wizard (0005): checked here, before anything is installed, so a typo stops the wizard
# instead of leaving a hub without a password. Empty is allowed only where the wizard allows it (the upgrade).
check_admin_password() {
    pw="${wizard_admin_password:-}"
    again="${wizard_admin_password_repeat:-}"
    if [ -z "$pw" ] && [ -z "$again" ]; then
        [ "$1" = "optional" ] && return 0
        log_err "Enter the admin password."
        return 1
    fi
    [ "$pw" = "$again" ] || { log_err "The two admin passwords don't match."; return 1; }
    [ "${#pw}" -ge 10 ] || { log_err "Use at least 10 characters for the admin password."; return 1; }
    return 0
}

# The network backup's passphrase, when the wizard asks to restore the Zigbee network (0029).
check_network_restore() {
    [ "${wizard_restore_network:-}" = "true" ] || return 0
    pp="${wizard_network_passphrase:-}"
    [ "${#pp}" -ge 12 ] || { log_err "Enter the backup passphrase (at least 12 characters) to restore the Zigbee network."; return 1; }
    return 0
}

# Hands the wizard's password and restore choices to the hub, through files in the private secrets folder that only the
# package user can read. The hub hashes the password at its next start and deletes the file. Never echoed or logged.
pass_wizard_choices() {
    mkdir -m 700 -p -- "$PKGVAR/secrets"
    if [ -n "${wizard_admin_password:-}" ]; then
        (umask 077 && printf '%s' "$wizard_admin_password" > "$PKGVAR/secrets/admin-password")
        echo "The hub's admin password will be set at the next start."
    fi
    case "${wizard_restore_database:-}" in
        true)
            : > "$PKGVAR/secrets/restore-database"
            echo "The hub's database will be restored from hub-backup.db at the next start."
            ;;
    esac
    # The passphrase for network-backup.synbee: read and deleted at the next start, before any Zigbee2MQTT runs.
    if [ "${wizard_restore_network:-}" = "true" ] && [ -n "${wizard_network_passphrase:-}" ]; then
        (umask 077 && printf '%s' "$wizard_network_passphrase" > "$PKGVAR/secrets/restore-network")
        echo "The Zigbee network will be restored from network-backup.synbee at the next start."
    fi
}
