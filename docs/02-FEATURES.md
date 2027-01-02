# 02 — Features

## Screens

The sidebar has 7 buttons. Each one opens one screen: Home, Profile, Chat, Editor, Documents,
Daily Summary and Settings. A `?view=` link can open a screen directly. A lock can stand in front
of any of the 7 screens.

### Home

The start screen. It shows a welcome banner with your name, three counters (Conversations, Page
documents, Chats today), and two buttons that open Chat and the Editor.

### Profile

- Your photo (click it to change it).
- Your name and a short line about your work.
- Recent conversations, with a link back into Chat.

### Chat

- **Argue like a lawyer** switch. When it is on, the assistant argues for one side only: the
  side you name. If you do not say which side, it asks one short question first. Then it reads the
  uploaded documents, pictures, attachments and witness statements. It gives the facts with a
  source for each point, arguments for the named side, the other side's likely arguments and
  answers to them, contradictions, gaps, questions for each witness and next steps. It must not
  invent facts, cases, laws or quotes. It never writes a witness statement. The answer ends with
  "This is not legal advice. Check every source, quotation and law before you use it."
  The same switch is in **Live AI**: both screens share one value in the tab, so you can turn it
  on before you start a live session. In Live AI the switch locks while a session is running;
  stop the session to change it. The mode uses the same rules and tools as Chat.
- Streaming answers from the AI assistant.
- Attachments and web reading.
- History of past conversations: open, rename, delete.
- A temporary chat mode that saves nothing.
- Memories: the assistant can save a fact and use it later.
- Model picker, and a live voice button.
- A short status in the chat bubble while the assistant works, for example "Reading documents…"
  or "Indexing documents…". It is only shown, never saved.

### Editor

- Left pane: the file list. Two tabs: **Notes** and **Documents**.
- Notes are text notes with a title, a preview and a last-changed date.
- Documents are page documents: pages with a size (A4, Letter, Legal, A5, A3, B5 or a custom
  size) and a direction (portrait or landscape). You add and move objects on a page: text boxes,
  text, shapes, lines and images.
- Attachment and upload panes open the same content as the Documents screen.
- The AI helper can write and change notes and page documents from Chat.

### Documents

- Upload files: PDF, images and text. The app reads the text so the AI can use it.
- Witness statements: save each witness with a name, a side (My side, Other side or Not sure)
  and the statement text. Edit or delete a statement. Write the statement in the witness's own
  words. The assistant can read the statements and use them in questions and arguments. It never
  writes or changes a witness statement.
- Search the list, open a document, download it again, or delete it.
- A long document (about 100 pages or more) or a task across many documents: the AI builds a
  search index (embeddings) and finds the best parts with `searchDocuments`, instead of reading
  the whole file. A short file is read directly. The index lives in the app database and is
  removed with the document. The embedding model is chosen in Settings, AI & Models; the list
  comes from the API `/models` address and includes the embedding models.
- Page documents appear here too, and can be opened in the Editor.

#### Cases

A case is a group that holds its own separate documents, so documents from two cases stay apart.

- Each case has a name, a short note and its own documents: uploaded files and page documents.
- The Documents screen shows the cases. When the user picks a case, it shows only the documents of
  that case. The choice stays while the tab is open.
- New uploads and new page documents (blank or from a template) go into the selected case. Each
  document row has a case menu to move it to another case or to "No case".
- Deleting a case keeps its documents. They go back to "All documents" (no case).
- Witness statements are shared with every case. They are not inside one case.
- The assistant can list the cases (`listCases`) and read a case (`readCase`).
  `listUploadedDocuments`, `listPageDocuments` and `createPageDocument` take an optional
  `caseName`. When the user names a case in Chat, the assistant uses the documents of that case.
- A backup holds the cases (part "Cases") and the case of each document. The backup has 13 parts.

#### Document templates and timeline

- **Templates**: Demand letter, Legal notice, Simple agreement, Affidavit or sworn statement.
  Each makes a new page document with `[placeholders]`. They are starting points only. Check the
  law, facts and form before use. The assistant tool is `createDocumentFromTemplate`.
- **Timeline**: **Build timeline** uses local rules (no AI call) to find dates in readable
  uploaded documents and witness statements, sorts them by date and shows the sentence around
  each date and its source. With a case selected, it uses that case's uploaded documents and all
  shared witness statements. The assistant tool is `buildTimeline`.

### Daily Summary

- A list of days with the activity that was recorded: chats, live voice, notes, page documents
  and uploads.
