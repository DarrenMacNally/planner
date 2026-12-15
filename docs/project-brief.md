# Planner: project brief

A personal to-do and planner app that may grow into a full dashboard, and possibly a released product.

## Current state (v0.1, 15 Dec 2026)
- One self-contained file, `Planner.html`. It opens in Edge or Chrome on Windows and works offline.
- One list ("Tasks"). Type a task at the bottom to add it. Tick the circle to complete it and move it to the Completed tab. Untick it there to restore it.
- Drag and drop to reorder tasks. Double-click a task to rename it. Hover over a task to show its delete button.
- Dark/light toggle with a circular reveal animation. The app follows the system theme until you toggle it.
- Data is saved in the browser's localStorage under `planner-data-v1`.

## Architecture notes
- All saving goes through one `storage` adapter with `load()` and `save()`. A file- or NAS-backed store will replace it later.
- Data model: `{ version, theme, activeListId, lists: [{ id, name, tasks: [...] }] }`.
- Task fields: `id, title, done, createdAt, completedAt, due, reminder, subtasks`. The last three are reserved for future features.
- Timing values are named constants at the top of the script.

## Requirements and preferences
- Runs on Windows without Claude. macOS support is wanted later.
- Modern look, and very smooth animations for tab changes and drag-and-drop.
- Start simple and add features step by step.

## Roadmap ideas
1. Multiple lists, plus an overview that shows them all side by side
2. Due times and reminders
3. Subtasks with a progress bar
4. Shared storage on the WD My Cloud NAS, so every computer on the home network sees the same data
5. A proper desktop app (own window, taskbar icon, Windows and macOS), likely with Tauri or Electron
6. Dashboard widgets
7. Packaging for release

## Open questions
- Keep it as a browser file, or move to a desktop app before adding NAS sync?
- Should new tasks go at the bottom (current) or the top (like Microsoft To Do)?
