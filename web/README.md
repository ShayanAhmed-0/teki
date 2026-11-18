# TEKI web (Next.js)

The TEKI frontend. It talks to the TEKI backend (`../src/server.ts`). Every path Next doesn't serve itself
(`/api/*`, `/setup`, `/github/*`) is proxied to the backend through a fallback rewrite in `next.config.ts`,
so the browser only ever talks to this origin. Streaming answers (SSE) pass through the proxy unbuffered.

```bash
# from the repo root
npm run dev:all          # backend :3000 + web :3001
# or separately
npm run dev              # backend
npm run dev:web          # this app
```

Env:
- `TEKI_API_URL`: backend URL (default `http://127.0.0.1:3000`). Rewrites are resolved at build time, so set it before `next build`.

Routes: `/` landing page · `/login` · `/signup` · `/app` (the chat app; redirects to login when signed out).

Structure:
- `components/TekiApp.tsx`: app shell. Browser-only, because provider settings live in localStorage/sessionStorage.
- `components/ProviderPanel.tsx`: provider/key/model settings (`useProviderState`).
- `components/RepoPicker.tsx`: GitHub installation → repo → branch → connect.
- `components/Chat.tsx`: streaming chat with tool trace, reasoning and markdown answers.
- `lib/api.ts`: typed API client and SSE reader. `lib/types.ts` mirrors the backend types.
