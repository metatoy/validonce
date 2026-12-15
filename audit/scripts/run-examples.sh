#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
#
# Audits the ten built example forms, one server and one browser at a time, and writes one report
# per form into <out dir>. Needs the forms built (their dist folders) and `audit/dist/cli.js` built.
# Usage: audit/scripts/run-examples.sh <out dir>
set -u
out="$(mkdir -p "${1:?usage: run-examples.sh <out dir>}" && cd "$1" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
sc="$here/../scenarios/examples"
stub_port=5080

stub_pid=""
srv_pid=""
cleanup() {
  [ -n "$srv_pid" ] && kill "$srv_pid" 2>/dev/null
  [ -n "$stub_pid" ] && kill "$stub_pid" 2>/dev/null
  return 0
}
trap cleanup EXIT

wait_for() { for _ in $(seq 1 60); do curl -s -o /dev/null "$1" && return 0; sleep 0.5; done; return 1; }

node "$sc/stub.mjs" "$stub_port" > "$out/stub.log" 2>&1 &
stub_pid=$!
wait_for "http://127.0.0.1:$stub_port/" || { echo "stub did not start"; cat "$out/stub.log"; exit 1; }

# id  dist folder  port
forms="
react-form $repo/examples/react-form/dist 5312
tanstack-form $repo/examples/tanstack-form/dist 5313
dom-form $repo/examples/dom-form/dist 5311
vue-form $repo/examples/vue-form/dist 5314
angular-form $repo/examples/angular-form/dist/browser 5315
frame-react $repo/examples/playground/frames/react/dist 5201
frame-vue $repo/examples/playground/frames/vue/dist 5202
frame-dom $repo/examples/playground/frames/dom/dist 5203
frame-angular $repo/examples/playground/frames/angular/dist 5204
frame-tanstack $repo/examples/playground/frames/tanstack/dist 5205
"
fail=0
while read -r id dist port; do
  [ -z "$id" ] && continue
  node "$sc/serve.mjs" "$dist" "$port" "$stub_port" > "$out/$id.server.log" 2>&1 &
  srv_pid=$!
  if ! wait_for "http://127.0.0.1:$port/"; then echo "$id: server did not start"; fail=1; kill "$srv_pid" 2>/dev/null; srv_pid=""; continue; fi
  url="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).url)' "$sc/$id.json")"
  echo "== $id $url"
  node "$here/../dist/cli.js" "$url" --scenario "$sc/$id.json" --out "$out/$id.json" --settle-ms 400 || { echo "$id: audit failed"; fail=1; }
  kill "$srv_pid" 2>/dev/null; wait "$srv_pid" 2>/dev/null; srv_pid=""
done <<< "$forms"
exit "$fail"
