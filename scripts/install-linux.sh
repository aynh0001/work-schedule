#!/usr/bin/env bash
# 安装「工作日程」到 ~/apps/work-schedule，并在应用菜单里创建「工作日程」入口
#
# 用法：
#   bash scripts/install-linux.sh              # 安装 / 覆盖更新到 ~/apps/work-schedule
#   bash scripts/install-linux.sh --uninstall  # 卸载程序与菜单项（保留用户数据）
#
# 可选环境变量：
#   INSTALL_DIR=~/apps  指定安装父目录（默认 ~/apps）
set -euo pipefail

APP_ID="work-schedule"
APP_NAME="工作日程"
ROOT="$(cd "$(dirname "$(readlink -f -- "${BASH_SOURCE[0]}")")/.." && pwd)"
PREFIX="${INSTALL_DIR:-$HOME/apps}"
DEST="$PREFIX/$APP_ID"
ELECTRON_DIST="$ROOT/node_modules/electron/dist"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$APPS_DIR/$APP_ID.desktop"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
DATA_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/$APP_NAME"
ICON_SIZES="16 32 48 64 128 256"

refresh_menu() {
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
  fi
  if [ -d "$ICON_DIR" ] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "$ICON_DIR" >/dev/null 2>&1 || true
  fi
  # KDE Plasma 的菜单入口/图标来自 ksycoca 缓存，重建后菜单里才会立刻换成新图标
  for k in kbuildsycoca6 kbuildsycoca5 kbuildsycoca; do
    if command -v "$k" >/dev/null 2>&1; then
      "$k" --noincremental >/dev/null 2>&1 || true
      break
    fi
  done
}

# ---------- 卸载 ----------
if [ "${1:-}" = "--uninstall" ]; then
  if [ -f "$DEST/resources/app/package.json" ] && grep -q '"name": "work-schedule"' "$DEST/resources/app/package.json"; then
    rm -rf "$DEST"
    echo "已删除程序目录：$DEST"
  elif [ -e "$DEST" ]; then
    echo "跳过删除：$DEST 看起来不是工作日程的安装目录" >&2
  else
    echo "程序目录不存在：$DEST"
  fi
  rm -f "$DESKTOP_FILE"
  for size in $ICON_SIZES; do
    rm -f "$ICON_DIR/${size}x${size}/apps/$APP_ID.png"
  done
  rm -f "$ICON_DIR/scalable/apps/$APP_ID.svg"
  refresh_menu
  echo "已移除菜单项与主题图标：$DESKTOP_FILE"
  echo "用户数据保留在：$DATA_DIR（如需彻底清理可手动删除该目录）"
  exit 0
fi

# ---------- 检查 ----------
if [ ! -x "$ELECTRON_DIST/electron" ]; then
  echo "找不到 Electron 运行时：$ELECTRON_DIST/electron" >&2
  echo "请先在项目目录执行 npm install（或按 README 用 npmmirror 镜像安装）" >&2
  exit 1
fi

# ---------- 构建到临时目录 ----------
STAGE="$PREFIX/.$APP_ID.staging"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -r "$ELECTRON_DIST/." "$STAGE/"
rm -f "$STAGE/resources/default_app.asar"          # 去掉 Electron 默认欢迎页
mv "$STAGE/electron" "$STAGE/work-schedule"        # 可执行文件改名

mkdir -p "$STAGE/resources/app"
cp -r "$ROOT/package.json" "$ROOT/src" "$ROOT/assets" "$STAGE/resources/app/"

# 启动脚本：菜单点击时走这里（清掉可能干扰 Electron 的环境变量）
cat > "$STAGE/start.sh" <<'EOF'
#!/bin/sh
# 工作日程 · 启动脚本（桌面菜单调用）
DIR=$(CDPATH= cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)
unset ELECTRON_RUN_AS_NODE NODE_OPTIONS
# Linux 下关闭 Chromium 沙箱并软件渲染，普通用户无需 root 即可运行
exec "$DIR/work-schedule" --no-sandbox --disable-gpu "$@"
EOF
chmod +x "$STAGE/start.sh"

# 图标数据：让窗口/托盘/菜单用同一张图
chmod 644 "$STAGE/resources/app/assets/"* 2>/dev/null || true

# ---------- 安装到目标位置 ----------
mkdir -p "$PREFIX"
if [ -e "$DEST" ]; then
  if [ -f "$DEST/resources/app/package.json" ] && grep -q '"name": "work-schedule"' "$DEST/resources/app/package.json"; then
    rm -rf "$DEST"
  else
    echo "目标目录已存在且不是工作日程：$DEST，已中止" >&2
    rm -rf "$STAGE"
    exit 1
  fi
fi
mv "$STAGE" "$DEST"

# ---------- 安装主题图标（KDE/GNOME 菜单都按主题图标名取图，避免绝对路径被缓存成旧图） ----------
for size in $ICON_SIZES; do
  src="$ROOT/assets/icons/${size}.png"
  [ -f "$src" ] || continue
  mkdir -p "$ICON_DIR/${size}x${size}/apps"
  cp "$src" "$ICON_DIR/${size}x${size}/apps/$APP_ID.png"
done
if [ -f "$ROOT/assets/icon.svg" ]; then
  mkdir -p "$ICON_DIR/scalable/apps"
  cp "$ROOT/assets/icon.svg" "$ICON_DIR/scalable/apps/$APP_ID.svg"
fi

# ---------- 创建菜单项 ----------
mkdir -p "$APPS_DIR"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=$APP_NAME
Name[en]=Work Schedule
GenericName=日程便签
Comment=记录某天几点到几点做什么：桌面便签常驻，到点自动提醒
Exec="$DEST/start.sh"
Icon=$APP_ID
Terminal=false
Categories=Office;Calendar;
Keywords=日程;便签;提醒;待办;值班;schedule;note;reminder;
StartupNotify=false
StartupWMClass=$APP_ID
EOF
chmod 644 "$DESKTOP_FILE"

if command -v desktop-file-validate >/dev/null 2>&1; then
  if ! desktop-file-validate "$DESKTOP_FILE"; then
    echo "提示：菜单文件校验有警告，可继续使用" >&2
  fi
fi
refresh_menu

echo "安装完成："
echo "  程序目录：$DEST"
echo "  菜单入口：$DESKTOP_FILE（应用菜单里搜索“工作日程”即可）"
echo "  主题图标：$ICON_DIR/<尺寸>/apps/$APP_ID.png"
echo "  启动命令：$DEST/start.sh"
echo "  数据目录：$DATA_DIR"
