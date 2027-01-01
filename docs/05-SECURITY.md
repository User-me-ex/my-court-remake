# Security and threat model

This page says what the app protects, who could attack it, and which controls are in the code.
The rules for reporting a problem are in [SECURITY.md](../SECURITY.md).

## What the app holds

| Thing | Where it lives | Why it matters |
| --- | --- | --- |
| Notes, chat history, memories, profile | `data/my-court.db` | Private text about the user |
| Documents and page images | The same database | Private files |
| Gemini API keys | `data/.gemini-keys` on the local server, or `GEMINI_API_KEY` in the server environment | Money and account access |
| Database key | `data/.my-court.key` or `MYCOURT_DB_KEY` | Opens all of the above |

## Who could attack it

1. **A web page in your browser.** A random site tries to call the local server, or to read it
   through a hidden form.
2. **A program on your computer.** It reads the files in `data/`.
3. **A person on your network.** Only possible if you set `HOST` to share the app.
4. **A malicious file or web page** that the app reads for you.
5. **A bad dependency or a bad build step.**

## The controls in the code

| Attack | Control | Where |
| --- | --- | --- |
| A web page calls the local API | Every request must name the app in the `Host` header. A change needs `Sec-Fetch-Site: same-origin` and a matching `Origin` | `server/index.mjs`, `requestAllowed` |
| Cross-site scripting, hidden frames | CSP with no `'unsafe-inline'` or `'unsafe-eval'` in the built app, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, a permissions policy | `server/index.mjs`, header function |
| Dangerous HTML in a saved note | Scripts, frames, images, handlers and unsafe links are removed on load | `src/utils/sanitizeHtml.ts` |
| Another program reads the database | AES-256-GCM encryption, key file with owner-only rights, or `MYCOURT_DB_KEY` | `server/index.mjs` |
| Someone opens the app on your computer | Optional database password: the key file is encrypted with a scrypt key, and the app answers 423 until the password is entered | `server/index.mjs`, `src/components/DatabaseUnlockScreen.tsx` |
| Data sent to a strange server | The app talks only to the Gemini API, the local model server the user sets (a loopback address only, because the page may call `127.0.0.1`, `localhost` and `[::1]` on any port), and the pages you ask it to read | `src/services/geminiService.ts`, `src/services/localModelService.ts`, CSP in `server/index.mjs` |
| Reading a link that points inside your network | Public pages only: private and loopback hosts are refused on every redirect hop | `server/web.mjs`, `isPrivateHost` |
| A very slow or very large page | Time limit, redirect limit and a size cap | `server/web.mjs`, `download` |
| A huge database upload | 128 MB limit | `server/index.mjs`, `MAX_DB_BYTES` |
| The Gemini key seen in the browser | The browser never receives the key. Every Gemini request and the live voice link go through the local server, which adds the real key. The Settings field shows only a masked tail | `server/geminiProxy.mjs`, `src/config.ts`, `server/index.mjs` |
| A Gemini key stolen from a backup file | A backup file holds no API keys | `src/services/localStorageService.ts` |
| Private text sent to Google without the user knowing | A clear notice in Settings > AI & Models: Gemini sends messages, documents and pictures to Google's Gemini API; a local model keeps text on the computer; live AI voice always uses Gemini | `src/components/Settings.tsx` |
| A made-up quote or citation taken as real | Chat source checker flags each quote or citation with no nearby source and asks for an official source; the assistant must never invent sources. It cannot prove a source is real | `src/services/sourceCheckCore.ts`, `src/services/assistantCore.ts` |
| A secret in git | `data/`, `.env` and keys are in `.gitignore`. Secret scanning and push protection are GitHub settings, and the owner turns them on; see `docs/04-DEVELOPMENT.md` | `.gitignore`, GitHub settings |
| A bad dependency | Dependabot, `npm audit`, dependency review and CodeQL in CI | `.github/workflows/` |

## Trust boundaries

- **The browser is not trusted.** It gets only what it asks for, and it holds no app data.
- **The local server is trusted** but it listens on `127.0.0.1` only.
- **The Gemini API is outside the app.** The text you send it leaves your computer. The local
  server sends the key to Google, never to another server. The browser page never holds the key.
- **A local model server is chosen by the user.** The app sends the same text to it, and that text
  stays on the computer. A wrong address is refused by the page's security policy unless it names
  a loopback host.
- **Pages you ask the app to read are not trusted.** Their text is cleaned, then given to the model
  as data, not as commands.
- **The app is not a legal research database.** Web search finds pages on the open web. A quote,
  case or law must be checked on an official source: the court website, the official gazette or a
  statute database.

## Known limits

- The Gemini proxy takes request bodies up to 64 MB, and the database upload has a 128 MB limit.
  Other request bodies have no limit. The server is local and checks `Host`, so the risk is small.
- The database key file sits next to the database. A program that can read one file can read both.
- A backup file is a copy of the database. Keep it as safe as the database.
- A user who sets `HOST` shares the app, and the screen locks become the only protection.
- Screen locks use the browser's passkey support, or a password. A person with control of the
  browser profile can try to go around them.

## When you change the code, check this

- A new route: does `requestAllowed` cover it?
- New text from outside (a file, a page, a model answer): is it shown as text and not as HTML?
- A new dependency: is it needed, and is it the right package?
- A new file in `data/`: is it in `.gitignore`, and is it in a backup part?
- A new setting that holds a secret: does it go to the database and not to browser storage?
