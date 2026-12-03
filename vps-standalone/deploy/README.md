# Stage Left — personal VPS app

This is the Stage Left app extracted from `ppatt538/Tech-Hub-Portal`.
It is separate from Tech Hub, is for one person, and starts with an empty desk.
No records were imported and the original app was not modified.

## What is ready

- The existing cards, agenda, themes, search, chat history, undo and image-upload
  interface, plus manual card creation when AI is not configured.
- The built-in AI card-capture system prompt is editable from Settings and
  persists in PostgreSQL; restore the original prompt at any time.
- PostgreSQL persistence, retaining the source app's database technology.
- Independent token sign-in with secure, HttpOnly browser sessions.
- A single Node process for the compiled frontend and API.
- VPS token-generation utility, explicit SQL setup, Nginx and systemd examples.

**Not deployed:** Building this release does not change your VPS, DNS, reverse
proxy or GitHub repository. You must configure private access before the desk
can open. No default token, public-data mode or authentication bypass exists.

## Security model

Your VPS agent generates a **new, separate Stage Left owner token** with 32
cryptographically random bytes. Do not reuse Workout Tracker's token.

Enter the token into Stage Left's sign-in form over HTTPS. It is sent once
to the server, checked in constant time against its SHA-256 hash, and exchanged
for an opaque, seven-day browser session. The application does not save the
owner token in browser localStorage or sessionStorage. Sessions are stored in
PostgreSQL using only their hashes.

The session cookie is `__Host-stageleft_session`, Secure, HttpOnly, Path=/,
and SameSite=Strict on the VPS. Cookie-authenticated changes require the
configured same-origin Origin header. Sign-in is rate limited (10 attempts
per IP per 15 minutes, plus an aggregate limit). Server configuration is
required; missing or invalid configuration keeps every private endpoint locked.

Signing out deletes that device's session on the server. Rotating the owner
token or session secret and restarting the service invalidates all existing
browser sessions. Other devices must sign in again after seven days or a
rotation. This is personal bearer-credential security, not multi-user
accounts, MFA, or an email recovery system.

Separately created **API access tokens** authenticate agents with
`Authorization: Bearer ...`. Read-only tokens cannot write; even read/write
tokens cannot list, create or revoke credentials. Manage them from the owner's
signed-in app. They are independent credentials: rotating the owner token
does **not** revoke API tokens. Revoke any unwanted API tokens separately.

## Daily AI context and cost limits

Conversation history remains stored and readable. Only messages from the current
local calendar day are reused as AI input. The browser supplies an IANA timezone;
invalid or missing timezones use **UTC**, never the server's implicit timezone.
A midnight reset changes context selection only; it does not delete anything.

Both capture and web research reuse at most **10 messages including the current
request**, with a **16,000-byte budget** for their serialized JSON (UTF-8).
Older messages are omitted whole, not silently shortened. The current message is
always retained in full; if its JSON-encoded message exceeds **12,000 bytes**, the
server returns an explicit error before saving it or contacting the AI.

Capture also sends a separately bounded **20,000-byte serialized card context**,
with at most **30 cards**. It considers up to 100 candidates, preferring title
matches to the request, then recent updates. Cards that cannot fit in full have
their notes and payload omitted and are explicitly marked incomplete/read-only.
AI updates, moves and deletions are accepted only for cards included in full;
the server checks that those cards have not changed before applying the batch.
Use the card editor directly for cards too large for AI context.

These are **byte limits, not exact token counts**. System instructions (including
your custom prompt), message framing, attachment URL context, provider-managed
web-search context, and generated output are separate. Each AI call still permits
up to 8,192 output tokens; a live search may use both a capture/classification call
and a research call. No additional paid summarization calls are made.

## Build the release

In the source repository with Node.js 22.13+ and pnpm installed:

```sh
pnpm install --frozen-lockfile
pnpm build:vps
```

The generated release is `generated-artifacts/stageleft-vps.tar.gz`.
It contains the compiled server and client, not credentials or personal data.
The release runs with Node alone; no Replit runtime or pnpm installation is
needed on the VPS to run the bundle.

## Instructions for your VPS agent

Adapt paths and service configuration to your host. Do not overwrite another
app or its proxy settings. Keep the existing Tech Hub and Workout Tracker
installations unchanged.

