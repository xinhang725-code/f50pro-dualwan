#!/bin/sh
set -eu

PURGE=0
for arg in "$@"; do
	case "$arg" in
		--purge) PURGE=1 ;;
		-h|--help)
			echo "Usage: sh uninstall.sh [--purge]"
			echo "  --purge  Also delete /etc/config/dualwan"
			exit 0
			;;
		*)
			echo "Unknown option: $arg" >&2
			exit 1
			;;
	esac
done

if [ "$(id -u)" -ne 0 ]; then
	echo "ERROR: Please run uninstall.sh as root on the F50Pro / OpenWrt router." >&2
	exit 1
fi

echo "[1/4] Stopping dualwan service and cleaning nftables / policy routes..."
if [ -x /etc/init.d/dualwan ]; then
	/etc/init.d/dualwan stop >/dev/null 2>&1 || true
	/etc/init.d/dualwan disable >/dev/null 2>&1 || true
fi
if [ -x /usr/libexec/unisoc-modem/dualwan ] && command -v python3 >/dev/null 2>&1; then
	/usr/bin/python3 /usr/libexec/unisoc-modem/dualwan stop >/dev/null 2>&1 || true
fi

# Defensive fallback cleanup so zero residual rules remain
nft delete table inet dualwan >/dev/null 2>&1 || true
for pref in 8987 8988 8990 8991; do
	while ip -4 rule del pref "$pref" >/dev/null 2>&1; do :; done
done
ip -4 route flush table 110 >/dev/null 2>&1 || true
ip -4 route flush table 111 >/dev/null 2>&1 || true

echo "[2/4] Removing LuCI menu and RPCD ACL registrations..."
if command -v python3 >/dev/null 2>&1; then
	python3 - <<'PY'
import json
from pathlib import Path

menu_path = Path("/usr/share/luci/menu.d/luci-app-mu300.json")
if menu_path.exists():
    try:
        data = json.loads(menu_path.read_text(encoding="utf-8"))
        if "admin/modem/dualwan" in data:
            del data["admin/modem/dualwan"]
            menu_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print("  -> Removed admin/modem/dualwan from luci-app-mu300.json")
    except Exception as exc:
        print(f"  -> Skipped luci-app-mu300 menu cleanup: {exc}")

acl_path = Path("/usr/share/rpcd/acl.d/luci-app-mu300.json")
if acl_path.exists():
    try:
        acl = json.loads(acl_path.read_text(encoding="utf-8"))
        entry = acl.get("luci-app-mu300")
        if isinstance(entry, dict):
            for sec in ("read", "write"):
                sub = entry.get(sec)
                if isinstance(sub, dict):
                    if isinstance(sub.get("ubus"), dict):
                        sub["ubus"].pop("unisoc-dualwan", None)
                    if isinstance(sub.get("uci"), dict):
                        sub["uci"].pop("dualwan", None)
            acl_path.write_text(json.dumps(acl, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print("  -> Removed unisoc-dualwan grants from luci-app-mu300 ACL")
    except Exception as exc:
        print(f"  -> Skipped luci-app-mu300 ACL cleanup: {exc}")
PY
fi

echo "[3/4] Removing plugin files..."
rm -f \
	/usr/libexec/unisoc-modem/dualwan \
	/etc/init.d/dualwan \
	/etc/hotplug.d/iface/95-unisoc-dualwan \
	/usr/libexec/rpcd/unisoc-dualwan \
	/usr/share/rpcd/acl.d/unisoc-dualwan.json \
	/usr/share/luci/menu.d/luci-app-unisoc-dualwan.json \
	/www/luci-static/resources/view/mu300/dualwan.js
rm -rf /run/unisoc-dualwan

if [ "$PURGE" -eq 1 ]; then
	rm -f /etc/config/dualwan
	echo "  -> Deleted /etc/config/dualwan (--purge)"
else
	echo "  -> Kept /etc/config/dualwan (pass --purge to remove config as well)"
fi

echo "[4/4] Clearing LuCI caches and restarting rpcd..."
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd restart >/dev/null 2>&1 || true

echo "OK: f50pro-dualwan uninstalled and router routing state restored."
