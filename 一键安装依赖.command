#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
ROOT="$(pwd)"
TOOLS_DIR="$ROOT/.tools"
PORTABLE_NODE="$TOOLS_DIR/node"

pause_exit() {
  local code="${1:-0}"
  echo
  read -n 1 -s -r -p "按任意键退出..."
  echo
  exit "$code"
}

refresh_path() {
  if [[ -x "$PORTABLE_NODE/bin/node" ]]; then
    export PATH="$PORTABLE_NODE/bin:$PATH"
  fi
}

node_ready() {
  refresh_path
  command -v node >/dev/null 2>&1 || return 1
  command -v npm >/dev/null 2>&1 || return 1
  node "$ROOT/scripts/check-node-version.js"
}

get_lts_version() {
  local ver
  ver="$(curl -fsSL "https://nodejs.org/dist/index.json" 2>/dev/null \
    | python3 -c 'import json,sys; data=json.load(sys.stdin); print(next(x["version"].lstrip("v") for x in data if x.get("lts")))' 2>/dev/null \
    || true)"
  if [[ -z "$ver" ]]; then
    ver="22.17.0"
  fi
  echo "$ver"
}

install_portable_node() {
  echo "== 未检测到可用 Node.js，开始自动下载便携版 =="
  echo "说明：不会修改系统设置，仅下载到项目内 .tools/node/（约 30–50MB）"
  echo

  local arch version folder tarball url
  case "$(uname -m)" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64) arch="x64" ;;
    *)
      echo "[错误] 暂不支持的 Mac 架构: $(uname -m)"
      echo "请手动安装 Node.js: https://nodejs.org/"
      pause_exit 1
      ;;
  esac

  version="$(get_lts_version)"
  folder="node-v${version}-darwin-${arch}"
  tarball="${folder}.tar.gz"
  url="https://nodejs.org/dist/v${version}/${tarball}"

  mkdir -p "$TOOLS_DIR"
  rm -rf "$PORTABLE_NODE" "$TOOLS_DIR/$folder"
  echo "下载: $url"
  if ! curl -fL --retry 3 --retry-delay 2 -o "$TOOLS_DIR/$tarball" "$url"; then
    echo "[错误] 下载 Node.js 失败，请检查网络后重试"
    echo "或手动安装: https://nodejs.org/"
    pause_exit 1
  fi

  echo "解压中..."
  tar -xzf "$TOOLS_DIR/$tarball" -C "$TOOLS_DIR"
  mv "$TOOLS_DIR/$folder" "$PORTABLE_NODE"
  rm -f "$TOOLS_DIR/$tarball"
  refresh_path

  if ! node_ready; then
    echo "[错误] 便携版 Node.js 已下载，但仍无法调用 node/npm"
    pause_exit 1
  fi

  echo "已安装便携 Node: $(node -v) / npm $(npm -v)"
  echo
}

echo "== Job Submit 一键安装 & 构建 =="
echo "目录: $ROOT"
echo

if ! node_ready; then
  install_portable_node
else
  refresh_path
fi

echo "node: $(node -v)"
echo "npm:  $(npm -v)"
if [[ -x "$PORTABLE_NODE/bin/node" ]] && [[ "$(command -v node)" == "$PORTABLE_NODE/bin/node" ]]; then
  echo "来源: 项目内便携版 (.tools/node)"
else
  echo "来源: 系统已安装"
fi
echo

if [[ -x node_modules/.bin/tsc || -f node_modules/.bin/tsc ]]; then
  echo "== 跳过依赖安装：已有完整依赖（含 node_modules/.bin）=="
  echo "如需强制重装：删除 node_modules 后，再双击「一键安装依赖.command」。"
elif [[ -d node_modules ]]; then
  echo "== 检测到依赖不完整（缺少 node_modules/.bin），重新安装 =="
  if [[ -f package-lock.json ]]; then
    npm ci
  else
    npm install
  fi
elif [[ -f package-lock.json ]]; then
  echo "== 安装依赖: npm ci =="
  npm ci
else
  echo "== 安装依赖: npm install (未找到 package-lock.json) =="
  npm install
fi

echo
echo "== 运行测试: npm test =="
npm test

echo
echo "== 构建: npm run build =="
npm run build

echo
echo "完成！依赖安装、测试和构建均已通过。"
echo
echo "接下来请按下面步骤加载扩展："
echo "  1. 打开 Chrome 地址栏输入 chrome://extensions/"
echo "     （Edge 则输入 edge://extensions/）"
echo "  2. 打开右上角「开发者模式」"
echo "  3. 点击「加载未打包的扩展程序」"
echo "     （有的浏览器写的是「加载已解压的扩展程序」，点同一个按钮即可）"
echo "  4. 选择下面这个文件夹（注意是 dist，不是项目根目录）："
echo "     $ROOT/dist"
echo "  5. 加载成功后，把 Job Submit 固定到浏览器工具栏即可使用"
pause_exit 0