- One button makes a summary of the chosen day with the AI. You can save it, copy it, or delete it.
  Deleting a summary keeps the activity.

### Settings

Six tabs:

| Tab | What it holds |
| --- | --- |
| Appearance | Text size in pixels (presets 16, 18, 20, 24; exact size 14 to 28; default 18), Theme (System, Light, Dark, Midnight, Ocean, Forest, Sunset, Rose, Sepia) and the interface language. |
| AI & Models | Clear notice on where text goes (Gemini sends text to Google; local model stays on the computer; live voice always uses Gemini; web search is not a legal database), Gemini API keys (named, ranked; the first key is used first; kept by the local server and shown only as a masked tail), the default model, the daily summary model, the live voice model, the model list refresh, the local model (address, model name, optional key, Test), memory, and temporary chat by default. |
| Voice | Volume for Master, AI assistant and Interface and tools; text to speech on or off; the voice engine (Gemini or browser voice) and the voice; speech rate and pitch; the speech recognition language; voice commands; continuous listening. |
| Security | Fingerprint and face scan names (WebAuthn), a lock for each screen, and the database password. With a database password the app asks for it before it opens the data. |
| Data | Database engine and size, saved memory count, export a backup (13 parts, one checkbox each, a needed file name and an optional password that locks the file; a backup holds no API keys), import a backup (a locked file asks for its password first), clear conversation history, delete all data. |
| About | App name, version, what the app does, the notice that it does not file documents in court or contact any court, and the AI disclaimer. |

The assistant can open a Settings tab for you, and can change settings when you ask it to.

## The AI assistant

The assistant is a Gemini model, or a model on the user's own computer when the local model is on.

**Source checker**: each assistant answer in Chat has a **Check sources** button. It uses local
rules (no AI call) to find quotations and citations (case names, reporter or neutral citations,
sections, articles). It flags each one that has no link or `Source:` nearby and asks the user to
check it on an official source (court website, official gazette or statute database). It cannot
prove that a quote or citation is real. The app has web search, not a full case-law or statute
database.

**Data notice**: Settings > AI & Models says clearly that Gemini sends messages, documents and
pictures to Google's Gemini API, that a local model keeps text on the computer, and that live AI
voice always uses Gemini. Do not send client data unless the client and bar rules allow it.
It can call tools. The tools are in `ASSISTANT_TOOLS` in
`src/services/assistantCore.ts`:

- **App**: go to a screen, open a Settings tab, read or change settings, change the theme or the
  language, change the profile, show information.
- **Chat**: list, read, rename or delete conversations.
- **Notes**: list, read, create, append, change or delete a note.
- **Page documents**: list, read, create, change pages, add, change or delete an object, duplicate
  or delete a document.
- **Documents and attachments**: list and read uploads and attachments.
- **Cases**: list cases, read a case and its documents. List or create documents for a named case.
- **Sources and timeline**: `checkSources` flags quotes and citations that have no source and
  asks for an official source. `buildTimeline` sorts dated events from uploaded documents and
  witness statements. `createDocumentFromTemplate` makes a draft from a template.
- **Witness statements**: list, read, save and delete witness statements. The assistant can save
  only the exact words the user gives. It must never write or change a statement.
- **Memory**: save a fact, forget a fact.
- **Web**: search the web and read a page. The server does the reading; no third-party service is used.
- **Voice and models**: start or stop live voice, test a voice, list models.
- **Activity**: read today's activity and make the daily summary.
- **Data**: export or import a backup, clear history.

Memory tools are off in a temporary chat, and when memory is off in Settings.

## Voice

- Speech to text and text to speech use the browser speech features.
- Live voice uses the Gemini Live model through `useGeminiLiveVoice`. A floating panel shows the
  live transcript and can be closed at any time. The panel has the **Argue like a lawyer** switch;
  when it is on, the live session starts with the lawyer rules, so it reads your case documents and
  witness statements with the same tools before it argues the side you name.
- The microphone worklet is `public/mic-processor.js`.

## Locks

`lockService.ts` decides if a screen needs an unlock. `SettingsSecurity.tsx` saves the settings.
`LockScreen.tsx` asks for the fingerprint, the face scan or the section password.
`biometricService.ts` talks to WebAuthn. A scan works only on the device that made it.

## Languages

`public/locales/` holds English, Bengali, German, Spanish, French, Hindi and Hindi (Urdu script).
The language choice is saved in the database, not in the browser.
