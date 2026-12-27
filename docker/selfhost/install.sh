#!/bin/sh
# Installs Wafflebase on this machine with Docker Compose, or upgrades it.
#
#   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh
#   ./install.sh --domain office.example.com --email you@example.com
#
# Run it as often as you like. It writes secrets to `.env` only where a value
# is missing, and changes the address only when you pass one.
# Guide: https://wafflebase.io/docs/developers/self-hosting/docker-compose
set -eu

usage() {
  cat <<'USAGE'
Usage: install.sh [options]

  --domain NAME    serve https://NAME on ports 80 and 443
  --port PORT      serve http://localhost:PORT (default 8080)
  --email ADDRESS  email of the first account (default admin@example.com)
  --version TAG    release to run, such as v0.7.4 (default latest)
  --dir PATH       where to keep the files (default ./wafflebase, or this
                   script's directory in a checkout)
  --build          build the images from this checkout instead of pulling them

The first four can also be set as WAFFLEBASE_DOMAIN, WAFFLEBASE_PORT,
WAFFLEBASE_ADMIN_EMAIL and WAFFLEBASE_VERSION.
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

# One function, called on the last line: a download cut short runs nothing.
main() {

domain=${WAFFLEBASE_DOMAIN:-}
port=${WAFFLEBASE_PORT:-}
email=${WAFFLEBASE_ADMIN_EMAIL:-}
version=${WAFFLEBASE_VERSION:-}
dir=
build=
domain_flag=
port_flag=
# Compose prefers these to `.env`, which is the one place settings live.
unset COMPOSE_FILE COMPOSE_PROJECT_NAME WAFFLEBASE_VERSION

while [ $# -gt 0 ]; do
  case $1 in
    --domain | --port | --email | --version | --dir)
      [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
      case $1 in
        --domain) domain_flag=$2 ;;
        --port) port_flag=$2 ;;
        --email) email=$2 ;;
        --version) version=$2 ;;
        --dir) dir=$2 ;;
      esac
      shift 2
      ;;
    --build) build=1 && shift ;;
    -h | --help) usage && exit 0 ;;
    *) usage >&2 && die "unknown option: $1" ;;
  esac
done

# A flag of either kind replaces both variables.
if [ -n "$domain_flag$port_flag" ]; then
  domain=$domain_flag
  port=$port_flag
fi
[ -z "$domain" ] || [ -z "$port" ] || die "use a domain or a port, not both: a domain is served on 80 and 443"
case $domain in
  *[!A-Za-z0-9.-]* | .* | *. | -*) die "--domain takes a bare name such as office.example.com" ;;
esac
case $port in
  *[!0-9]*) die "--port takes a number" ;;
esac
case $email in
  '' | ?*@?*) ;;
  *) die "--email takes an email address" ;;
esac
case $email in
  *[!A-Za-z0-9.@_+-]*) die "--email has a character this script does not accept" ;;
esac
case $version in
  *[!A-Za-z0-9._-]*) die "--version takes an image tag such as v0.7.4" ;;
esac

# --- Requirements -------------------------------------------------------------

command -v docker >/dev/null 2>&1 ||
  die "Docker is not installed. See https://docs.docker.com/get-docker/"
compose_version=$(docker compose version --short 2>/dev/null) ||
  die "the Docker Compose plugin is missing. See https://docs.docker.com/compose/install/"
docker info >/dev/null 2>&1 ||
  die "cannot reach the Docker daemon. Is it running, and may this user use it?"
# Optional env files need Compose 2.24.
printf '%s\n' "$compose_version" | awk -F. '
  { sub(/^v/, "", $1); exit !($1 > 2 || ($1 == 2 && $2 + 0 >= 24)) }' ||
  die "Docker Compose $compose_version is too old; 2.24 or later is needed"

# --- Files --------------------------------------------------------------------

# Read from `.env` without running it: it is data, not a script.
get() { [ ! -f .env ] || sed -n "s/^$1=//p" .env | tail -n 1; }

# Replaces the line of a key, or adds it.
put() {
  tmp=$(mktemp ./.env.XXXXXX)
  if ! KEY=$1 VALUE=$2 awk '
    BEGIN { key = ENVIRON["KEY"]; line = key "=" ENVIRON["VALUE"] }
    index($0, key "=") == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }' .env >"$tmp"; then
    rm -f "$tmp"
    die "could not write .env"
  fi
  chmod 600 "$tmp"
  mv "$tmp" .env
}

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$source_url/$1" -o "$1.new"
  else
    wget -qO "$1.new" "$source_url/$1"
  fi || {
    rm -f "$1.new"
    die "could not download $source_url/$1"
  }
  mv "$1.new" "$1"
}

here=
case $0 in
  *install.sh) here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd) ;;
esac
if [ -z "$dir" ] && [ -n "$here" ] && [ -f "$here/compose.yaml" ]; then
  cd "$here"
