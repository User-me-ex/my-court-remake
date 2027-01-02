# my-court-remake

A local-first AI workspace that runs on your own computer.

The app has an AI assistant, a page editor, document uploads, voice input and daily summaries.
All your data stays on your computer, in one encrypted database file. There is no account and no
cloud storage.

Note: the app name shown on screen ("My Court") and the file names are old. They will change when a
new name is chosen.

## Made with AI

AI coding tools wrote most of this code, and AI tools also wrote the tests and the documentation.
The tools that took part in this project:

- **Freebuff**
  - Website: [https://freebuff.com](https://freebuff.com)
  - Source code: [https://github.com/CodebuffAI/freebuff](https://github.com/CodebuffAI/freebuff)
    (Apache-2.0)
  - A free AI coding tool. Its agent is Buffy.
- **Google Antigravity**
  - Website: [https://antigravity.google](https://antigravity.google)
  - Source code: not public. The program is closed source. The CLI repository
    [https://github.com/google-antigravity/antigravity-cli](https://github.com/google-antigravity/antigravity-cli)
    holds only notes and examples. The Python SDK,
    [https://github.com/google-antigravity/antigravity-sdk-python](https://github.com/google-antigravity/antigravity-sdk-python),
    is Apache-2.0, but it needs a program that comes from PyPI.
  - Google's agent platform, as an app, a command-line program and editor extensions.
- **OpenCode**
  - Website: [https://opencode.ai](https://opencode.ai)
  - Source code: [https://github.com/anomalyco/opencode](https://github.com/anomalyco/opencode) (MIT)
  - An open source coding agent for the terminal, the desktop and your own scripts. It works with
    many model providers.
- **9Router**
  - Website: [https://9router.com](https://9router.com)
  - Source code: [https://github.com/decolua/9router](https://github.com/decolua/9router)
  - A local router that sends one OpenAI-style request to many AI providers and models, with
    fallback when a limit is reached. Coding tools point at it for other APIs and models.
- **Gemini**
  - Website: [https://ai.google.dev/gemini-api](https://ai.google.dev/gemini-api)
  - SDK source code: [https://github.com/googleapis/js-genai](https://github.com/googleapis/js-genai)
    (Apache-2.0). This is the `@google/genai` package that the app uses.
  - The model that the app itself calls for its AI features. The model is not open source.

These tools are not needed to run the app. Read the code before you trust it with important work,
and test every change. The app is a helper, not a lawyer: it can be wrong.

## What it does

- **Home**: a short start page.
- **Profile**: your name, photo and details.
- **Chat**: an AI assistant. It can search the web, read links, write notes and documents, and read
  your uploaded files. A switch, **Argue like a lawyer**, makes it read your documents, pictures
  and witness statements and then argue the side you name from the evidence. It asks which side
  when you do not say. The same switch is in **Live AI** (shared with Chat). It is not legal advice.
- **Editor**: a notes list and a page editor with an AI helper.
- **Documents**: PDF, image and text files that the assistant can read, witness statements that
  the assistant can read and use in arguments, **cases** that keep the documents of each matter
  apart, document **templates** (demand letter, legal notice, simple agreement, affidavit), and a
  **timeline** that sorts dates found in your documents and witness statements.
- **Chat source check**: each answer has a **Check sources** button. It flags quotes and
  citations that have no source nearby and asks you to check an official source.
- **Daily Summary**: today's activity and a saved summary.
- **Settings**: text size in pixels, theme, models, voice, security, data backup and About.
  **Settings > Appearance > Text size** offers presets (16, 18, 20, 24px) and an exact size from 14
  to 28px. The default base is 18px, so main text is about 16px, the common body text size in
  apps. Main body text in most design systems (USWDS, GOV.UK, Material, Apple) is 16px or close.

The interface has 7 languages: English, Bengali, German, Spanish, French, Hindi and Hindi (Urdu
script).

## Requirements

- Node.js 22 or newer (tested on Node 24)
- npm
- A Gemini API key, for the AI features

## Start it

```bash
npm install
npm run dev
```

Open the address that the server prints. It uses port 3000. If that port is busy, it uses the next
free port and says so in the log.

Add your API key in **Settings > AI & Models**. The key stays on the local server, in
`data/.gemini-keys`, and the browser never receives it. You can also give it in the server
environment before you start the app:

```
GEMINI_API_KEY=your-key-here
```

For a production build:

```bash
npm run build
npm start        # http://localhost:8791, serves dist/
```

The server listens on `127.0.0.1` only. Set `HOST` to share it on your network; read the warning in
`docs/01-ARCHITECTURE.md` first.

## Use your own local model (no Google key)

A model on your own computer can do the text work: chat, notes, Editor help and Daily Summary.
Open **Settings > AI & Models > Local model** and set:

- **Server address**: `http://127.0.0.1:11434/v1` for Ollama, or `http://127.0.0.1:1234/v1` for
  LM Studio.
- **Model name**: the exact name that the server lists, for example `llama3.2`.
- **Key (optional)**: leave it empty unless your server asks for one.

Press **Test**. It shows the model names of the server. Then turn on **Use a local model**.

- The app calls the local server straight from the browser, so the server must allow CORS. Ollama
  allows local addresses by default. LM Studio has an **Enable CORS** switch.
- The page's security policy allows calls to `127.0.0.1`, `localhost` and `[::1]` on any port, for
  this reason.
- The assistant tools work as usual, but a small local model calls them less well. Use a larger
  model when a tool call fails.
- **Live AI voice still uses Gemini.** The live voice link is Google's own service. A local model
  can answer text, but it cannot take part in that live link.
- With a local model on, no Google key is needed for chat and notes.

## Windows app (.exe)

A user who does not want Node.js can get one file instead. On a computer with Node.js, run:

```bash
npm install
npm run build:exe
```

This writes `release/MyCourt.exe` (about 93 MB). A double click starts the app and opens the
browser. That user needs no Node.js, no npm and no build steps.

- The case database goes to `%APPDATA%\my-court\my-court.db`, with the key beside it.
- The exe copies the app files to `%LOCALAPPDATA%\my-court\app-<fingerprint>` on the first start.
  A new build gets a new folder, and the old folder is removed.
- Keep the black window open while you use the app. Close it to stop the app.
- Windows shows "Windows protected your PC" for an unsigned exe. Press **More info**, then
  **Run anyway**. A signing certificate removes that warning but costs money.
- The exe still needs a Gemini API key in **Settings > AI & Models**.
- Make a new exe after a code change. There is no self-update.
- The build runs on Windows. A Mac or Linux app needs its own build on that system.

## Limits and notices

- **No legal database.** The app has web search, not a full case-law or statute database. Always
  check quotes, cases, sections and links on an official source: the court website, the official
  gazette or a statute database. The source checker flags missing sources, but it cannot prove a
  source is real.
- **Where your text goes.** Gemini sends your messages, documents and pictures to Google's Gemini
  API. A local model keeps chat, notes, Editor help and Daily Summary text on this computer. Live
  AI voice always uses Gemini. Do not send client data unless your client and your bar rules allow
  it.
- **Local, single user.** The app is for one person on one computer. It has no team roles, audit
  trail, billing or timekeeping. The database is on this computer and backups are files you keep.
- **Name.** My Court is a local helper. It does not file documents in court and it does not contact
  any court.
- **Drafts and templates** are starting points only. They are not legal advice.

## Your data

- The database is `data/my-court.db`. It is encrypted with AES-256-GCM.
- Gemini API keys stay on the local server in `data/.gemini-keys`, not in the browser and not in a
  backup file.
- The key is `data/.my-court.key`, or the `MYCOURT_DB_KEY` environment variable (64 hex characters,
  or base64). Keep the key. Without it the database cannot be opened.
- You can put a password on the database in **Settings > Security > Database password**. The app
  then asks for it at start. The password is not saved anywhere, and no one can reset it.
- `MYCOURT_DATA_DIR` moves the data folder.
- `PORT` sets the port.
- The `data/` folder is in `.gitignore`. Never commit it.

Settings > Data makes a backup and restores one. Each backup part has its own checkbox.

- Type a name for the file to turn on **Export**.
- Turn on **Encrypt the backup file** to lock the backup. With a database password, the backup uses
  that same password. Without one, you type a backup password.
- On import, pick **Merge with current data** or **Remove old data and set backup**. Merge keeps
  your current data and adds the backup. Remove deletes the current data first, sets only the
  backup and reloads the app.

## Commands

| Command | Job |
| --- | --- |
| `npm run dev` | Development server on port 3000 |
| `npm run build` | Type check, then build to `dist/` |
| `npm start` | Production server on port 8791 |
| `npm test` | Run the test suite |
| `npm run lint` | Run ESLint |
| `npm run db:key` | Make a new database key |
| `npm run db:decrypt` | Make an unencrypted copy of the database |

## Documentation

Start at [docs/README.md](docs/README.md). The pages there describe the architecture, the features,
the data and backup, and the development setup.

## Security

Read [SECURITY.md](SECURITY.md) before you report a security problem. Do not open a public issue for
it.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). By taking part you agree to the
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

MIT. See [LICENSE](LICENSE).
