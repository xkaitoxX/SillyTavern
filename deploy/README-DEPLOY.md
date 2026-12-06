# Private SillyTavern – deployment guide

Everything custom lives in `deploy/` (plus one line in the root `.dockerignore`), so upstream
SillyTavern updates merge cleanly. Runtime data (`deploy/data`, backups, logs) is git-ignored
and also excluded from the Docker image.

## Architecture

```
Phone / PC browser
   │  HTTPS (Let's Encrypt cert, issued by Tailscale)
   ▼
https://<pc-name>.<tailnet>.ts.net     ← Tailscale Funnel (public URL, no port-forwarding)
   │
   ▼  127.0.0.1:8000 (container port is NOT exposed to LAN/internet)
┌──────────────── Docker: sillytavern (restart: unless-stopped, healthcheck) ───────────┐
│  Layer 1: HTTP Basic Auth = your account password (5 tries/min, then 429)            │
│  Layer 2: SillyTavern account login (discreet: user list hidden)                    │
│  Host whitelist: only *.ts.net + localhost  •  SSRF guard on outbound requests       │
│  Data: deploy/data  (characters, chats, memory/vectors, settings, secrets.json)      │
└───────────────────────────────────────────────────────────────────────────────────────┘
   │ API calls                                     │ optional fallback
   ▼                                               ▼
DeepSeek API (api.deepseek.com)            Ollama on the PC: http://host.docker.internal:11434
```

Later on Hetzner: identical `docker compose up -d --build`, Tailscale installed on the VPS
(`tailscale funnel --bg 8000`), Linux `scripts/backup.sh` on cron.

## First-time setup on the Windows PC

1. Install **Docker Desktop** (Settings → General → "Start Docker Desktop when you sign in" ✔).
2. Clone the fork and switch to this branch:
   `git clone -b private-deploy https://github.com/xkaitoxX/SillyTavern.git %USERPROFILE%\SillyTavern`
3. `cd %USERPROFILE%\SillyTavern\deploy` → `docker compose up -d --build` (first build ~5 min).
4. **Set the admin password** (required — accounts without a password cannot log in):
   `powershell -ExecutionPolicy Bypass -File .\scripts\set-password.ps1`
   Username is `default-user`. Use 12+ characters, and don't reuse a password from another site.
5. Open http://127.0.0.1:8000 → log in → test.
6. Install **Tailscale**, sign in, then (admin PowerShell):
   `tailscale funnel --bg 8000` → it prints your public `https://….ts.net` URL.
   (First time, Tailscale may ask you to enable HTTPS + Funnel in its admin console — click the link it prints.)
7. Scheduled backups, health checks, no-sleep: admin PowerShell →
   `powershell -ExecutionPolicy Bypass -File .\scripts\install-tasks.ps1`

## Connecting DeepSeek

API Connections (plug icon) → API: **Chat Completion** → Source: **DeepSeek** → paste your API key
(stored server-side in `data/default-user/secrets.json`, never shown back) → Model: `deepseek-flash`
(cheap) or `deepseek-v4-pro` (smarter) → **Connect**.

**Important – read before use:** DeepSeek's Terms of Use prohibit pornographic or sexually explicit
content and give "sexual chatbots" as an example. Romance / companion / flirt roleplay is fine; explicit
sexual content risks account suspension. Your chats are also processed on DeepSeek's servers in China.
For anything you want kept fully private, or explicit adult content, use a local Ollama model (below).
Nothing sent to Ollama leaves your PC.

## Adding / switching models

