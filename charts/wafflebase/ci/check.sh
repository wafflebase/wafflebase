#!/usr/bin/env bash
# Lints the chart, renders it with every ci/*-values.yaml and checks the output
# that matters. Needs helm only and never contacts a cluster. Also validates
# the manifests against the Kubernetes schemas when kubeconform is installed.
set -euo pipefail

chart=$(cd "$(dirname "$0")/.." && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
failed=0

fail() {
  echo "FAIL: $*" >&2
  failed=1
}
has() { grep -qF -- "$2" "$out/$1" || fail "$1 lacks: $2"; }
hasnt() { ! grep -qF -- "$2" "$out/$1" || fail "$1 must not contain: $2"; }
# The line after `- name: NAME` holds the value.
env_is() {
  grep -A1 -E -- "- name: $2\$" "$out/$1" | grep -qF -- "value: $3" ||
    fail "$1: $2 is not $3"
}
count() {
  local n
  n=$(grep -cE -- "$2" "$out/$1" || true)
  [ "$n" = "$3" ] || fail "$1: $n matches of '$2', expected $3"
}
refuses() {
  ! helm template wafflebase "$chart" "$@" >/dev/null 2>&1 || fail "accepted: $*"
}

for values in "$chart"/ci/*-values.yaml; do
  name=$(basename "$values" -values.yaml)
  helm lint --strict "$chart" -f "$values" >"$out/lint" || { cat "$out/lint"; fail "lint $name"; }
  helm template wafflebase "$chart" -n office -f "$values" >"$out/$name"
  if command -v kubeconform >/dev/null; then
    kubeconform -strict -summary "$out/$name" || fail "schema $name"
  fi
done

count default '^kind: StatefulSet$' 3
count default '^kind: Deployment$' 3
count default '^kind: (Ingress|NetworkPolicy)$' 0
has default 'helm.sh/resource-policy: keep'
has default 'image: docker.io/yorkieteam/wafflebase-web:v'
has default 'npx --yes prisma@6.6.0 migrate deploy'
has default 'command: [node, dist/selfhost/start.js]'
# shellcheck disable=SC2016 # Kubernetes expands it, not the shell.
has default 'value: postgresql://wafflebase:$(DATABASE_PASSWORD)@wafflebase-postgres:5432/wafflebase'
env_is default FRONTEND_URL '"http://localhost:8080"'
env_is default BACKEND_TRUST_PROXY '"1"'
env_is default WAFFLEBASE_ADMIN_IDS '"1"'
hasnt default TRUSTED_PROXIES
# Both pods must agree on the secrets, and with the Secret in the same render.
[ "$(grep checksum/secrets "$out/default" | sort -u | wc -l)" -eq 1 ] ||
  fail 'the secrets checksum differs between pods'

count external '^kind: StatefulSet$' 0
count external '^kind: NetworkPolicy$' 2
env_is external FRONTEND_URL '"https://office.example.com"'
env_is external FILE_STORAGE_ENDPOINT 'https://s3.eu-west-1.amazonaws.com'
has external 'postgres-url: postgresql://app:pw@pg.example.com:5432/app'
has external 'name: atlas'
has external 'name: s3-keys'
hasnt external wait-for-minio

count ingress '^kind: Ingress$' 1
count ingress '^kind: Secret$' 0
count ingress '^kind: NetworkPolicy$' 5
env_is ingress BACKEND_TRUST_PROXY '"1"'
env_is ingress TRUSTED_PROXIES '"10.244.0.0/16"'
has ingress '- host: office.example.com'
has ingress 'name: wafflebase-managed'
has ingress 'image: registry.example.com/yorkieteam/wafflebase:v0.8.1'
has ingress 'image: registry.example.com/library/postgres:16'
hasnt ingress 'image: docker.io'

refuses --set postgres.enabled=false
refuses --set mongo.enabled=false
refuses --set minio.enabled=false
refuses --set yorkie.replicas=2
refuses --set ingress.enabled=true --set web.trustedProxies=10.244.0.0/16
refuses --set ingress.enabled=true --set publicUrl=https://office.example.com
refuses --set publicUrl=office.example.com

[ "$failed" -eq 0 ] && echo 'chart checks passed'
exit "$failed"
