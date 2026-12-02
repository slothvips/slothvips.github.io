#!/usr/bin/env bash
# 构建并推送到 gh-pages 分支，GitHub Pages 从该分支发布
set -euo pipefail
cd "$(dirname "$0")"
project_root=$PWD

if [[ -n "$(git status --porcelain)" ]]; then
  echo "发布中止：请先提交本地改动。" >&2
  exit 1
fi

pnpm verify

mkdir -p "$project_root/cache"
tmp=$(mktemp -d "$project_root/cache/deploy.XXXXXX")
trap 'rm -r -- "$tmp"' EXIT
cp -r dist/. "$tmp"
cd "$tmp"
git init -q -b gh-pages
touch .nojekyll
git add -A
if [[ -n "$(git -C "$project_root" status --porcelain)" ]]; then
  echo "发布中止：验证生成了未提交改动，请检查并提交后重试。" >&2
  exit 1
fi
git commit -q -m "deploy: $(date '+%Y-%m-%d %H:%M')"
git push -q --force https://github.com/slothvips/slothvips.github.io.git gh-pages
echo "已发布：https://slothvips.github.io"