1. **Install the release and service account.**
   Create an unprivileged `stageleft` account. Extract the release to
   `/opt/stageleft` so `/opt/stageleft/server/index.mjs` exists.
   Create `/var/lib/stageleft/uploads` owned by the service account with
   restrictive permissions. Keep uploaded files outside the release folder.

2. **Create a dedicated PostgreSQL database/user.**
   Do not point this app at Tech Hub's database. Apply `deploy/schema.sql`
   explicitly to the new database using `psql`. It creates empty tables;
   application startup does not run database migrations. When upgrading a
   previous extraction, apply the schema before restarting to add sessions and saved prompt settings.

3. **Create the private runtime configuration.**
   Copy `.env.example` to `/etc/stageleft/stageleft.env`, readable only by
   the administrator/service account. Set `DATABASE_URL` privately and set:

   ```text
   NODE_ENV=production
   HOST=127.0.0.1
   PORT=4289
   STAGELEFT_PUBLIC_DIR=/opt/stageleft/public
   STAGELEFT_UPLOAD_DIR=/var/lib/stageleft/uploads
   USER_TZ=America/New_York
   ```

   Configure `OPENAI_API_KEY` privately if you want AI chat and live research.
   `OPENAI_MODEL` defaults to `gpt-5.4-mini` with a direct API key and is
   configurable. AI usage is billed by your provider. AI configuration is
   optional; manual card capture/editing remains available.

4. **Generate the owner token on the VPS.**
   Replace the example domain with the real Stage Left HTTPS address:

   ```sh
   node /opt/stageleft/create-access-token.mjs \
     --token-file /etc/stageleft/owner.token \
     --env-file /etc/stageleft/stageleft.env \
     --origin https://stageleft.example.com
   ```

   This writes the owner token to a private mode-0600 file and updates the
   environment file with its hash, a new session secret and the public origin.
   It preserves unrelated settings and prints no credentials. Do not pass the
   token in a command argument, URL, logs or chat. Transfer the token to your
   password manager through a private channel; enter it into the sign-in form.
   Keep the credential files outside the web-served directory.

5. **Configure HTTPS and start the service.**
   Obtain a certificate for the actual hostname. Adapt `deploy/nginx.conf`
   and `deploy/stageleft.service`, checking the Node binary path. The Nginx
   example forwards only to loopback, replaces incoming forwarded headers,
   and forwards `X-Forwarded-Proto: https`. The server trusts only a loopback
   proxy. Keep PostgreSQL and port 4289 inaccessible from the public network.
   The systemd unit loads `/etc/stageleft/stageleft.env` directly. Enable and
   start the service after reviewing the configuration.

6. **Verify before relying on it.**
   Check correct and incorrect sign-in, sign-out, rejection of unauthenticated
   API and image requests, card saves across a restart, persistent images,
   and any configured AI. The automated source checks do not establish that
   your particular VPS proxy, domain and permissions are correctly configured.

For running a release manually instead of systemd, copy `.env.example` to a
private `.env` in the release directory and configure it as above, then use
`npm start`. Do not put a real `.env` into Git or serve the release root as
static files; only `public/` is web content.

## Rotate a lost or compromised owner token

On the VPS:

```sh
node /opt/stageleft/create-access-token.mjs \
  --token-file /etc/stageleft/owner.token \
  --env-file /etc/stageleft/stageleft.env \
  --origin https://stageleft.example.com \
  --rotate
sudo systemctl restart stageleft
```

Both token and session secret are replaced. Old browser sessions and the old
owner token stop working after the restart. Retrieve the new token privately.
To sign out one device without rotating, use its Settings → Sign out.

## Development preview

The Replit preview has its own first-run access setup screen. Paste a fresh
43-character Stage Left token or choose **Generate a preview token**. The
generated token is displayed once and can be copied or saved as a file. The
preview stores only its hash in its development database. This does not change
the VPS credential or runtime configuration. Do not reuse the VPS token or
the token previously posted in chat.

First setup is a one-time claim for this private preview link; later visitors
cannot replace its token. If the generated token is lost, contact the project
owner before resetting preview setup. Production VPS deployments do not allow
database-based first-run setup and still require an explicitly configured
access-token hash, session secret and HTTPS origin.

For embedded development previews only, the secure session cookie uses
SameSite=None and Partitioned instead of the VPS's SameSite=Strict.
The server still enforces same-origin writes. Browsers without partitioned
cookie support may require opening the preview in its own tab.

Preview AI uses the configured managed AI connection. VPS AI uses the
server's own key; Replit-only keys are not copied into the release.

