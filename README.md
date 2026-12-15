# Planner

A to-do list and planner for the desktop, built with Electron. Windows first, macOS later.

## Install

Download **Planner Setup x.y.z.exe** from the latest [release](../../releases/latest) and run it.
Planner installs for your user only (no admin prompt) and adds Start menu and desktop shortcuts.

## Updates

Planner checks this repository's GitHub Releases when it opens and every 4 hours.
New versions download in the background, then a **Restart to update** bar appears.
If you ignore it, the update installs next time you close Planner.

## Your data

Tasks are saved to `%APPDATA%\Planner\planner-data.json` (on macOS, `~/Library/Application Support/Planner/`).

- Every save writes to a temporary file first, then swaps it in, so a crash can't corrupt it.
- Before an update installs, and the first time a new version opens, a copy goes into `backups\` next to it. The newest 30 are kept.
- If the file is ever unreadable, Planner keeps it aside and restores the newest backup.
- The data has a schema `version`. When a release changes the data's shape, a migration in
  `src/main/migrate.js` upgrades it on first launch, after the backup. Migrations never delete content.
- Data written by a newer Planner is never overwritten by an older one.
- Uninstalling leaves your data in place.

## Development

```
npm install
npm start          # run the app
npm test           # data and migration tests
npm run e2e        # drives the real app (Linux: xvfb-run -a npm run e2e)
```

`src/renderer/index.html` is the whole interface. It also still works opened directly in a browser,
where it saves to localStorage instead of the data file.

## Previewing changes

`npm run preview` bundles the interface into one file, `dist/Planner-preview.html`, that opens in any browser
(it saves to the browser's localStorage there). Changes are tried out this way first and released only once approved.

## Releasing a new version

1. Bump `version` in `package.json` (and add a migration if the data shape changed).
2. Commit and push to `main`.
3. GitHub Actions sees a version with no release yet, builds the Windows installer and publishes release `v0.3.0`.
   Installed copies pick it up automatically. Pushes that don't change the version only build and test.
