# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- UI text size setting in **Settings > Appearance**: pick a preset (16, 18, 20 or 24px) or type
  an exact pixel size from 14 to 28. The value is the base page size (1rem). The default is 18px,
  so main text (`text-sm`, 0.875rem) is about 15.8px, close to the usual 16px body text in apps.
  Hard-coded tiny text sizes (9px, 10px, 11px, 13px) are now `text-xs` so they grow with the
  setting. The choice is saved in settings. Helpers are in `src/services/fontSizeCore.ts`, with
  tests in `tests/features.test.mjs`.
- Cases in Documents: add a case with a name and a short note. Pick a case to show only its
  uploaded files and page documents; new uploads and new documents go into the selected case.
  Each document row has a case menu to move it. Deleting a case keeps its documents and takes
  them out of the case. Witness statements stay shared across all cases. The selection stays
  when you change screens in the same tab (session storage key `mycourt:active-case`). Assistant
  tools: `listCases` and `readCase`; `listUploadedDocuments`, `listPageDocuments` and
  `createPageDocument` take an optional `caseName`. Backups have a new part, "Cases" (13 parts
  now). Helpers are in `src/services/caseCore.ts` and `src/services/caseTools.ts`.
- Source checker in Chat: each assistant answer has a **Check sources** button. It uses local
  rules (no AI call) to find quotations, case names, reporter or neutral citations, sections
  and articles. It marks each one that has no link or `Source:` nearby and shows a warning to
  check the court website, official gazette or statute database. It does not prove that a
  source is real. The assistant can also call `checkSources`, and its rules now say to give an
  official source link and never invent a case, quote or link. Helpers are in
  `src/services/sourceCheckCore.ts`.
- Timeline in Documents: **Build timeline** finds dates in readable uploaded documents and
  witness statements (when a case is selected, its uploaded documents plus all shared witness
  statements), sorts them by date and shows the sentence around each date with its source. It
  uses local rules and no AI call. The assistant tool `buildTimeline` does the same. Helpers
  are in `src/services/timelineCore.ts`.
- Document templates in Documents: Demand letter, Legal notice, Simple agreement and Affidavit
  or sworn statement. **Create from template** makes a new page document with [placeholders]
  in the active case. The assistant tool is `createDocumentFromTemplate`. Templates are plain
  starting points, not legal advice; see `src/services/documentTemplates.ts`.
- Clear data notice in **Settings > AI & Models** near the API keys and local model: Gemini
  sends messages, documents and pictures to Google's Gemini API; a local model keeps text on the
  computer; live AI voice always uses Gemini; web search is not a full case-law or statute
  database. Do not send client data unless the client and bar rules allow it. The About tab and
  the screen information popup now say that My Court is a local helper and does not file
  documents in court or contact any court.
- Settings tool (`updateSettings`) accepts `uiFontPx` (14 to 28).
- "Argue like a lawyer" switch in Chat and Live AI. Both screens share one switch value in the
  tab (`src/services/argueMode.ts`). In Live AI the switch locks while a session runs, and the
  next live session starts with the lawyer rules. When it is on, the assistant reads the uploaded documents,
  pictures, attachments and witness statements first, then argues for one side only: the side the
  user names. If no side is named, it asks one short question first. It gives the facts with a
  source for each point, arguments for the named side, the other side's likely arguments and
  answers, contradictions, gaps, questions for each witness and next steps. It must not invent
  facts, cases, laws or quotes, it never writes a witness statement, and the answer ends with a
  not-legal-advice line. The rule set is `buildLegalArgumentInstruction` in
  `src/services/legalArgumentCore.ts`, with tests in `tests/legalArgument.test.mjs`.
- Witness statements in the Documents screen: a name, a side (My side, Other side or Not sure) and
  the statement text, with edit and delete. The assistant tools `listWitnesses`, `readWitness`,
  `saveWitness` and `deleteWitness` read and save them. `saveWitness` stores only the exact words
  the user gives. Statements live in the database under `case_witnesses`, and a backup holds them
  as a new part, "Witness statements" (12 parts now; the API keys part is gone).
- Gemini API keys stay on the local server in `data/.gemini-keys` (or `GEMINI_API_KEY` in the
  server environment). The browser never receives a key: every Gemini request and the live voice
  WebSocket go through `/api/gemini/...`, and the server adds the real key. The Settings field
  shows only a masked tail; an old key in the database moves to the server on first start. A
  backup file no longer holds API keys, and `VITE_GEMINI_API_KEY` is gone.
- A local model option in Settings > AI & Models: the user sets the address of an OpenAI-format
  server on the computer (Ollama, LM Studio, llama.cpp or vLLM), a model name and an optional key.
  Chat, notes, Editor help and Daily Summary then use that model, and no Google key is needed.
  `tests/localModel.test.mjs` covers the adapter. Live AI voice still uses Gemini.
- `npm run build:exe` packs the app into one `release/MyCourt.exe` (about 93 MB). A user without
  Node.js can double-click it: it unpacks itself to `%LOCALAPPDATA%\my-court`, keeps the database
  in `%APPDATA%\my-court` and opens the browser.
