# TEKI — Technically Eligible Knowledge Interface

Connect TEKI to GitHub, pick a repository, and ask questions about the code. TEKI reads and searches the
actual source and answers with `path:line` citations. It works with **any LLM provider**: each user enters their own
API key and picks a model.

## Features

- **Landing page** at `/` explains TEKI to visitors (Get started / Sign in). Signed-in users see "Open TEKI" instead. The app lives at `/app`.

- **One chat for all your code**: a chat can use every repository the GitHub App is installed on, across accounts and orgs. Attach
  repositories (and branches) from the composer, or just mention one. TEKI finds it with `list_repositories`.
- **Scope of work (SOW) analysis**: upload SOWs (PDF, .docx, Markdown, text, or pasted text) in sidebar → *Scope of work*, or attach one from the composer. Two modes:
  - **Check SOW against code (project status)**: TEKI extracts every requirement and checks the attached repositories, recording each as implemented / partial / missing / not verifiable with links to the code. A live **Project status** panel shows % complete, counts, per-requirement evidence and a summary; copy it as Markdown.
  - **Find in my GitHub (reuse search)**: with just the SOW, TEKI searches *all* your repositories (`search_all_repositories`) for features that already exist in other apps, with a 0-100 similarity score and where the code lives.

  Follow-up questions in the same chat ("what's left for milestone 2?") update the report. **Re-run** starts it fresh.
- **Projects** (sidebar → Projects → +): group one body of work in a project page: repositories, SOWs, **live links**
  (production / staging / demo / design / docs), **screenshots** (upload, drag-drop or paste with Ctrl/⌘+V, each with a caption),
  and **documents & materials** (PDF/Word/Markdown/text are searchable; other files are stored for download, ≤ 25 MB).
  Chats started from a project default to its repos and know its description, links, SOWs and files.
  SOW buttons on the project page run the status check or reuse search in a project chat.
- **"Did we build something similar before?"** works in *every* chat: TEKI calls `search_projects` (names, tags, descriptions,
  links, SOW and document text, screenshot captions), `get_project` and `read_project_document`, then answers with the matching
  projects' live links and their screenshots inline. It can also confirm in code with `search_all_repositories`, which is now
  available in every chat (not only SOW reuse mode).
- **Chat history** in the sidebar: grouped by date, searchable, rename/delete, persisted across restarts.
- **Settings** (sidebar → Settings, or Ctrl/⌘+,): model provider, key, model, effort, GitHub installations, preferences.
  Saved on the server. API keys stay in the browser.
- **Answers cite code** as links to the exact lines on GitHub at the commit that was read.
- Streaming answers with a live step trace, follow-scroll that doesn't fight you, stop button, copy buttons.

- **Accounts**: email/password sign-up and login (scrypt-hashed passwords, http-only session cookie, 30-day sessions,
  login rate limiting). The **first account becomes the admin**. It owns the GitHub App (only the admin can run `/setup`) and
  the installations that already exist.
- **Social sign-in**: GitHub, Google, Microsoft, GitLab and Discord (OAuth 2.0 + PKCE). Buttons appear for providers
  configured in `.env`. A social login only links to an existing account when the provider says the email is verified
  (Microsoft never counts as verified), and users can connect or disconnect providers in Settings → Account.
