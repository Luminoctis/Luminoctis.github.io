# Luminoctis for phone

LumiNotes on your phone: the same sheets as in the Luminoctis mod for Zen Browser. Tasks with checkboxes, notes, sub-items, headings, dates and document sheets. Works offline; notes are synced through your own Google Drive (folder `Luminoctis`), the app only sees the files it created.

## Install

1. Open https://luminoctis.github.io/ on your phone.
2. Browser menu, then "Add to Home screen" (or "Install app").
3. Open it from the home screen and tap "Sign in with Google".

No account on our side, no servers: notes live on your phone and in your Drive.

## Development

Static files, no build tools. `core/` is copied from the Luminoctis mod by `dev/build-app.ps1`. Serve the folder over `http://localhost:8080/` to try it locally.
