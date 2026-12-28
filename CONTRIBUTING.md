# Contributing

Thank you for your help. This page says how to send a change and what we expect.

## Before you start

- For a bug, open an issue first. Say the version (Settings > About), your system, and the steps to
  make the bug.
- For a large change, open an issue and wait for a maintainer to agree. Then you do not waste work.
- For a security problem, do not open an issue. Read [SECURITY.md](SECURITY.md).

## Set up

```bash
npm install
npm run dev
npm test
```

Node.js 22 or newer. See [README.md](README.md) for the environment variables.

## Send a change

1. Make a branch from `main`.
2. Keep one topic in one pull request. Small pull requests are easier to review.
3. Run these before you push:

   ```bash
   npm run lint
   npx tsc -b
   npm test
   npm run build
   ```

4. Write a commit message that says why the change is needed, not only what it does.
5. Sign off your commits: `git commit -s`. The sign-off says that you wrote the code, or that you
   have the right to send it, and that you accept the [MIT license](LICENSE).
6. Open the pull request and fill in the template.

`main` is protected. You cannot push to it directly. A maintainer must approve a pull request, and
the checks must pass.

## Rules for the code

- Follow the style of the files near your change. ESLint and the type check must pass.
- Do not add a library if the project can do the job without it.
- Add or update a test for a change in logic. Tests live in `tests/` and run with `npm test`.
- Do not commit `data/`, a database, a key, or a `.env` file. They are in `.gitignore` for a reason.
- Write code comments and text in simple English: short sentences, active voice, common words.
- No courtroom content. The app is a general workspace.

## Docs

The pages in `docs/` describe the app as the code is. If you change behaviour, change the page in the
same pull request.

## Release and version

`version` in `package.json` is the one version number. `public/version.json` must have the same
number. A maintainer bumps the version and adds a [CHANGELOG.md](CHANGELOG.md) entry for a release.

## Maintainers

| Person | Role | Access |
| --- | --- | --- |
| [@User-me-ex](https://github.com/User-me-ex) | Owner and maintainer | Repository settings, releases, secrets, database key policy |

New maintainers get access only after a history of good pull requests, and only with the lowest
rights that the job needs.

## Code of Conduct

Taking part means you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