else
  [ -z "$build" ] || die "--build works only in a checkout: docker/selfhost/install.sh --build"
  mkdir -p "${dir:-wafflebase}"
  cd "${dir:-wafflebase}"
  # The files of the version that will run.
  ref=${version:-$(get WAFFLEBASE_VERSION)}
  case $ref in '' | latest) ref=main ;; esac
  source_url=${WAFFLEBASE_SOURCE_URL:-https://raw.githubusercontent.com/wafflebase/wafflebase/$ref/docker/selfhost}
  for file in compose.yaml compose.https.yaml .env.example; do fetch "$file"; done
fi

# --- Settings -----------------------------------------------------------------

project=wafflebase-selfhost
if docker volume inspect "${project}_postgres-data" >/dev/null 2>&1; then
  installed=1
else
  installed=
fi

umask 077
if [ ! -f .env ]; then
  # New secrets would not open the old databases.
  [ -z "$installed" ] ||
    die "this machine has Wafflebase data but $(pwd)/.env is missing. Run this where you installed it, or restore .env from a backup"
  cp .env.example .env
  [ -n "$domain" ] || port=${port:-8080}
fi
chmod 600 .env

# The list without the https file, so that a file of the operator's own stays.
compose_files() {
  files=$(get COMPOSE_FILE | sed 's/:compose\.https\.yaml//')
  printf '%s' "${files:-compose.yaml}"
}

if [ -n "$domain" ]; then
  put PUBLIC_URL "https://$domain"
  put HTTP_BIND 80
  put SITE_ADDRESS "$domain"
  put COMPOSE_FILE "$(compose_files):compose.https.yaml"
elif [ -n "$port" ]; then
  put PUBLIC_URL "http://localhost:$port"
  put HTTP_BIND "127.0.0.1:$port"
  put SITE_ADDRESS :8080
  put COMPOSE_FILE "$(compose_files)"
fi
[ -z "$version" ] || put WAFFLEBASE_VERSION "$version"
if [ -n "$email" ]; then
  if [ -z "$installed" ]; then
    put LOCAL_ADMIN_EMAIL "$email"
  elif [ "$email" != "$(get LOCAL_ADMIN_EMAIL)" ]; then
    say "The first account already exists, so --email was ignored."
  fi
fi

random_hex() { od -An -v -N "$1" -tx1 /dev/urandom | tr -d ' \n'; }
for key in POSTGRES_PASSWORD MONGO_PASSWORD MINIO_PASSWORD YORKIE_ADMIN_PASSWORD \
  YORKIE_BACKEND_SECRET_KEY JWT_SECRET JWT_REFRESH_SECRET \
  DATASOURCE_ENCRYPTION_KEY WAFFLEBASE_SECRETS_ENCRYPTION_KEY; do
  [ -n "$(get $key)" ] || put $key "$(random_hex 32)"
done
[ -n "$(get LOCAL_ADMIN_PASSWORD)" ] || put LOCAL_ADMIN_PASSWORD "$(random_hex 12)"

# --- Start --------------------------------------------------------------------

# Docker itself answers whether the port is free, before anything is started.
check_port() {
  docker run --rm --entrypoint true -p "$1:8080" "$2" >/dev/null 2>.port-check && {
    rm -f .port-check
    return
  }
  reason=$(cat .port-check)
  rm -f .port-check
  case $reason in
    *'already allocated'* | *'already in use'* | *'not available'* | *'Only one usage'*)
      if [ "$(get SITE_ADDRESS)" = :8080 ]; then
        die "port ${1##*:} is taken by another program. Pick another one: --port 8090"
      fi
      die "port $1 is taken by another program. A domain needs both 80 and 443; stop that program, or see \"Use your own reverse proxy\" in the guide"
      ;;
    *) die "$reason" ;;
  esac
}

if [ -z "$(docker compose ps -q --status running web)" ]; then
  docker compose pull --quiet yorkie
  probe=$(docker compose config --images | grep yorkieteam/yorkie: | head -n 1)
  check_port "$(get HTTP_BIND)" "$probe"
  case $(get COMPOSE_FILE) in *https*) check_port 443 "$probe" ;; esac
fi

if [ -n "$build" ]; then
  say "Building the images. This takes a while."
  # One at a time: together they need more memory than a small machine has.
  for service in backend web; do
    COMPOSE_FILE=$(get COMPOSE_FILE):compose.build.yaml docker compose build "$service"
  done
else
  say "Downloading the images."
  docker compose pull --quiet
fi

failed() {
  docker compose ps -a >&2 || true
  die "$1. See what went wrong: cd $(pwd) && docker compose logs migrate backend yorkie web"
}

say "Starting."
docker compose up -d --remove-orphans || failed "a service did not start"
tries=0
until [ "$(docker compose ps --format '{{.Health}}' web)" = healthy ]; do
  tries=$((tries + 1))
  [ $tries -lt 60 ] || failed "Wafflebase did not become ready in two minutes"
  sleep 2
done

say ""
say "Wafflebase is running."
say ""
say "  URL       $(get PUBLIC_URL)"
say "  Email     $(get LOCAL_ADMIN_EMAIL)"
if [ -z "$installed" ]; then
  say "  Password  $(get LOCAL_ADMIN_PASSWORD)"
else
  say "  Password  unchanged; the first one is LOCAL_ADMIN_PASSWORD in .env"
fi
say ""
say "Settings and secrets are in $(pwd)/.env. Back it up with your data."

}

main "$@"
