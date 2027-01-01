#!/bin/bash
# macOS: bash migrate-computer.sh [--apply] [accountId ...]
# 先退出旧版 dokod，迁移完成后只启动使用账号目录的新版。
set -euo pipefail
umask 077

root="$HOME/Library/Application Support/ai.dokod.mac"
apply=false
case "${1:-}" in
  --apply) apply=true; shift ;;
  -h|--help)
    echo 'bash migrate-computer.sh [--apply] [accountId ...]'
    echo '默认预览当前登录账号。--apply 会退出后台服务并移动目录，保留原开关。'
    exit 0 ;;
  -*) echo "未知选项 $1" >&2; exit 2 ;;
esac

if [[ $# == 0 ]]; then
  account=$(/usr/bin/plutil -extract accountId raw -expect string -o - "$root/auth.json") || {
    echo '无法读取当前账号，请传入 accountId。' >&2
    exit 1
  }
  set -- "$account"
fi

sha256() { LC_ALL=C /usr/bin/shasum -a 256 | cut -d ' ' -f 1; }

# POST /exit waits for the VM to close without changing the saved switch.
stop_daemon() {
  local socket="$root/daemon.sock" code
  [[ -S "$socket" ]] || return 0
  code=$(/usr/bin/curl -q -fsS --noproxy '*' --unix-socket "$socket" --max-time 60 \
    -X POST http://localhost/exit | /usr/bin/plutil -extract code raw -o - -)
  if [[ "$code" != OK ]]; then
    echo '后台服务未正常退出，已停止迁移。' >&2
    exit 1
  fi
}

daemon_stopped=false
for account in "$@"; do
  [[ -n "$account" ]] || { echo 'accountId 不能为空。' >&2; exit 2; }
  target="$root/owners/$(printf '%s' "$account" | sha256)/computer"
  if [[ -e "$target" || -L "$target" ]]; then
    echo "已有账号目录，保留不变 $target"
    continue
  fi

  source_dir=
  for origin in https://app.dokod.ai https://dokod.ai; do
    # The NUL separator must go directly into shasum, never a Bash variable.
    legacy="$root/owners/$(printf '%s\0%s' "$origin" "$account" | sha256)/computer"
    [[ -d "$legacy" ]] || continue
    if [[ -z "$source_dir" ]]; then
      source_dir="$legacy"
      echo "选择 $origin 的目录 $legacy"
    else
      echo "保留另一份旧目录 $legacy"
    fi
  done
  if [[ -z "$source_dir" ]]; then
    echo "未找到可迁移的旧目录，跳过 $target"
    continue
  fi
  if [[ "$apply" == false ]]; then
    echo "预览目标 $target"
    continue
  fi

  if [[ "$daemon_stopped" == false ]]; then
    stop_daemon
    daemon_stopped=true
  fi
  mkdir -p "${target%/*}"
  mv -n "$source_dir" "${target%/*}/"
  [[ ! -e "$source_dir" ]] || { echo '目标已存在，未覆盖。' >&2; exit 1; }
  echo "已迁移到 $target"
done
