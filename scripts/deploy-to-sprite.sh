#!/usr/bin/env bash
# Deploy EcErrands Voice Dispatcher onto a Fly.io Sprites 2 Sprite.
# The owner runs this. It does not publish anything to Grok Build.
#
# Required:
#   FLY_ORG     Sprites 2 organization slug
# Optional:
#   REPO_URL    public git URL of this project
#               default: https://github.com/Charlo-tech/hackmas-ecerrands.git
#   SPRITE_NAME default: ecerrands
#   Connection ids and other env vars may be exported before running.
set -euo pipefail

ORG="${FLY_ORG:?Set FLY_ORG to your Sprites 2 organization slug}"
SPRITE="${SPRITE_NAME:-ecerrands}"
REPO_URL="${REPO_URL:-https://github.com/Charlo-tech/hackmas-ecerrands.git}"
APP_DIR="/home/sprite/ecerrands"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing $1. Install flyctl v0.5.34 or later: https://fly.io/docs/flyctl/install/"
    exit 1
  }
}

need fly
need ssh

echo "Creating Sprite ${SPRITE} in ${ORG} (no-op if it already exists)..."
fly sprites create -o "$ORG" "$SPRITE" --skip-console || true

echo "Copying code, installing Node 22 if needed, and installing the app..."
fly sprites exec -o "$ORG" -s "$SPRITE" --timeout 8m -- sh -lc "
  set -eu
  if ! command -v node >/dev/null 2>&1 || [ \"\$(node -p 'process.versions.node.split(\".\")[0]')\" -lt 22 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
  if [ -d '${APP_DIR}/.git' ]; then
    git -C '${APP_DIR}' pull --ff-only
  else
    rm -rf '${APP_DIR}'
    git clone '${REPO_URL}' '${APP_DIR}'
  fi
  cd '${APP_DIR}'
  npm install
"

ENV_FILE="$(mktemp)"
{
  echo "PORT=8080"
  echo "HOST=0.0.0.0"
  echo "DATA_DIR=${APP_DIR}/data"
  echo "GATEWAY_BASE_URL=${GATEWAY_BASE_URL:-http://sprite.internal/v1/gateway}"
  echo "DEEPGRAM_CONNECTION_ID=${DEEPGRAM_CONNECTION_ID:-}"
  echo "BOX_CONNECTION_ID=${BOX_CONNECTION_ID:-}"
  echo "BOX_PARENT_FOLDER_ID=${BOX_PARENT_FOLDER_ID:-0}"
  echo "PINECONE_CONNECTION_ID=${PINECONE_CONNECTION_ID:-}"
  echo "PINECONE_INDEX=${PINECONE_INDEX:-ecerrands}"
  echo "PINECONE_NAMESPACE=${PINECONE_NAMESPACE:-orders}"
  echo "OPENAI_CONNECTION_ID=${OPENAI_CONNECTION_ID:-}"
  echo "ANTHROPIC_CONNECTION_ID=${ANTHROPIC_CONNECTION_ID:-}"
  echo "OPENROUTER_CONNECTION_ID=${OPENROUTER_CONNECTION_ID:-}"
  echo "DEMO_DELIVERY_SECONDS=${DEMO_DELIVERY_SECONDS:-90}"
} > "$ENV_FILE"

echo "Writing connection ids to the Sprite. Partner API keys are never copied."
fly sprites file push -o "$ORG" -s "$SPRITE" "$ENV_FILE" /tmp/ecerrands.env
fly sprites exec -o "$ORG" -s "$SPRITE" -- sh -lc "mv /tmp/ecerrands.env '${APP_DIR}/.env' && chown sprite:sprite '${APP_DIR}/.env' || true"
rm -f "$ENV_FILE"

echo "Registering the HTTP service on port 8080..."
fly sprites services register -o "$ORG" -s "$SPRITE" http --port 8080 --protocol http --restart always --cwd "$APP_DIR" -- npm start

echo "Making the Sprite URL public so judges can open the demo..."
fly sprites config update -o "$ORG" "$SPRITE" --url-auth public

echo
echo "Sprite URL:"
fly sprites url -o "$ORG" "$SPRITE" || fly sprites info -o "$ORG" "$SPRITE"
echo
echo "Inside the Sprite, confirm connectors with:"
echo "  sprite-env connectors find deepgram"
echo "  sprite-env connectors find box"
echo "  sprite-env connectors find pinecone"
echo "A connector with no access policy denies every Sprite. Grant this Sprite by name prefix or label before expecting live calls."
