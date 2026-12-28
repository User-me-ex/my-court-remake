# Security Policy

## Supported versions

| Version | Gets security fixes |
| --- | --- |
| 3.2.x | Yes |
| Older | No |

The app is a local tool that you upgrade by taking a new version. There is no long-term support
branch.

## How to report a security problem

**Do not open a public issue for a security problem.**

Use GitHub private vulnerability reporting:

https://github.com/User-me-ex/my-court-remake/security/advisories/new

If that page does not work, open a normal issue with the title "Security contact request" and no
details. A maintainer will send you a private way to report.

Include:

- The version from Settings > About.
- Your operating system and browser.
- The steps that show the problem.
- What an attacker can do, and what they need to start.

## What we do after a report

| Step | Time |
| --- | --- |
| We confirm that we got the report | 7 days |
| We say if the report is a security problem, and how serious | 14 days |
| We publish a fix, or a plan with a date | 90 days |

We keep the report private until a fix is out. Then we publish a GitHub security advisory and give
you credit, unless you ask us not to. After a fix we publish what was found, in the advisory and in
[CHANGELOG.md](CHANGELOG.md).

## Scope

The app runs on your own computer, on `127.0.0.1`, and keeps your data in an encrypted local
database. In scope:

- The local server and its `/api/*` routes, including the Host, Origin and CSP checks.
- The database encryption and the key handling.
- The code that reads uploaded files, documents and web pages.
- The web front end, including cross-site scripting and data leaks.
- Our build and release files.

Out of scope:

- Weak choices made by the user, for example a weak database key, or setting `HOST` to share the
  app on a network.
- Problems inside the Gemini API or another outside service.
- An attacker who already controls your computer or your browser profile.

## Our own rules

- Secrets stay out of git. Secret scanning and push protection are on.
- The `data/` folder holds your database and key. It is in `.gitignore`.
- Dependencies are watched by Dependabot. Every change runs lint, type check, tests and a build.
- Read [docs/05-SECURITY.md](docs/05-SECURITY.md) for the threat model and the controls.
