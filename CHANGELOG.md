# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- `fabric` from 6.9.1 to 7.4.0. Version 6 has a known stored XSS bug in SVG export.
- `pdfjs-dist` from 4.5.136 to 6.5.438. It no longer needs the optional `canvas` build that
  carried the vulnerable `tar` package.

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