* **Another DeepSeek model:** same panel, pick from the Model list.
* **Local Ollama (free, private):** API: **Text Completion** → Type: **Ollama** →
  URL `http://host.docker.internal:11434`. Because the SSRF guard is on, add the Docker host range first:
  in `deploy/config/config.yaml` under `privateAddressWhitelist.allowedRanges` add `- '192.168.65.0/24'`
  (Docker Desktop's host address range), then `docker restart sillytavern`.
  Your PC (i5-1145G7, no GPU) runs 4B models at usable speed; 9B is slow; 27B is impractical.
  New model: `ollama pull <name>` on the PC, then refresh the model list.
* **Other providers** (OpenRouter, Mistral, etc.): Chat Completion → choose Source → paste key.
  Check each provider's content policy.
* Save each setup as a **Connection Profile** to switch with one click.

## Creating AI companions

* **Character Management** (ID-card icon) → **Create New Character**: name, description, personality,
  scenario, first message, example dialogue. Upload an avatar image.
* **Import**: same panel → Import → `.png` / `.json` character cards (V2/V3), or paste a URL.
  **Export**: open character → export as PNG card or JSON.
* **Group chats**: Character Management → Create Group → add members.
* **Long-term memory**: Extensions (blocks icon) → **Summarize** (rolling summary) and
  **Vector Storage** / **Data Bank** (retrieval of older messages). For lore and facts that must always
  be remembered, use **World Info / Lorebooks** linked to the character.
* **Voice**: Extensions → **TTS** (browser "System" voices are free) and **Speech Recognition**
  (browser STT works on Chrome mobile).
* **Images**: Extensions → **Image Generation** — needs an image backend (e.g. local Stable Diffusion,
  or a paid API). Not configured by default.

## Backup & restore

* Automatic: daily 04:00 → `%USERPROFILE%\SillyTavernBackups\sillytavern-<date>.zip`, last 14 kept.
  Log: `deploy\logs\backup.log`. Manual run: `scripts\backup.ps1`.
* Backups contain your private chats and your API key file — keep them off public cloud storage,
  or encrypt them (e.g. 7-Zip with AES-256) before copying anywhere else.
* **Restore:**
  ```powershell
  cd $env:USERPROFILE\SillyTavern\deploy
  docker compose down
  Rename-Item data data.old            # keep current data until you're happy
  Expand-Archive "$env:USERPROFILE\SillyTavernBackups\sillytavern-<date>.zip" -DestinationPath .
  docker compose up -d
  ```
* In-app: User Settings → Backup also downloads a full data zip.

## Monitoring & logs

* `deploy\logs\health.log` – every 10 min: container state, a check that the site still demands a
  password (an `ALERT` line means it doesn't), Funnel status; unhealthy → auto-restart.
* App logs: `docker compose logs -f` (rotated, 5 × 10 MB).
* Access log: `deploy\data\access.log`.

## Updating SillyTavern

```powershell
git fetch upstream; git merge upstream/release   # (add upstream once: git remote add upstream https://github.com/SillyTavern/SillyTavern.git)
cd deploy; docker compose up -d --build
```
Then compare `default/config.yaml` with `deploy/config/config.yaml` for any new settings.

## Migrating to Hetzner later

1. On the VPS: install Docker + Tailscale; `ufw default deny incoming; ufw allow OpenSSH; ufw enable`.
2. Clone the branch, copy `deploy/data` + `deploy/config` from the latest backup.
3. `docker compose up -d --build`; `tailscale funnel --bg 8000`.
4. Cron `scripts/backup.sh`; stop the PC copy so only one instance writes data.

## Add-ons (Companion Hub layout + Manga Library)

* `deploy/addons/companion-hub` → copy to `data/default-user/extensions/companion-hub` (UI layer: gallery home,
  sidebar, tidy Settings menu, portrait, Manga Library page).
* `deploy/addons/manga-library-plugin/index.mjs` → copy to `plugins/manga-library/index.mjs`
  (server part: background manga → notes conversion with the local Ollama vision model).
  Requires `enableServerPlugins: true` in config.yaml (already set in deploy/config/config.yaml); restart after copying.
* Job data: `data/default-user/manga-library/`. Finished notes: `data/default-user/user/files/manga-*.md` (Data Bank).
* Branding: `deploy/addons/user.css` holds a marked `companion-hub-brand` block for `data/_css/user.css`
  (loading screen + logo; user.css loads before the app). Logo: `deploy/addons/companion-hub/logo.svg` (original artwork).
