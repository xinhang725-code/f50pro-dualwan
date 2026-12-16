#!/bin/sh
set -eu

FORCE_CONFIG=0
for arg in "$@"; do
	case "$arg" in
		--force-config) FORCE_CONFIG=1 ;;
		-h|--help)
			echo "Usage: sh install.sh [--force-config]"
			echo "  --force-config  Overwrite existing /etc/config/dualwan with clean defaults"
			exit 0
			;;
		*)
			echo "Unknown option: $arg" >&2
			exit 1
			;;
	esac
done

if [ "$(id -u)" -ne 0 ]; then
	echo "ERROR: Please run install.sh as root on the F50Pro / OpenWrt router." >&2
	exit 1
fi

for cmd in nft ip python3 uci ubus; do
	if ! command -v "$cmd" >/dev/null 2>&1; then
		echo "ERROR: Required command '$cmd' not found." >&2
		exit 1
	fi
done

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
FILES_DIR="$SCRIPT_DIR/files"

if [ ! -f "$FILES_DIR/usr/libexec/unisoc-modem/dualwan" ]; then
	echo "ERROR: Expected repository files under $FILES_DIR" >&2
	exit 1
fi

echo "[1/5] Installing Dual-WAN engine, daemon, hotplug, RPCD, and LuCI view..."
mkdir -p \
	/usr/libexec/unisoc-modem \
	/usr/libexec/rpcd \
	/usr/share/rpcd/acl.d \
	/etc/init.d \
	/etc/hotplug.d/iface \
	/www/luci-static/resources/view/mu300 \
	/etc/config \
	/etc/mu300/backups

cp "$FILES_DIR/usr/libexec/unisoc-modem/dualwan" /usr/libexec/unisoc-modem/dualwan
chmod 755 /usr/libexec/unisoc-modem/dualwan

cp "$FILES_DIR/etc/init.d/dualwan" /etc/init.d/dualwan
chmod 755 /etc/init.d/dualwan

cp "$FILES_DIR/etc/hotplug.d/iface/95-unisoc-dualwan" /etc/hotplug.d/iface/95-unisoc-dualwan
chmod 755 /etc/hotplug.d/iface/95-unisoc-dualwan

cp "$FILES_DIR/usr/libexec/rpcd/unisoc-dualwan" /usr/libexec/rpcd/unisoc-dualwan
chmod 755 /usr/libexec/rpcd/unisoc-dualwan

cp "$FILES_DIR/usr/share/rpcd/acl.d/unisoc-dualwan.json" /usr/share/rpcd/acl.d/unisoc-dualwan.json
chmod 644 /usr/share/rpcd/acl.d/unisoc-dualwan.json

cp "$FILES_DIR/www/luci-static/resources/view/mu300/dualwan.js" /www/luci-static/resources/view/mu300/dualwan.js
chmod 644 /www/luci-static/resources/view/mu300/dualwan.js

if [ ! -f /etc/config/dualwan ] || [ "$FORCE_CONFIG" -eq 1 ]; then
	cp "$FILES_DIR/etc/config/dualwan" /etc/config/dualwan
	chmod 644 /etc/config/dualwan
	echo "  -> Installed default /etc/config/dualwan (mode='off' for safe first boot)"
else
	echo "  -> Preserved existing /etc/config/dualwan (use --force-config to reset)"
fi

echo "[2/5] Registering LuCI menu and RPCD ACL..."
python3 - <<'PY'
import json
import shutil
from pathlib import Path

backup_dir = Path("/etc/mu300/backups")
backup_dir.mkdir(parents=True, exist_ok=True)

menu_path = Path("/usr/share/luci/menu.d/luci-app-mu300.json")
if menu_path.exists():
    bak = backup_dir / "luci-app-mu300.menu.json.bak"
    if not bak.exists():
        shutil.copy2(menu_path, bak)
    data = json.loads(menu_path.read_text(encoding="utf-8"))
    data["admin/modem/dualwan"] = {
        "title": "双网叠加",
        "order": 5,
        "action": {
            "type": "view",
            "path": "mu300/dualwan",
        },
        "depends": {
            "acl": ["unisoc-dualwan"],
        },
    }
    menu_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("  -> Registered admin/modem/dualwan in luci-app-mu300.json")
else:
    fallback = Path("/usr/share/luci/menu.d/luci-app-unisoc-dualwan.json")
    fallback.parent.mkdir(parents=True, exist_ok=True)
    fallback.write_text(
        json.dumps(
            {
                "admin/network/dualwan": {
                    "title": "双网叠加",
                    "order": 50,
                    "action": {
                        "type": "view",
                        "path": "mu300/dualwan",
                    },
                    "depends": {
                        "acl": ["unisoc-dualwan"],
                    },
                }
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print("  -> Registered standalone menu admin/network/dualwan")

acl_path = Path("/usr/share/rpcd/acl.d/luci-app-mu300.json")
if acl_path.exists():
    bak = backup_dir / "luci-app-mu300.acl.json.bak"
    if not bak.exists():
        shutil.copy2(acl_path, bak)
    acl = json.loads(acl_path.read_text(encoding="utf-8"))
    entry = acl.get("luci-app-mu300")
    if isinstance(entry, dict):
        read_sec = entry.setdefault("read", {})
        read_sec.setdefault("ubus", {})["unisoc-dualwan"] = ["status", "speedtest_status"]
        read_sec.setdefault("uci", {})["dualwan"] = ["*"]
        write_sec = entry.setdefault("write", {})
        write_sec.setdefault("ubus", {})["unisoc-dualwan"] = ["apply", "speedtest_start"]
        write_sec.setdefault("uci", {})["dualwan"] = ["*"]
        acl_path.write_text(json.dumps(acl, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("  -> Merged unisoc-dualwan permissions into luci-app-mu300 ACL")
PY

echo "[3/5] Clearing LuCI caches and restarting rpcd..."
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd restart

echo "[4/5] Enabling and starting dualwan service..."
/etc/init.d/dualwan enable
/etc/init.d/dualwan restart
sleep 1

echo "[5/5] Verifying ubus RPC interface..."
if ubus call unisoc-dualwan status >/dev/null 2>&1; then
	echo "OK: f50pro-dualwan installed and RPC is responding."
	echo "Open LuCI -> 蜂窝网络 / Modem -> 双网叠加 (default mode is 'off'; select '仅直连叠加' or '全部叠加' and click Save)."
else
	echo "WARN: Installed files, but 'ubus call unisoc-dualwan status' did not respond yet. Check logread | grep dualwan." >&2
	exit 1
fi