## Data and operating limitations

### Agent Tasks and your external VPS agent

In **New card**, choose **Agent Tasks**. The top **Request** is written by the
owner; the bottom **Response** is read-only in the app and written by your
external agent. New tasks start **Active**. The owner can change the status to
**Active**, **Ready for Review**, **Complete**, or **On Hold**.

Creating a card does **not** execute a job, call the built-in AI, or install a
worker. Configure your VPS agent separately to read and respond to tasks.
The built-in chat assistant can record a task, but must not fabricate the
external agent's response or claim it has run.

Use an existing scoped API token from **Settings → API tokens**. A `read` token
can list tasks; the responding agent needs `read,write`. These tokens have the
existing desk-wide scope, not access limited to Agent Tasks; keep them private.
Never use the owner sign-in token as an API Bearer credential.

The existing authenticated `/api/stageleft/objects` API uses:

| Field | Meaning |
| --- | --- |
| `type` | `agent_task` |
| `notes` | Owner's Request, Markdown text or null |
| `payload.response` | Agent's Response, Markdown text; empty string means no response |
| `status` | `active`, `ready_for_review`, `done`, or `on_hold` |
| `completed_at` | Set on Complete (`done`), cleared when reopened |

`notes` and `payload.response` each accept at most 200,000 characters.
Request and Response are both searchable. Existing card types and data need
no database migration for this addition.

For example, with your app's HTTPS origin in `STAGELEFT_ORIGIN` and a private
scoped token in `STAGELEFT_AGENT_TOKEN`:

```sh
# All Active tasks, including ones outside Today.
curl --fail --silent --show-error \
  -H "Authorization: Bearer $STAGELEFT_AGENT_TOKEN" \
  "$STAGELEFT_ORIGIN/api/stageleft/objects?bucket=all&type=agent_task&status=active"

# Re-read the chosen task before working on it.
curl --fail --silent --show-error \
  -H "Authorization: Bearer $STAGELEFT_AGENT_TOKEN" \
  "$STAGELEFT_ORIGIN/api/stageleft/objects/$TASK_ID"

# Reply using only the fields the agent owns. Do NOT echo a stale notes/title.
# Use a JSON file for long responses so quotes/newlines are escaped correctly.
curl --fail --silent --show-error -X PATCH \
  -H "Authorization: Bearer $STAGELEFT_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"payload":{"response":"## Result\nWork completed. Please review."},"status":"ready_for_review"}' \
  "$STAGELEFT_ORIGIN/api/stageleft/objects/$TASK_ID"
```

PATCH shallow-merges payload fields and preserves omitted top-level fields:
posting a Response does not replace the Request, and editing a Request does not
replace the Response. Clear a Response explicitly with `{"payload":{"response":""}}`.
The desk polls for external updates about once a minute and refreshes on window
focus; an open task shows new responses without replacing an unsaved Request.
Complete tasks follow the existing completed-card rollover/archive rules.

Run only one worker per task and record processed task IDs/versions in your
agent. This API does not claim jobs, provide exactly-once execution, or prevent
two workers from processing the same Active card. Recheck status before replying
so you do not overwrite an owner's On Hold/Complete decision.

### Browser dictation

Voice input uses the browser's built-in Speech Recognition API, when supported.
Tap the microphone to start, and tap again to stop. Dictation attempts to wait
about **five seconds after speech ends**; short browser-ended recognition sessions
are restarted within that deadline, preserving accumulated text. No-speech
restarts are bounded, and each recording has a five-minute safety limit.
Stopping keeps the displayed final/interim words in the composer for review.
Nothing is sent to Stage Left's AI until you explicitly press Send.

Silence timing is best-effort: browsers control recognition events and may end
sessions early or delay results, especially on mobile, in embedded previews,
or in background tabs. Recognition may use the browser vendor's online speech
service; this is not an offline recording/transcription implementation. Permission,
network and audio-device errors stop recognition instead of silently retrying.
Use typing if your browser does not support speech recognition.

The PostgreSQL database and upload directory are persistent data. The release
archive is code, not a data backup. Arrange independent VPS database and file
backups. Never keep the live database in a synchronized OneDrive folder.

Gather was a hosting reference, not a source for every feature. This app does
not implement Gather's offline-first storage or conflict-sync protocol.
Devices use the same server-backed desk and refresh when the page regains
focus and periodically while open.

Source security checks: `pnpm test:access`. Full typecheck: `pnpm typecheck`.
