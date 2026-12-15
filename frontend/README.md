# JSHOWMANAGEMENT — Web Frontend

React 19 + Vite + Tailwind CSS v4 + shadcn/ui-style components (Radix),
Axios, Socket.IO client, Zustand. Dark-first stage-console theme using the
brand tokens (`--js-*` in `src/index.css`): primary `#FF6A00` → `#F04400`
gradient on `#0F0F10` surfaces.

The same build is embedded in the Go/Wails desktop app (`../desktop`), so
web and desktop UX are identical by construction.

## Run

```powershell
npm install
npm run dev        # http://localhost:5173 (proxies /api + /socket.io to backend :4100)
```

Backend must be running (`../backend`, `npm run dev`). Override the dev
backend origin with `VITE_API_ORIGIN` if needed (see `vite.config.ts`).

Production build: `npm run build` → `dist/`. For deployed setups set
`VITE_API_URL` / `VITE_SOCKET_URL` at build time (values are baked into the
bundle); in dev they default to the Vite proxy (`/api`, same origin).

## Checks

```powershell
npm run typecheck
npm test           # vitest + Testing Library (utils, primitives, route guard)
npm run build
```

## Pages

- `/` landing + pricing (plans from `GET /billing/plans`)
- `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/auth/callback`
- `/app` dashboard rundown (socket `sessions:watch` LIVE badges)
- `/app/rundowns/:id/editor` segments CRUD/import, crew, stage-monitor links, start show
- `/app/rundowns/:id/showtime` controller/kru live session (HOLD/NEXT/BACK/STOP via Socket.IO acks)
- `/app/rundowns/:id/prompter` MC prompter view
- `/app/rundowns/:id/report` scheduled vs actual + CSV export
- `/app/billing` custom Midtrans checkout (VA/QRIS/e-wallet) with status polling
- `/app/account` profile, verification, password change, logout-all
- `/app/resolume` Resolume markers per rundown (timecode or segment-start triggers, created from web or desktop; execution happens in the desktop app via OSC)
- `/m/:token` public stage monitor (no login; `?bg=transparent` supported)

Auth model: access token in memory only; the HttpOnly refresh cookie is
exchanged silently on load and on 401 (single-flight interceptor in
`src/lib/api.ts`).
