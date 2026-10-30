#!/usr/bin/env bash
# Conecta el publicador con tu cuenta de Instagram: canjea el código de autorización por un token de larga duración
# y lo guarda como secreto del Worker. La clave secreta de la app se pide por teclado (no se muestra ni se guarda).
set -euo pipefail

APP_ID="${IG_APP_ID:?Define IG_APP_ID (ID de tu app de Meta)}"
REDIRECT="${IG_REDIRECT:?Define IG_REDIRECT (https://tu-dominio/oauth, el mismo que registraste en Meta)}"
CODE_FILE="$HOME/.secrets/ig-auth-code.tmp"
cd "$(dirname "$0")/.."

[ -f "$CODE_FILE" ] || { echo "Falta $CODE_FILE (el código de autorización dura poco: pide uno nuevo)."; exit 1; }
code="$(tr -d '\n' < "$CODE_FILE" | sed 's/#_$//')"

printf "Pega la clave secreta de la app de Instagram (no se verá al escribir) y pulsa Intro: "
read -rs secret
echo

json() { python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('$1',''))"; }

short="$(curl -sS https://api.instagram.com/oauth/access_token \
  -F client_id="$APP_ID" -F client_secret="$secret" -F grant_type=authorization_code \
  -F redirect_uri="$REDIRECT" -F code="$code")"
short_token="$(printf '%s' "$short" | json access_token)"
user_id="$(printf '%s' "$short" | json user_id)"
if [ -z "$short_token" ]; then
  echo "No se pudo canjear el código: $(printf '%s' "$short" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('error_message') or d.get('error',{}).get('message') or d)")"
  exit 1
fi

long="$(curl -sS "https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=$secret&access_token=$short_token")"
token="$(printf '%s' "$long" | json access_token)"
expires="$(printf '%s' "$long" | json expires_in)"
[ -n "$token" ] || { echo "No se pudo obtener el token de larga duración: $long"; exit 1; }

me="$(curl -sS "https://graph.instagram.com/v23.0/me?fields=user_id,username,account_type&access_token=$token")"
echo "Cuenta conectada: $(printf '%s' "$me" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('username'), '·', d.get('account_type'))")"
ig_id="$(printf '%s' "$me" | json user_id)"; ig_id="${ig_id:-$user_id}"

umask 077
printf '%s' "$token" > "$HOME/.secrets/instagram-autoposter-token"
printf '%s' "$token" | npx wrangler secret put IG_ACCESS_TOKEN >/dev/null
printf '%s' "$ig_id" | npx wrangler secret put IG_USER_ID >/dev/null
rm -f "$CODE_FILE"
echo "Listo: token guardado en el Worker (caduca en $((expires / 86400)) días; se renueva solo)."
echo "Copia de seguridad en ~/.secrets/instagram-autoposter-token"
