# GraceRoad v1.0

A private, offline-first daily companion designed for commute audio, Christian faith, solo living, and post-shift rest.

## Features

- **Home**: Daily greeting, quick commute audio readout, verse of the day, and quick actions.
- **Faith**: Daily devotionals, scripture reading log, and an optional PIN-protected private Prayer & Gratitude Journal.
- **Commute**: Hands-free audio guidance and reflections tailored for travel and shift transitions.
- **Solo Living**: Practical routines and checklists for calm, balanced daily living.
- **Rest**: Post-shift wind-down tools, guided breathing timer, hydration/walk check-ins, and Night Mode.

## Privacy-First Design

- **100% local storage**: All notes, prayers, preferences, and progress stay on your device in `localStorage`.
- **No accounts or cloud database**: There is no login wall, no tracking, and no server-side storage.
- **Hashed optional PIN**: When you enable the optional 4-digit Prayer Journal PIN, it is stored as a SHA-256 hash (`sha256:...`) via the Web Crypto API (`crypto.subtle`). Legacy plaintext 4-digit PINs in `localStorage` or restored backup files are automatically migrated to SHA-256 when a secure context is available.

## Local Development

Requires Node.js 22+ (zero runtime dependencies).

```bash
npm start
```

Open `http://localhost:8080` in your browser.

Health check endpoint:

```bash
curl http://localhost:8080/healthz
```

## Checks & Tests

```bash
npm run check
npm test
```

## Installing as a PWA

When served over HTTPS (or `http://localhost:8080`):

1. Open GraceRoad in your mobile or desktop browser.
2. Choose **Add to Home Screen** (iOS Safari) or **Install App** (Android Chrome / desktop Chromium).
3. GraceRoad caches its core assets (`index.html`, `manifest.json`, `icon.svg`) using a network-first service worker so updates arrive when online and the app remains usable offline.

## Backup & Restore

1. Open **Settings** (gear icon).
2. Under **Phone-Only Data Backup**, tap **Download Backup** to save a JSON snapshot of your local data.
3. Use **Restore Backup** to import a previously saved `.json` file on the same or another device.
4. Use **Reset App** to clear all local GraceRoad data and return to defaults.
