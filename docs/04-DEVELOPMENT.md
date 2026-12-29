# 04 — Development

## Commands

| Command | Job |
| --- | --- |
| `npm run dev` | Start the server with Vite live reload, at `http://localhost:3000` |
| `npm run build` | Type check, then build the app into `dist/` |
| `npm run build:only` | Build without the type check |
| `npm start` | Serve `dist/` at `http://localhost:8791` |
| `npm run lint` | Run ESLint on the project |
| `npm test` | Run the unit tests in `tests/` with `node --test` |
| `npm run build:exe` | Build the app, then pack it into `release/MyCourt.exe` |
| `npm run db:key` | Print the database key |
| `npm run db:decrypt` | Write a plain copy of the database |

## The Windows app

`npm run build:exe` runs `scripts/build-exe.mjs`. The script:

1. runs `npm run build`.
2. packs `server/index.mjs` into one CommonJS file with esbuild. `vite` stays outside, because
   only `npm run dev` needs it.
3. packs every file of `dist/` into the exe as a Node single executable application (SEA),
   with a `manifest` asset that lists the names.
4. copies `node.exe` to `release/MyCourt.exe` and writes the packed files into it with `postject`.

The exe is about 93 MB. At start it writes the packed files to
`%LOCALAPPDATA%\my-court\app-<fingerprint>`, uses `%APPDATA%\my-court` for the database, and
opens the browser. `MYCOURT_NO_BROWSER=1` stops the browser from opening, and `MYCOURT_DATA_DIR`
still moves the database.

The server code must stay free of top-level `await`, because the packed file is CommonJS. The
port probe and the Vite start are wrapped in functions for that reason.

## Ports and host

- Development starts on port 3000, production on 8791.
- Set `PORT` to choose the first port: `PORT=4100 npm run dev`.
- If the first port is busy, the server tries the next ports, up to 20, and prints the port it uses.
  Open the address in the log. No page has a hard-coded port.
- The server listens on `127.0.0.1` only. Set `HOST` on purpose if you want another device to open
  it.

**Do not put a browser profile or any log folder inside this project.** The development file
watcher reads every file and stops on Chrome's cookie files. Keep test browsers in a temp folder
outside the project.

## Checks before you finish a change

```bash
npx tsc -b        # types
npx eslint src    # style
npm test          # unit tests
```

Look at the screens you changed. A quick way to see the real app: open the dev address, and watch
the browser console for errors.

## Code layout

```
src/App.tsx            app state and screen switch
src/components/        one file per screen, plus small shared pieces
src/components/editor/ Editor panes
src/hooks/             voice hooks
src/services/          data, AI, tools, files, activity, locks
src/constants.ts       app name, version, prompts, models, languages
src/types.ts           all types
public/locales/        interface text, one file per language
server/                the Node server, the web reader and the page renderer
tests/                 unit tests
docs/                  these pages
```

## Rules of the code

1. Put app data in the database through `storageService`. Do not add browser storage.
2. Put the AI tools in `src/services/`, and list them in `ASSISTANT_TOOLS`
   (`src/services/assistantCore.ts`). Do not give one screen its own copy of the logic.
3. Keep the interface in simple English, short sentences. Add the same text to every locale file,
   or let the English text show.
4. Do not add courtroom features. The app is a general assistant with notes and documents.
5. Run the three checks above before you finish.

## Version number

There is one version number: `version` in `package.json`.

- `vite.config.ts` reads it and passes it to the app as `__APP_VERSION__`.
- `APP_VERSION` in `src/constants.ts` uses `__APP_VERSION__`.
- The About tab shows `APP_VERSION`.
- `public/version.json` holds the published version for the update notice. Keep it equal to
  `package.json`. A different number shows the "New update available" notice.

## GitHub settings the owner must turn on

These are switches in the repository settings, not files. The workflow files expect them.

| Setting | Where | Why |
| --- | --- | --- |
| Dependency graph | Settings > Code security | The dependency review check cannot run without it |
| Dependabot alerts | Settings > Code security | Tells you about a known bug in a dependency |
| Dependabot security updates | Settings > Code security | Opens a pull request with the fix |
| Secret scanning and push protection | Settings > Code security | Stops a key or token in a commit |
| Private vulnerability reporting | Settings > Code security | The address in `SECURITY.md` works |
| Branch protection on `main` | Settings > Rules | No direct push, one approval, checks must pass |
| Two-factor login | Your account settings | Protects the repository and the release |

The dependency review step blocks a pull request that adds a dependency with a high bug. It runs
on the pull requests now. If it fails with a permission error, check the dependency graph setting.

## Workflows

| File | When it runs | What it does |
| --- | --- | --- |
| `ci.yml` | Each push to `main` and each pull request | Install from the lockfile, lint, type check, test, build, make an SBOM |
| `codeql.yml` | Each push, each pull request, and each Monday | Static analysis of the code |
| `scorecard.yml` | Each push, each Monday, and after a branch rule changes | OpenSSF Scorecard grade, published |

Every action is pinned to a full commit SHA, with the version in a comment. Dependabot keeps the
pins current. `.github/CODEOWNERS` asks the owner for a review on every change.

## Known small leftovers

- The Home banner uses `GavelIcon` from `src/components/Icons.tsx`, on purpose.
- The file and folder names still say `my-court`. Rename them only when you pick the new app name.