- Embeddings for long uploaded documents. Two new assistant tools: `embedDocuments` cuts a long
  file (about 100 pages or more) into parts and saves the numbers in the app database;
  `searchDocuments` finds the best parts for a question. A short file is still read directly.
  The index is removed with the document.
- A reply is never empty after many tool rounds: one plain request runs when no text came back.
- A temporary status in the chat: while the assistant works, the chat bubble says what it does
  ("Thinking…", "Reading documents…", "Indexing documents…", "Writing the answer…"). The text
  is not saved.
- The embedding model is a setting (Settings > AI & Models). The list comes from the API
  `/models` address, like the chat models. Embedding models stay out of the chat pickers.
- Import choice: after the backup file opens (plain or unlocked with its password), the app asks
  "Merge with current data" or "Remove old data and set backup". Merge keeps the current data and
  adds the backup (lists join by id, the backup item wins on the same id). Replace deletes all
  current app data first, then sets only the backup data, and reloads the app.
- A locked backup: the user gives the backup a name (Export stays off until then) and can add a password. The file is sealed with
  AES-256-GCM under a PBKDF2-SHA-256 key (310,000 rounds, random salt) and saved as
  `<name>.encrypted.json`. A locked file asks for its password before the import, and a wrong
  password changes nothing. The password is not saved. Settings > Data now has a switch
  "Encrypt the backup file": on makes a locked file, off makes a plain JSON file. When the
  database has a password, the switch starts on and the backup is locked with the database
  password (checked with the server before the export). Import asks for that same database
  password on any computer. Without a database password, the switch needs a backup password.
- A database password (Settings > Security). The key file holds the key encrypted with a key made
  from the password (scrypt + AES-256-GCM). With a password on, the app shows an unlock screen at
  start and the server answers 423 until the password is entered. Set, change and remove it in
  Settings; an empty new password removes it. The password is never saved.
- A way out of a forgotten password: the unlock screen has "Forgot the password?". The server
  renames the locked database and key file (`*.locked-<time>`) and starts a new empty database, so
  the app and the AI work again. Nothing is deleted, but the old data needs the password.
- `npm run db:decrypt` reads a protected key when `MYCOURT_DB_PASSWORD` is set.
- Saved note HTML is cleaned before it goes into the Editor: scripts, frames, images and handlers
  are removed, and a link keeps only a safe scheme (`src/utils/sanitizeHtml.ts`).

### Changed

- Document indexing is faster: 8 parts in one embedding request, a shorter pause between
  requests, a separate request budget for embeddings, and up to 200 parts in one tool call.
  A 255,565-character file indexed in 67 s instead of 164 s, with no free tier error.
- A search after indexing no longer waits behind chat requests, so it answers in under 1 s.
- The README says that AI coding tools wrote most of the code, the tests and the documentation,
  and names the tools: Freebuff (Buffy), Google Antigravity, OpenCode, 9Router and Gemini.
- The production Content Security Policy is strict: `script-src` has no `'unsafe-inline'` and no
  `'unsafe-eval'`. Only the development server allows them, because Vite needs them.
- The print page of the Editor has no inline script any more. The window that opens it calls
  `print()` itself.
- `icon.svg` moved to `public/`, so the built app serves the icon instead of a 404.
- The old `cdp-live-test.cjs` helper is removed. It had a hard-coded browser page id.
- `fabric` from 6.9.1 to 7.4.0. Version 6 has a known stored XSS bug in SVG export.
- `pdfjs-dist` from 4.5.136 to 6.5.438. It no longer needs the optional `canvas` build that
  carried the vulnerable `tar` package.
- `vite` from 6.4.6 to 8.4.6 and `@vitejs/plugin-react` from 5 to 6. The build splits the vendor
  chunks with the function form of `manualChunks`, because vite 8 refuses the object form.
- `eslint` from 9 to 10, `globals` from 15 to 17, `html5-qrcode` to 2.3.9 and `qrcode` to 1.5.4.
- The GitHub Actions are pinned to full commit SHAs, a Scorecard workflow publishes the grade,
  and `.github/CODEOWNERS` asks the owner for a review.

### Security

- `npm audit` reports 0 problems. An override puts `jsdom` 31 under `fabric`, which removes the
  `parse5` denial-of-service advisory.
- CI: an audit finding no longer blocks an unrelated pull request. The result stays in the log.
- CI: the dependency review step waits for the dependency graph setting; see
  `docs/04-DEVELOPMENT.md`.

## [3.2.0] - 2026-12-27

First version published on GitHub. No change history exists before this release.

### Added

- Local web app with an AI assistant, a notes editor, document uploads, voice input, daily
  summaries, a profile, and settings for appearance, models, voice, security and data.
- SQLite storage in `data/my-court.db` with AES-256-GCM encryption. No data in browser storage.
- Backup and restore in parts, each with its own checkbox.
- Screen locks with a passkey (fingerprint or face) and a password.
- Server port auto-switch when the preferred port is busy.
- Project docs in `docs/`, the security policy, the contribution guide, this changelog and CI.

### Security

- The server listens on `127.0.0.1` only, with Host and Origin checks and a CSP.
- Secret scanning, Dependabot, CodeQL, dependency review and an npm audit check run on the
  repository.
