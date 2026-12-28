# App Documentation

This folder describes the app in this repository (`my-court-remake`). Every page was written by
reading the source code. If the code and a page disagree, the code is right.

> The name and the mark are still "My Court" and "MC". They will change when you choose new ones.

## What the app is

A local web app with an AI assistant. It runs on your own computer and keeps your data in a
database file on this computer. It has no user accounts and no cloud storage.

The app has these screens:

- **Home**: a short greeting and a start point.
- **Profile**: your name, photo and details.
- **Chat**: the AI assistant. It can also change app settings, write notes and documents, and read uploaded files.
- **Editor**: a notes list and a page editor with an AI helper.
- **Documents**: uploads (PDF, images, text) that the assistant can read.
- **Daily Summary**: today's activity and a saved summary.
- **Settings**: appearance, models, voice, security, data backup and About.

The app is in simple English. It has 7 interface languages: English, Bengali, German, Spanish,
French, Hindi and Hindi (Urdu script).

## Pages

| Page | Contents |
| --- | --- |
| [01-ARCHITECTURE.md](01-ARCHITECTURE.md) | How the front end, the server and the data layer fit together |
| [02-FEATURES.md](02-FEATURES.md) | Each screen, the settings tabs and the AI tools |
| [03-DATA-AND-BACKUP.md](03-DATA-AND-BACKUP.md) | The database, the encryption, and the backup parts |
| [04-DEVELOPMENT.md](04-DEVELOPMENT.md) | Commands, ports, checks and code layout |
| [05-SECURITY.md](05-SECURITY.md) | What the app protects, the controls in the code and the known limits |

## Start the app

```bash
npm install
npm run dev     # development, http://localhost:3000
npm run build   # build the app files
npm start       # production, http://localhost:8791
```

Open the address that the server prints. If port 3000 is busy, the server uses the next free port
and says so in the log.