- **Verified GitHub installations**: after installing the GitHub App, TEKI asks GitHub (via the user's GitHub sign-in) which
  installations that GitHub user can access, and connects only those.
- **Organizations with roles** (sidebar → organization switcher): everyone gets a personal workspace and can create
  organizations for their team. An organization owns its **GitHub installations, projects, SOWs, screenshots and documents**,
  shared with all members; **chats stay private** to each person but use the organization's repos and projects.
  | Role | Can |
  |---|---|
  | Viewer | read projects, SOWs and files; chat with TEKI (incl. SOW analysis in their own chats) |
  | Member | + create / edit projects, SOWs, screenshots, documents |
  | Admin | + invite / remove members and viewers, connect / disconnect / move GitHub installations, delete projects, rename |
  | Owner (exactly one) | + add / remove admins, transfer ownership, delete the organization |

  Invite people from *Members & settings*: TEKI creates a link (valid 14 days, single use) that only an account signed in with
  the invited email can accept; send it to them yourself. The browser sends the selected organization as `X-Teki-Org` and the
  server checks membership and role on every request.
- **Several GitHub organizations**: in Settings → GitHub an admin clicks *Install* once per GitHub account/org (a GitHub org owner
  approves it); each installation is connected to the current TEKI organization (first claim wins; an admin of both can *Move to*
  another organization). For other GitHub orgs to be able to install it, the GitHub App must be **public**
  (GitHub → Settings → Developer settings → GitHub Apps → your app → *Make public*); `/setup` creates it private.
- **Upgrading**: on startup, data from earlier versions (scoped per user) moves into each user's personal workspace automatically.

**Storage:** MongoDB (`MONGODB_URI`, database `MONGODB_DB`) holds `users`, `sessions`, `settings`, `conversations`, `sows`,
`installations`, `orgs`, `org_members`, `org_invites`, `projects` and `project_files` (metadata + extracted text, with a text index for search; the file bytes
are in the GridFS bucket `project_files`). On disk, `~/.teki/` holds repo snapshots (`repos/`) and the GitHub App key (`github-app.pem`), outside
the project so OneDrive etc. never sync them. API keys for model providers stay in each user's browser.

> Other people can only install the GitHub App on *their* accounts if the app is public
> (GitHub → Settings → Developer settings → GitHub Apps → your app → *Make public*).

## MVP scope

| Part | What it does |
|---|---|
| **GitHub connector** (`src/github/`) | GitHub App with read-only permissions. One-click creation via the App Manifest flow (`/setup`), install flow, installation/repo/branch listing, signed webhook endpoint. |
| **Repo workspace** (`src/workspace/`) | Downloads a tarball snapshot of the selected repo/branch (cached by commit SHA), indexes files (skips vendored/build dirs, lockfiles, binaries, secret files), and gives sandboxed path access. |
| **Harness** (`src/harness/`) | Provider-agnostic agent loop with tools `repo_overview`, `list_directory`, `find_files`, `search_code`, `read_file`. Streams reasoning, tool calls and the answer, and keeps per-conversation history for follow-ups (carried over when the user switches provider or model). |
| **Providers** (`src/harness/providers/`) | `anthropic.ts` (native SDK: adaptive thinking, effort, prompt caching, refusal fallback) and `openai-compatible.ts` (Chat Completions + tools). Presets live in `presets.ts`. |
| **Web app** (`web/`, Next.js 16) | Main frontend: provider settings, installation → repo → branch picker, streaming chat with tool trace and markdown answers. It proxies `/api`, `/setup` and `/github/*` to the backend. |
| **CLI** (`src/cli.ts`) | Run the harness against any local directory without GitHub. |

## Quick start

```bash
npm install
cp .env.example .env        # set PUBLIC_URL=http://localhost:3001 to use the Next.js app
npm run dev:all             # backend :3000 + Next.js app :3001 -> open http://localhost:3001
```

1. Open <http://localhost:3001/setup> → **Create GitHub App**. GitHub creates the app and redirects back;
   TEKI saves the App ID, private key (`data/github-app.pem`) and webhook secret into `.env` automatically.
2. You are sent to the app's install page — choose the account and repositories TEKI may read.
3. Back in TEKI, open **Model provider**: choose a provider, paste your API key, click **Load** to list the models your
   key can use, and pick one.
4. Select the installation, repository and branch → **Connect repository** → ask questions.

### Supported providers

| Preset | API | Notes |
|---|---|---|
| Anthropic (Claude) | native Anthropic SDK | default model `claude-opus-5-5`; effort setting |
| OpenAI, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, Together AI | OpenAI-compatible | pick any model that supports tool/function calling |
| Ollama, LM Studio | OpenAI-compatible, local | no key needed; use a tool-capable model |
| Custom | any OpenAI-compatible base URL | vLLM, LiteLLM, Azure-style proxies, etc. Disable with `TEKI_ALLOW_CUSTOM_ENDPOINTS=false` |

**Keys:** the user's key stays in their browser. It goes to sessionStorage, or to localStorage if they tick
"Remember", and is sent only with that user's own requests. The server uses it for that call and never stores or
logs it. Operators can optionally set default keys in `.env` (e.g. `OPENAI_API_KEY`), which apply when the field is left empty.
The model must support tool/function calling: TEKI only answers by reading the repo through tools.

Already have a GitHub App? Fill `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY_PATH`
(and `GITHUB_WEBHOOK_SECRET`) in `.env` instead. The app needs **Contents: read** and **Metadata: read**.

**Webhooks** are only enabled when `PUBLIC_URL` is publicly reachable (e.g. a tunnel or deployment).
Locally TEKI doesn't need them: it lists installations and repos through the API on demand.

### Local harness (no GitHub)

```bash
# provider via env: TEKI_PROVIDER (preset id), TEKI_MODEL, TEKI_API_KEY, TEKI_BASE_URL (custom only)
TEKI_PROVIDER=openai TEKI_MODEL=<model> TEKI_API_KEY=sk-... npm run ask -- ../some-project "How is authentication implemented?"
npm run ask -- . --tool search_code '{"query":"syncRepo","contextLines":1}'   # run a single tool, no API call
```

## API

| Method | Path | |
|---|---|---|
| GET | `/api/status` | config status |
| GET | `/api/installations` | app installations |
| GET/PUT | `/api/settings` | user settings (non-secret) |
| GET | `/api/repos` | every repo across all installations (`?refresh=1` to bypass the 60s cache) |
| GET | `/api/repos/:owner/:repo/branches` | branches |
| GET | `/api/conversations` | chat history (summaries) |
| POST | `/api/conversations` | `{repos?: [{fullName, ref?}]}` → new chat (syncs attached repos) |
| GET/PATCH | `/api/conversations/:id` | read chat / update `{title?, repos?}` |
| GET | `/api/providers` | provider presets |
| POST | `/api/models` | `{provider}` → model ids available to that key (also validates the key) |
| POST | `/api/conversations/:id/messages` | `{text, provider: {preset, apiKey?, model, baseURL?, effort?}}` → SSE stream of events (`thinking`, `text`, `tool_call`, `tool_result`, `notice`, `done`, `error`) |
| DELETE | `/api/conversations/:id` | delete chat |
| GET | `/api/sows` | scope-of-work documents (summaries) |
| POST | `/api/sows` | `{text, title?}` → create from pasted text |
| POST | `/api/sows/upload?name=<file>&title=` | raw file body (`application/octet-stream`, ≤ 20 MB) → text extracted from PDF/.docx/.md/.txt/.html/.rtf |
| GET/PATCH/DELETE | `/api/sows/:id` | read (with text) / update `{title?, text?}` / delete |

| GET/POST | `/api/orgs` | your organizations + current / create `{name}` (you become owner) |
| POST | `/api/orgs/:id/switch` | make it your default organization |
| PATCH/DELETE | `/api/orgs/:id` | rename (admin) / delete (owner; not the personal workspace) |
| GET | `/api/orgs/:id/members` | members (+ pending invites for admins) |
| PATCH/DELETE | `/api/orgs/:id/members/:userId` | change role `{role}` / remove (or leave, with your own id) |
| POST | `/api/orgs/:id/transfer` | `{userId}` → new owner (owner only; you become admin) |
| POST/DELETE | `/api/orgs/:id/invites[/:inviteId]` | `{email, role}` → `{invite, link}` / revoke |
| GET/POST | `/api/invites/:token[/accept]` | preview / accept an invitation |
| DELETE / POST | `/api/installations/:id` / `/api/installations/:id/move` | disconnect from / move `{orgId}` to another org (admin) |
| GET/POST | `/api/projects` | project summaries (with counts, cover screenshot) / create `{name, description?, client?, tags?, repos?, links?}` |
| GET/PATCH/DELETE | `/api/projects/:id` | project with `files` and `sows` / update the same fields / delete (files deleted; its chats and SOWs are kept, detached) |
| POST | `/api/projects/:id/files?name=&kind=screenshot\|document&title=&caption=` | raw file body (`application/octet-stream`, ≤ 25 MB) |
| PATCH/DELETE | `/api/projects/:id/files/:fileId` | update `{title?, caption?, kind?}` / delete |
| GET | `/api/projects/:id/files/:fileId/raw` | file bytes: images and PDFs inline, everything else as a download (`?download=1` forces it); sandboxed CSP |

Conversations also accept `sow: {id, mode: "coverage" | "reuse"} | null` on create/PATCH, `projectId` on create/PATCH
(a new project chat gets the project's repos when `repos` is omitted), and `clearReport: true` on PATCH.
SOWs accept `projectId` on create, upload (`?projectId=`) and PATCH; `GET /api/sows?projectId=` lists one project's SOWs.
A chat with a SOW returns its `report`, and the message stream emits `report` events as requirements are recorded.

## Design notes

- **Read-only by construction**: the GitHub App only gets read permissions, and the agent's tools only read the snapshot.
  Model-supplied paths are resolved against the snapshot root and rejected if they escape it. Symlinks are
  dropped at extraction, and files like `.env`, `*.pem` and `id_rsa` are never shown to the model.
- **Snapshots, not live API calls**: one tarball download per commit makes search fast and reliable
  (GitHub's code-search API only indexes default branches and is rate-limited).
- **Neutral tools, per-provider adapters**: tools are defined once (zod schemas → JSON Schema). Each adapter owns its
  provider's message format. A provider-neutral Q&A transcript lets a conversation continue after switching provider or model.
- **Anthropic extras**: adaptive thinking and effort on models that support them, prompt caching, and the API's server-side
  refusal fallback (`fallbacks: "default"`) on models that support it.

## Testing it with your repo and key

1. `npm install` (also installs `web/`), then `npm run dev:all` and open <http://localhost:3001> (landing page). The app itself is at `/app`.
2. **Model provider** panel: pick your provider, paste the key, click **Load**. "Key works · N models" confirms the key. Pick a
   model that supports tool/function calling.
3. **Create GitHub App →** (or open `/setup`) → *Create GitHub App* on GitHub → you land on the install page → choose the
   repo(s) → you're sent back to TEKI with the installation selected.
4. Pick the repo and branch → **Connect repository**. The first sync downloads a snapshot to `~/.teki/repos`, which can take a
   moment for big repos.
5. Ask. Expand **Worked · N tool calls** to see what TEKI searched and read. Use **New chat** to start over on the same repo.

### Troubleshooting

| Symptom | Fix |
|---|---|
| "TEKI backend unavailable" | Start the API (`npm run dev` or `npm run dev:all`). |
| Setup returns "Invalid or expired setup state" | The backend restarted mid-setup. Start again at `/setup` (the flow must finish within 1 hour). |
| "GitHub App credentials were rejected" | `.env` has a stale `GITHUB_APP_ID` / key. Re-run `/setup`. |
| "repository, branch or installation not found" | The app isn't installed on that repo any more. Use **+ Install on more accounts / repos**. |
| "The API key was rejected by the provider" | Re-check the key and that it belongs to the selected provider. |
| Model answers without using tools / errors on tools | Choose a model with tool-calling support. |

### Social sign-in setup

Register this callback URL with each provider: `<PUBLIC_URL>/auth/<provider>/callback` (locally `http://localhost:3001/auth/github/callback` etc.).

| Provider | Where to create credentials | Env vars |
|---|---|---|
| GitHub | Your TEKI GitHub App → *General* → **Callback URL** (add it), and *Permissions → Account → Email addresses: Read-only* | uses `GITHUB_CLIENT_ID/SECRET` |
| Google | Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web) | `GOOGLE_CLIENT_ID/SECRET` |
| Microsoft | Microsoft Entra admin center → App registrations → Web redirect URI | `MICROSOFT_CLIENT_ID/SECRET` (+`MICROSOFT_TENANT`) |
| GitLab | GitLab → Preferences → Applications (scope `read_user`) | `GITLAB_CLIENT_ID/SECRET` (+`GITLAB_URL`) |
| Discord | Discord Developer Portal → OAuth2 → Redirects | `DISCORD_CLIENT_ID/SECRET` |

## Limitations (MVP)

- Without GitHub sign-in configured, installation ownership falls back to first-claim (the install redirect isn't verified).

- One answer at a time per chat. Very long chats drop the provider-native tool history (over 8 MB) and continue from the Q&A transcript.

## Roadmap (post-MVP)

1. Persistence: Postgres/SQLite for installations, conversations, and snapshot metadata; snapshot GC.
2. User auth: GitHub OAuth login, and checks that the user can access the installation/repo.
3. Semantic retrieval: a symbol index (tree-sitter) plus an embeddings index next to grep for large monorepos.
4. More context sources: PRs, issues, commit history/blame, CI logs.
5. Multi-repo questions across an installation; org-level knowledge.
6. Push webhooks → pre-sync and pre-index default branches.
7. Write actions behind approval: draft PRs, review comments.
8. Evals: a fixed question set per sample repo to measure answer quality and cost as prompts and tools change.
