# 03 — Data and backup

## Where the data lives

There is one data file: `data/my-court.db`. It is a SQLite database, encrypted on disk.

- The app loads the file into the browser with sql.js and works in memory.
- After a change the app sends the whole file back to the server. The server encrypts it and
  writes it. Writes are queued, so two changes cannot overwrite each other.
- The key is `data/.my-court.key`, readable only by your user account. On the first start the
  server makes a random key. Set `MYCOURT_DB_KEY` (64 hex characters or base64) to give the key
  yourself. If you lose the key, the database cannot be opened.
- The file starts with the mark `MYCOURTD1`. The body is AES-256-GCM with a random IV and an
  authentication tag, so a changed file is refused, not read.
- `npm run db:key` prints the key. `npm run db:decrypt` writes a plain copy for inspection.

## Database password

Settings > Security > **Database password** puts a password on the key file.

- The key file then holds the database key encrypted (AES-256-GCM) by a key made from the
  password with scrypt. The password itself is never saved, in no place.
- With a password on, the app asks for it at start. Until the server gets it, every database
  request answers `423` and the app shows the unlock screen. Nothing is written.
- **Change password** needs the current password. The database file is not rewritten: only the
  key file changes, so the change takes a moment.
- **Remove password** writes the key file as 64 hex characters again. It also needs the current
  password.
- The password needs 8 characters or more. Write it down: no one can reset it. Without it the
  database cannot be opened.
- **Forgot the password?** The unlock screen has a way out. The app moves the locked files aside
  (names like `my-court.db.locked-<time>` and `.my-court.key.locked-<time>`) and starts with a
  new empty database. Nothing is deleted. The old data still needs the password, and the Gemini
  API key is gone with the old database, so add the key again. Import a JSON backup to get the
  data back.
- `MYCOURT_DB_KEY` turns the password off, because the key then comes from the environment.
  For `npm run db:decrypt` on a protected key, set `MYCOURT_DB_PASSWORD`.
- The backup JSON and the database password are separate. The JSON backup never opens the
  database file.

**The browser keeps no app data.** There is no app value in `localStorage`. The only exception is
a one-time move of old browser keys into the database, and the app deletes those keys after the
move. If the database does not start, a red bar appears at the top of the app; the app does not
fall back to browser storage.

Internal names still say "my-court" (the file name, the old browser key prefix in the cleanup
code). They are plumbing. They do not show in the interface.

## Tables

| Table | Columns | Holds |
| --- | --- | --- |
| `kv` | `key`, `value`, `updated_at` | Most data, as JSON text under a key |
| `notes` | `id`, `last_modified`, `data` | Notes |
| `memories` | `id`, `category`, `content`, `context`, `timestamp` | Facts the assistant remembers |

The `kv` keys hold the settings, the conversations, the page documents, the uploads, the witness
statements (`case_witnesses`), the daily activity, the summaries, the language choice and the
editor state.

## Gemini API keys

The Gemini API keys do not live in the database or in the browser. They live in
`data/.gemini-keys` (readable by your user only) or in the server environment variable
`GEMINI_API_KEY`. The server adds the key to every Gemini request; the page never receives it.
An old database that still holds a key moves it to this file on the first start and removes it
from the database.

## How the app reads and writes

Use `storageService` from `src/services/localStorageService.ts`. It is the only door to the data.

- `getAppSettings()` / `saveAppSettings()` for settings and preferences.
- `getUserProfile()` / `saveUserProfile()` for the profile.
- Getters and setters for notes, memories, conversations, page documents, uploads, witness
  statements, cases, daily activity and daily summaries.
- Cases live under `cases` key `cases`. `deleteCase` removes the case only and clears `caseId` from
  its uploaded and page documents, so the documents stay in "All documents".
- `readEditorUi()` / `writeEditorUi()` for the small Editor choices (last open file, list tab).
  They go to one key, `editor_ui_state`.

Do not add a new `localStorage`, `sessionStorage` or `indexedDB` call. If a screen needs to
remember something, add a field to the database.

## Backup

Settings → Data → **Export JSON backup**. A backup is a JSON file. Each part has its own
checkbox:

1. Settings and preferences
2. Security (scan names, section passwords, locks)
3. Language and app state
4. System prompts
5. Profile
6. Chats and history
7. AI memories
8. Notes
9. Daily activity and summaries
10. Page documents
11. Uploaded documents
12. Witness statements
13. Cases

A backup file holds no API keys. Keys stay on the computer in `data/.gemini-keys`. An older
backup that holds keys is still accepted; the keys in it are dropped.

**Backup file name** is needed. The file is saved as that name, with `.json` on the end (`mycourt_backup_<time>` is no longer used). The Export button stays grey until the name has at least one letter or number. Characters that Windows refuses in a name, such as `/ \ : * ? " < > |`, become a space, and the name is cut at 60 characters.

**Encrypt the backup file** is a switch. On: the file is locked and needs a password. Off: the
file is plain JSON.

- When the **database has a password**, the switch starts on, and the backup is locked with the
  database password. The app checks that password with the server before it makes the file.
  On another computer or database, import the file and enter that same database password.
  The database password is not saved in the file.
- When the **database has no password**, the switch starts off. With the switch on, the user
  types a **backup password** for the file.

With the switch on, the name gets `.encrypted.json` on the end.

- The text is sealed with AES-256-GCM. The key is made from the password with PBKDF2-SHA-256,
  310,000 rounds, and a random salt per file.
- The file holds only the salt, the rounds, the IV and the sealed bytes. It holds no name and no
  readable text.
- The password is not saved and has no reset. Write it down with the file.
- Other programs cannot open the file. Only this app can import it.

**Import JSON backup** opens the file, then asks for one of two choices:

- **Merge with current data** keeps the current data and adds the backup data. Settings are
  joined, notes, chats, memories, documents and cases join by id (a backup item wins on the same id),
  and other parts that are not in the file stay as they are.
- **Remove old data and set backup** deletes all current app data first (as "Delete all data"
  does), then sets only the data in the file. This cannot be undone. The app reloads after it.

A face scan or fingerprint works only on the device that made it, so a
restored scan name does not unlock another device.

When the chosen file is locked, the app asks for its password in the same card, shows the file
name, and opens the file only when the password is right. A wrong password changes nothing.

## Deletion

Settings → Data → **Clean up** has three buttons:

- Clear conversation history (asks first).
- Clear memories (works at once, and is greyed out when there are none).
- Delete all data (asks first).

`data/my-court.db.bak-<number>` is an older copy from a previous save. The app does not use it. You
can delete it when you are sure you do not need it.
