#!/usr/bin/env bash
# Give realm users that have NO password yet a temporary initial password.
#
# The realm import deliberately seeds no credentials: committed passwords are
# public, and a seeded password that misses the realm password policy aborts
# the import and stops Keycloak from starting. Instead, after Keycloak is up,
# this sets KEYCLOAK_INITIAL_PASSWORD (from .env) as a *temporary* password on
# each listed user that has no credential. Users already holding a password are
# never touched, so re-running on every deploy is safe. Each user must replace
# the password (and enrol TOTP where required) at first sign-in.
#
# Usage: KEYCLOAK_INITIAL_PASSWORD='...' set-initial-passwords.sh [user ...]
set -euo pipefail

REALM="${KEYCLOAK_REALM:-safelytold}"
SERVICE="${KEYCLOAK_SERVICE:-keycloak}"
ADMIN_USER="${KEYCLOAK_ADMIN_USERNAME:-admin}"
ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin_dev_only}"
INITIAL="${KEYCLOAK_INITIAL_PASSWORD:-}"
USERS=("$@")
[ ${#USERS[@]} -gt 0 ] || USERS=(michael.kateregga local-admin)

if [ -z "$INITIAL" ]; then
  echo "[keycloak] KEYCLOAK_INITIAL_PASSWORD is not set; skipping initial passwords." >&2
  echo "[keycloak] Users without a password can be given one in the admin console." >&2
  exit 0
fi

kcadm() {
  docker compose exec -T "$SERVICE" /opt/keycloak/bin/kcadm.sh "$@" --config /tmp/kcadm.config
}

kcadm config credentials --server http://localhost:8080 --realm master \
  --user "$ADMIN_USER" --password "$ADMIN_PASSWORD" >/dev/null

for username in "${USERS[@]}"; do
  id="$(kcadm get users -r "$REALM" -q "username=${username}" -q exact=true --fields id --format csv --noquotes | tr -d '\r' | head -n1)"
  if [ -z "$id" ]; then
    echo "[keycloak] ${username}: not in realm ${REALM}; skipped"
    continue
  fi
  if kcadm get "users/${id}/credentials" -r "$REALM" --fields type | grep -q '"password"'; then
    echo "[keycloak] ${username}: already has a password; unchanged"
    continue
  fi
  # Keycloak enforces the realm password policy here; a weak value fails loudly.
  kcadm set-password -r "$REALM" --username "$username" --new-password "$INITIAL" --temporary
  echo "[keycloak] ${username}: temporary password set (must be changed at first sign-in)"
done
