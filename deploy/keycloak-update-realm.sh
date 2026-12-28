#!/usr/bin/env bash
# Brings a realm made by an older release up to date with deploy/keycloak/realm-export.json, which Keycloak reads
# only when it first creates the realm. docs/DEPLOYMENT.md, "Bring an older realm up to date", says what changes.
# Safe to run again. It asks for the password of Keycloak's own admin (the `master` realm's).
#
#   bash deploy/keycloak-update-realm.sh
#
# ENGINE=docker, KC_CONTAINER=<name> and KC_USER=<name> replace podman, natural-reader-keycloak and admin.
set -euo pipefail

ENGINE=${ENGINE:-podman}
KC_CONTAINER=${KC_CONTAINER:-natural-reader-keycloak}
KC_USER=${KC_USER:-admin}
REALM=natural-reader
SESSION=/tmp/nr-kcadm.config   # inside the container: kcadm's sign-in, removed at the end

in_keycloak() { env -u XDG_DATA_HOME "$ENGINE" exec -i -e KC_CLI_PASSWORD "$KC_CONTAINER" "$@"; }
kc() { local verb=$1; shift; in_keycloak /opt/keycloak/bin/kcadm.sh "$verb" "$@" --config "$SESSION"; }
trap 'in_keycloak rm -f "$SESSION" </dev/null || true' EXIT

read -rsp "Password of Keycloak's admin \"$KC_USER\": " KC_CLI_PASSWORD
echo
export KC_CLI_PASSWORD
in_keycloak /opt/keycloak/bin/kcadm.sh config credentials --config "$SESSION" \
  --server http://localhost:8080 --realm master --user "$KC_USER" </dev/null

echo "1. The app may call Keycloak's admin API (scope kc-admin-api on natural-reader-admin)"
client=$(kc get clients -r $REALM -q clientId=natural-reader-admin --fields id --format csv --noquotes </dev/null)
scope=$(kc get client-scopes -r $REALM --fields id,name --format csv --noquotes </dev/null | sed -n 's/,kc-admin-api$//p')
if [ -n "$client" ] && [ -n "$scope" ]; then
  kc update "clients/$client/default-client-scopes/$scope" -r $REALM </dev/null
else
  echo "   Skipped: this realm has no client natural-reader-admin, or Keycloak is older than 26.8.2 and needs no scope."
fi

echo "2. A pause after 10 wrong passwords, here and for Keycloak's own admin; new passwords of 12 characters or more"
for realm in $REALM master; do
  kc update "realms/$realm" -s bruteForceProtected=true -s permanentLockout=false -s failureFactor=10 \
    -s waitIncrementSeconds=60 -s maxFailureWaitSeconds=900 </dev/null
done
kc update realms/$REALM -s 'passwordPolicy=length(12) and notUsername and notEmail' </dev/null

echo "3. Only an admin may change an email"
who='/"name" : "email"/,/"edit" :/'   # the email attribute, up to its list of who may edit it
kc get users/profile -r $REALM </dev/null \
  | sed "$who s/\"edit\" : \\[[^]]*\\]/\"edit\" : [ \"admin\" ]/" \
  | kc update users/profile -r $REALM -f -
if ! kc get users/profile -r $REALM </dev/null | sed -n "$who p" | grep -q '"edit" : \[ "admin" \]'; then
  echo "   That didn't take. Set it by hand: Realm settings, User profile, email, untick User under who can edit." >&2
  exit 1
fi
echo "Done."
