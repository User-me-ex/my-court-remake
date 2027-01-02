# 01 — Architecture

## The parts

```
Browser (React app)
   │  fetch /api/storage/db        (read and write the database file)
   │  fetch /api/web/search|fetch  (web reading, no third-party service)
   ▼
Node server (server/index.mjs)
   ├─ serves the app files (dist/ in production, Vite live reload in development)
   ├─ keeps data/my-court.db, encrypted
   └─ reads web pages (server/web.mjs, server/render.mjs)
```

There is one server process. It serves the app and both APIs on one port.

## Front end

- React 19, TypeScript, Vite 6 and Tailwind CSS 4.
- Entry file `src/index.tsx` mounts `src/App.tsx`.
- `App.tsx` holds the app state: settings, profile, current screen, chat history, notes, page
  documents, uploads, memories and today's activity. It passes them to the screens as props.
- Screens are in `src/components/`. Each screen is one file, or one folder for the Editor.
- Types are in `src/types.ts`. Constants and model lists are in `src/constants.ts`.
- Text is in `public/locales/*.json`. `src/i18n.tsx` loads the language and gives the `t()` function.
- `src/config.ts` keeps the Gemini key names and masked tails from the local server. The keys
  themselves stay on the server and never enter the page.

## Services (`src/services/`)

| File | Job |
| --- | --- |
| `localStorageService.ts` | The one place that reads and writes app data. The name is old: it now reads and writes the SQLite database, not browser storage. |
| `sqliteService.ts` | Loads the database with sql.js, keeps it in memory, saves it to the server after a change. |
| `geminiService.ts` | Gemini text, streaming, tools and daily summary. Picks the model for each role. |
| `assistantCore.ts` | The assistant's tool list and the code that runs each tool. |
| `memoryService.ts` | The two memory tools: save a fact, forget a fact. |
| `pageDocTools.ts` | Tools for the page documents (create, edit pages, add or change objects). |
| `uploadedDocumentTools.ts` | Tools that list and read uploaded documents. |
| `documentIndexService.ts` | Embeddings for long documents: cut the text into parts, save the numbers in the database, and find the best parts for a question. |
| `evidenceTools.ts` | Tools that list and read attachments. The interface calls them attachments. |
| `appTools.ts` | Tools that change settings, theme, language and locks; helpers to read settings. |
| `webService.ts` | Calls the server web reader for search and page fetch. |
| `documentIngest.ts`, `documentUpload.ts`, `documentLibrary.ts`, `documentExport.ts` | Read files, keep the upload list, export documents. |
| `dailyActivityService.ts`, `dailyActivityCore.ts` | The activity log and daily summary data. |
| `biometricService.ts`, `lockService.ts` | Fingerprint and face scans (WebAuthn) and section locks. |
| `liveTranscriptService.ts`, `liveTranscriptText.ts` | The live voice transcript buffer. |
| `quotasService.ts` | Short request cooldowns, kept in memory only. |
| `modelsService.ts`, `modelPreferencesCore.ts` | Chosen model per role, model health checks. |
| `legalArgumentCore.ts` | Rules for the "Argue like a lawyer" switch. |
| `argueMode.ts` | Shared on/off value for the switch in Chat and Live AI (session storage). |
| `fontSizeCore.ts` | UI text size limits (14 to 28px), the default (18px) and the presets. |
| `caseCore.ts`, `caseTools.ts` | Cases: name check, match and count documents; tools to list cases, read a case and build a timeline. |
| `sourceCheckCore.ts` | Local source checker for Chat answers: finds quotes and citations with no source nearby. |
| `timelineCore.ts` | Local date finder for the Documents timeline. |
| `documentTemplates.ts`, `documentTemplateService.ts` | Starting drafts with placeholders, and the code that makes a page document from one. |

## Server (`server/`)

- `index.mjs`: the HTTP server. It also starts Vite in development.
- `web.mjs`: the web reader. It downloads pages with Node `fetch`, turns HTML into text, and
  searches DuckDuckGo Lite with Bing and Google News as fallbacks. Answers are cached for 5 minutes.
- `geminiProxy.mjs`: keeps the Gemini API keys in `data/.gemini-keys`, sends Gemini API requests
  with the key added on the server, and relays the live voice WebSocket. It tries the next saved
  key when a key fails or its limit is reached.
- `render.mjs`: renders pages that need JavaScript with the Chrome or Edge already on the computer.
- `db-tool.mjs`: small command-line helpers for the database (`npm run db:key`, `npm run db:decrypt`).

### Server endpoints

| Path | Methods | Job |
| --- | --- | --- |
| `/api/storage/db` | `GET`, `PUT` / `POST` | Read or replace the database file. `GET` answers 404 with "No database yet" before the first save, and 423 while a database password is not entered. |
| `/api/db/status` | `GET` | Says if the database needs a password, and if the key comes from `MYCOURT_DB_KEY`. |
| `/api/db/unlock` | `POST` (`password`) | Opens the key file with the password and keeps the key in memory. A wrong password is 401. |
| `/api/db/password` | `POST` (`currentPassword`, `newPassword`) | Sets, changes or removes the database password. An empty new password removes it. |
| `/api/db/start-fresh` | `POST` | The password is lost: the server renames the locked files and starts a new empty database. It answers 400 when the database has no password. |
| `/api/gemini/keys` | `GET`, `POST` | Key names and masked tails, or a new ranked key list. Keys are never sent back. |
| `/api/gemini/...` | `GET`, `POST` | Gemini API proxy. The server adds the real key; the browser sends only a placeholder. |
| `/api/gemini/ws/...` | WebSocket | Live voice WebSocket proxy. The server adds the real key. |
| `/api/web/search` | `GET` (`?q=`, `?limit=`) | Web search. |
| `/api/web/read` | `GET` (`?url=`) | Read one page as text. |
| `/api/web/status` | `GET` | Says if a Chrome or Edge is free to render pages. |

### Safety rules on the server

- It listens on `127.0.0.1` only. Other computers cannot open it. Set `HOST` to change this on purpose.
- Every request must name the app in the `Host` header, and every change must come from the app's
  own page. A random web page cannot read or change your data through the browser.
- The key file `data/.my-court.key` is 64 hex characters, or JSON with the key encrypted by the
  database password (scrypt plus AES-256-GCM). The password is never saved.
- Every answer carries security headers, including a Content Security Policy. The policy allows
  inline scripts and `eval` in the development server only; the built app allows neither.
- A saved note is cleaned before it goes into the Editor (`src/utils/sanitizeHtml.ts`).
- Static files are served from `dist/` only. Paths that point outside it are refused.

## Startup order

1. The server opens `data/my-court.db`, decrypts it and answers `/api/storage/db`.
2. The app loads the database into the browser with sql.js.
3. `localStorageService` gives the screens their data.
4. A change marks the database as dirty. After 400 ms the app sends the whole database file to the
   server, which encrypts and writes it. A `pagehide` event also saves, so a quick close keeps the
   last change.
5. If the database does not start, a red bar appears at the top of the app.
