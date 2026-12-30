# EcErrands Voice Dispatcher

A personal voice agent for **EcErrands**, a Nairobi parcel courier that works like Uber. You hold a microphone (or type), say where the parcel starts and ends, hear a fare in Kenyan shillings, confirm, and watch a reindeer rider follow the route. Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/).

Source: [github.com/Charlo-tech/hackmas-ecerrands](https://github.com/Charlo-tech/hackmas-ecerrands)

The app is meant to run on a **Fly.io Sprite**. Partner API keys never land on the Sprite. Deepgram, Box, and Pinecone are called through Sprites connectors. With no connectors at all, demo mode still books a parcel end to end.

## What it does

1. Records speech in the browser, or accepts typed text.
2. Turns audio into text with Deepgram speech-to-text.
3. Extracts pickup, drop-off, time, parcel size, recipient, and phone. An LLM connector is used when one is configured; otherwise a rule-based parser runs.
4. Asks one short follow-up if pickup or drop-off is missing.
5. Geocodes with OpenStreetMap Nominatim (Nairobi bias, cache, User-Agent) and falls back to a built-in Nairobi gazetteer. Distance and duration come from public OSRM, with a straight-line fallback.
6. Quotes a transparent KES fare and speaks it with Deepgram text-to-speech, or the browser voice if Deepgram is unset.
7. On “yes”, stores the order in SQLite, assigns the nearest sample rider, and animates that rider along the route on a Leaflet + OpenStreetMap map.
8. Writes a receipt and, after simulated delivery, a proof-of-delivery file. Both are uploaded to Box when that connector is live, and always saved on the Sprite disk.
9. Remembers orders and addresses in Pinecone when that connector is live, so “Where’s my parcel?”, “Book the same as last time”, and “Send another to Wanjiku” work. SQLite keyword search is the fallback.

The side panel shows recent orders, riders, and whether each connector is live or in fallback.

## Why keys never touch the Sprite

A Sprites connector stores the provider credential in the Fly.io organization. The Sprite calls:

```text
http://sprite.internal/v1/gateway/<provider>/<connection_id>/<provider-api-path>
```

The gateway checks the Sprite identity, applies the deny-by-default access policy, attaches the credential, and forwards the request. This app sends **no** `Authorization` header on connector calls. Environment variables hold only connection ids.

Sprites 1 used `https://api.sprites.dev/v1/gateway/...`. This project defaults to the Sprites 2 URL.

## Connector paths used

| Partner | Gateway path | Source |
| --- | --- | --- |
| Deepgram STT | `POST /v1/listen?model=nova-3&smart_format=true` | [Deepgram example connector](https://github.com/superfly/sprites-connectors/blob/main/examples/deepgram/connector.json) and [ecosystem notes](https://fly.io/sprites/ecosystem/) |
| Deepgram TTS | `POST /v1/speak?model=aura-2-thalia-en&encoding=mp3` | Same Deepgram connector (`POST /v1/speak`) |
| Box list/create | `GET /2.0/folders/{id}`, `POST /2.0/folders` | Box connector forwards folder reads and creates |
| Box upload | `POST /upload/files/content` with `attributes` then `file` | Fly community confirmation that uploads use `upload/files/content`, not `2.0/files/content` |
| Pinecone embed | `POST /embed` | Pinecone inference API; Sprites Pinecone connector “generates embeddings… with Pinecone’s hosted models” |
| Pinecone vectors | `POST /indexes/{index}/vectors/upsert`, `POST /indexes/{index}/query` | [Sprites ecosystem Pinecone notes](https://fly.io/sprites/ecosystem/) |
| OpenAI (optional LLM) | `POST /v1/chat/completions` | Ecosystem: OpenAI connector forwards `/v1/chat/completions` |
| Anthropic (optional LLM) | `POST /v1/messages` | Ecosystem: Anthropic connector forwards the Messages API |
| OpenRouter (optional LLM) | `POST /api/v1/chat/completions` | OpenRouter’s public chat path, appended after the connector id |

These paths have **not** been exercised against a live Sprite in this build environment. Confirm them on the real Sprite with the Gateway Playground or `sprite-env connectors find <provider>`.

## Architecture

```mermaid
flowchart LR
  Browser["Browser mic / text"] --> App["Node app on the Sprite :8080"]
  App --> Parser["LLM connector or rule parser"]
  App --> Geo["Nominatim + OSRM + Nairobi gazetteer"]
  App --> DB["SQLite on Sprite disk"]
  App --> GW["sprite.internal gateway"]
  GW --> DG["Deepgram STT / TTS"]
  GW --> Box["Box folders and uploads"]
  GW --> PC["Pinecone embed / upsert / query"]
  GW --> LLM["OpenAI / Anthropic / OpenRouter"]
```

## Run locally in demo mode

Needs Node.js 22 or newer. No API keys.

```bash
npm install
DEMO_MODE=1 npm start
```

Open `http://localhost:8080`. Type:

```text
Send a parcel from Westlands to Kilimani, pick up at 3pm, it's a small box, deliver to Wanjiku 0712345678
```

Then say or type `yes`. After the rider arrives, try `Where's my parcel?` and `Book the same as last time`.

```bash
npm test
```

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port, default `8080` |
| `HOST` | Bind address, default `0.0.0.0` |
| `DATA_DIR` | SQLite and receipts, default `./data` |
| `DEMO_MODE` | `1` forces every connector off |
| `GATEWAY_BASE_URL` | Default `http://sprite.internal/v1/gateway` |
| `DEEPGRAM_CONNECTION_ID` | Deepgram connector id |
| `BOX_CONNECTION_ID` | Box connector id |
| `BOX_PARENT_FOLDER_ID` | Box parent folder, default `0` |
| `PINECONE_CONNECTION_ID` | Pinecone connector id |
| `PINECONE_INDEX` | Index name, default `ecerrands` |
| `PINECONE_NAMESPACE` | Default `orders` |
| `PINECONE_INDEX_HOST` | Optional; Sprites resolves the index host by name |
| `PINECONE_CLOUD` / `PINECONE_REGION` | Used only if the app creates the index |
| `OPENAI_CONNECTION_ID` / `ANTHROPIC_CONNECTION_ID` / `OPENROUTER_CONNECTION_ID` | Optional LLM connectors |
| `OPENAI_BASE_URL` / `OPENAI_API_KEY` | Optional OpenAI-compatible fallback. Prefer a connector on a Sprite |
| `PRICE_BASE_KES`, `PRICE_PER_KM_KES`, `PRICE_SMALL_KES`, `PRICE_MEDIUM_KES`, `PRICE_LARGE_KES`, `PRICE_MIN_KES` | Fare formula |
| `DEMO_DELIVERY_SECONDS` | Simulated trip length, default `90` |

Unset connector ids degrade gracefully. Do not put Deepgram, Box, or Pinecone API keys on the Sprite.

## Create the connectors and grant the Sprite

Access policies are deny-by-default. A new connector refuses every Sprite until you grant access.

1. Open the Fly.io dashboard for the Sprites 2 organization.
2. Go to **Sprites → Connectors → Add connector**.
3. **Deepgram**: paste a Deepgram project key from [console.deepgram.com](https://console.deepgram.com). Saving the key runs a short sample transcription billed by Deepgram.
4. **Box**: continue with Box and approve file access (`root_readwrite`). Uploads, folder creates, and downloads need that grant.
5. **Pinecone**: paste a Pinecone API key that can list and describe indexes, create an index if needed, upsert, query, and call hosted embed.
6. Optional LLM: add OpenAI, Anthropic, or OpenRouter the same way.
7. Open each connector’s access settings. Turn off a blanket allow unless you mean it. Grant this Sprite by **name prefix** `ecerrands` or by a label. Save. If you set both prefix and labels, the Sprite must match both.
8. Copy each connection id into the Sprite `.env` as `DEEPGRAM_CONNECTION_ID`, `BOX_CONNECTION_ID`, and `PINECONE_CONNECTION_ID`.
9. From inside the Sprite:

```bash
sprite-env connectors find deepgram
sprite-env connectors find box
sprite-env connectors find pinecone
curl -sS http://sprite.internal/v1/gateway/list
```

`match` should be `connected`. Then restart the `http` service so the app reloads `.env`.

## Deploy to a Sprite

Install flyctl v0.5.34 or later and log in. Then:

```bash
export FLY_ORG=my-org
export DEEPGRAM_CONNECTION_ID=conn_...
export BOX_CONNECTION_ID=conn_...
export PINECONE_CONNECTION_ID=conn_...
bash scripts/deploy-to-sprite.sh
```

`REPO_URL` defaults to `https://github.com/Charlo-tech/hackmas-ecerrands.git`. Export it to deploy from a fork.

The script:

1. Creates the Sprite: `fly sprites create -o my-org ecerrands --skip-console`
2. Clones this repo onto the Sprite and runs `npm install`
3. Writes connection ids to `/home/sprite/ecerrands/.env`
4. Registers the web service:

```bash
sprite-env service register http --port 8080 --protocol http -- npm start
```

5. Makes the URL public: `fly sprites config update -o my-org ecerrands --url-auth public`

The public URL looks like `https://ecerrands-ORGCODE.sprites.app/`. Until you make it public, only organization admins can open it.

Manual equivalent, from a shell inside the Sprite (`fly sprites console -o my-org -s ecerrands`):

```bash
git clone https://github.com/Charlo-tech/hackmas-ecerrands.git /home/sprite/ecerrands
cd /home/sprite/ecerrands
npm install
# create .env with connection ids only
sprite-env service register http --port 8080 --protocol http -- npm start
```

## Two-minute demo script

1. Open the Sprite URL. Point at the sweater, snow, and the connector panel (demo or live).
2. Click **Missing pickup**. The agent asks where to collect the parcel. Type `Westlands`.
3. Click **Full order**. The agent quotes kilometres, ETA, and KES, and draws the route.
4. Click **Yes, book it**. A receipt link appears. If Box is live, the Box file id appears too.
5. Watch the reindeer move. Delivery is shortened for the demo (`DEMO_DELIVERY_SECONDS`).
6. Click **Where's my parcel?** then **Same as last time** and confirm again.
7. Mute the jingle if the room needs mercy.

## Submission blurb

EcErrands Voice Dispatcher is a Nairobi parcel-courier agent on a Fly.io Sprite: you speak a pickup and drop-off, Deepgram handles the voice, the agent quotes a shilling fare, and a rider follows the OpenStreetMap route. Receipts land in Box and past orders are remembered in Pinecone, while every partner key stays in a Sprites connector and never enters the Sprite.

## License

MIT. See `LICENSE`.
