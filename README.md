<p align="center">
  <img src="assets/icon.png" width="96" alt="Driftwall icon">
</p>

<h1 align="center">Driftwall</h1>

<p align="center">
  Make Windows feel like yours: still and live wallpapers, custom cursors,<br>
  and an optional AI studio that paints both from a short description.
</p>

<p align="center">
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-5b5bd6">
  <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-0f9f6e">
  <img alt="Version" src="https://img.shields.io/badge/version-0.4.2-8b5cf6">
</p>

<p align="center">
  <img src="docs/screenshots/home.png" width="860" alt="Driftwall home screen">
</p>

<p align="center">
  <img src="docs/screenshots/wallpapers-dark.png" width="280" alt="Wallpaper library in dark mode">
  <img src="docs/screenshots/cursors.png" width="280" alt="Cursor sets">
  <img src="docs/screenshots/ai-studio-dark.png" width="280" alt="AI Studio">
</p>

---

## What it does

| | |
|---|---|
| **Wallpapers** | Set any picture (JPG, PNG, BMP, WebP, AVIF, JFIF) as your desktop background with Fill / Fit / Stretch / Center / Tile / Span. WebP and AVIF are converted for Windows automatically. |
| **Live wallpapers** | Play videos (MP4, WebM...), GIFs, web pages, or the four built-in animated scenes *behind your desktop icons*. Still pictures can play as live wallpapers with a slow drift, zoom or breathe effect. Optional mouse parallax makes them move gently with your mouse. |
| **Every monitor its own** | Show the same wallpaper everywhere, or pick a different picture or live wallpaper for each monitor. |
| **Smart pausing** | Live wallpapers pause by themselves during full-screen games and movies (only on that monitor), when an app is maximised (optional), on battery, and when the PC is locked. |
| **Safe web wallpapers** | `.html` wallpapers run sandboxed and offline: they can't read your files or use the internet unless you allow it. |
| **Cursors** | Apply whole cursor sets (all 17 Windows pointers), import packs (folder, `.cur`, `.ani` or `install.inf`), edit each pointer, change the pointer size, and restore your original cursors with one click. Animated `.ani` cursors play in the app's previews. |
| **Cursor maker** | Turn any picture into a crisp multi-size `.cur`: it removes a plain background, crops, finds the tip of the arrow, and lets you click to set the exact click point. Animated GIFs become animated `.ani` cursors. |
| **AI Studio** | Bring your own API key (OpenAI, Google Gemini or any OpenAI-compatible service). Pick one of 14 ready-made style templates, type a few words, optionally add a reference picture, and get a wallpaper or a cursor. Make a whole matching cursor set from one result. Your last 20 prompts are one click away. |
| **Google Calendar** | Sign in with Google (read-only) and your week appears on your wallpaper, like Google Calendar's week view in frosted glass, or as a small bar in a corner. It shows the notes of what's on now and next (your task list for the session), works over still pictures and live wallpapers, leaves room for your desktop icons and stays up to date. Choose the layout, size, monitors and calendars, or hide event names while you share your screen. [Setup guide](docs/google-calendar.md) |
| **Windows colours** | Light / dark mode, the accent colour (pick one, or let it follow your wallpaper; experimental), and the lock screen picture. |
| **Automation** | Slideshow (every 5 minutes to every day, shuffle or in order), or day & night wallpapers with automatic light / dark mode. |
| **Troubleshooting** | Settings shows your Windows build and how live wallpapers are attached, lets you switch method (classic or Windows 11 24H2), restart them, and open the log. |
| **Tray app** | Keeps running quietly in the system tray, can start with Windows and brings your live wallpaper back after a restart. |

It ships with 6 original wallpapers, 4 animated scenes and 2 cursor sets (Midnight and Snow), all generated from code in this repo.

## Get started (no coding needed)

**Option A: ready-made app**
1. Open the [latest release](https://github.com/William20100221/Wall-Paper-Engine/releases/latest) and download `Driftwall-Setup-<version>-x64.exe` (most PCs) or `-arm64.exe` (ARM PCs such as Snapdragon). There are also zips if you'd rather not install anything.
2. Run the installer. For a zip: right-click it, choose **Extract All**, open the folder and double-click **Driftwall.exe**.
3. If Windows says *"Windows protected your PC"*, click **More info**, then **Run anyway** (the app is not code-signed yet).

**Option B: run from this folder**
- Double-click **`run.cmd`**. The first time it installs Node.js and the app's packages, then starts Driftwall.
- Double-click **`build.cmd`** to make your own installer and zip in the `release` folder.
- Double-click **`update.cmd`** to download the newest code from GitHub (this replaces local changes).
- Releases are made automatically: when `main` gets a new version number in `package.json`, GitHub builds the installers and zips for x64 and ARM64 on Windows and publishes the release, with `docs/releases/v<version>.md` as the notes (see `.github/workflows/release.yml`). `publish-release.cmd` can still upload zips you built yourself.

## Using AI Studio safely

- You need your own key: [OpenAI](https://platform.openai.com/api-keys) or [Google AI Studio](https://aistudio.google.com/app/apikey). Images cost money on your own account, so check the provider's pricing.
- Your key is **encrypted with Windows (DPAPI)** and saved in `%APPDATA%\Driftwall\secrets.json`, outside this project, so it can never be committed to Git. Only the last 4 characters are ever shown in the app.
- The key is only sent to the provider you picked, from the app's background process, never from the web page.

## Google Calendar on your desktop

<p align="center">
  <img src="docs/screenshots/calendar-desktop.jpg" width="720" alt="The week view on the wallpaper">
</p>

1. Open **Calendar** in Driftwall and follow the 5 one-time steps (about 5 minutes): they make a free Google Cloud "client" for your own copy of Driftwall. Each step has a button that opens the right Google page.
2. Click **Sign in with Google**. Your browser opens; choose your account and allow Driftwall to see your calendars.
3. Your week appears on the desktop. On the same page, choose **Week** (a week view over the whole wallpaper) or **Bar** (a small list in a corner), how much room to leave for your desktop icons, whether to show event details (the notes of what's on now and next), and which calendars to show.

Driftwall only asks for read-only access, keeps your sign-in encrypted with Windows (DPAPI) in `%APPDATA%\Driftwall\calendar-secrets.json`, never saves your events to disk, and only talks to Google. While your Google app is in *Testing*, Google signs you out every 7 days; the [setup guide](docs/google-calendar.md#stay-signed-in) shows how to stop that, and explains every error Google can show.

## How it works (for the curious)

```
src/
  main/            the "back end" (Node.js, runs with Windows access)
    main.js        window, tray icon, and every action the UI can ask for
    wallpaper.js   still wallpapers via SystemParametersInfo
    live.js        live wallpaper windows per monitor, auto-pause, parallax, offline web session, Explorer restart recovery
    media-helper.js a hidden page that converts WebP/AVIF and measures a wallpaper's colour
    native/
      win32.js            bindings to user32.dll (via koffi, no C++ compiler needed)
      desktop-host.js     puts a window behind the desktop icons (WorkerW technique, incl. Windows 11 24H2)
      desktop-wallpaper.js a different still picture per monitor (IDesktopWallpaper COM interface)
      registry.js         per-user registry access through advapi32 (Unicode-safe, no admin rights)
    cursors.js     Windows pointer roles, apply / restore / size, install.inf parsing
    curfile.js     writes .cur and animated .ani files from pixels
    automation.js  slideshow and day & night
    theme.js       Windows light / dark mode
    accent.js      Windows accent colour (experimental)
    lockscreen.js  lock screen picture (WinRT through the built-in Windows PowerShell)
    ai/prompts.js  the prompt templates and the rules added to every prompt
    ai/providers.js OpenAI, Gemini and OpenAI-compatible image APIs
    calendar/      Google sign-in (loopback + PKCE), reading events, keeping the agenda up to date
    plan.js        which monitors need a wallpaper window (live wallpapers, and stills under the calendar)
    library.js, settings.js, secrets.js   your files, settings and encrypted keys
  preload/         the small, safe bridge between the UI and the back end
  renderer/        the user interface (plain HTML/CSS/JS, no build step)
  live/            the page that plays inside each live wallpaper window + animated scenes + the calendar (week view and bar)
  helper/          the hidden page used by media-helper.js
assets/            icon, sample wallpapers, built-in cursor sets
scripts/           asset generator and build hook
test/              unit tests (run with: npm test)
```

Driftwall only changes per-user settings (`HKEY_CURRENT_USER`), never needs administrator rights, and keeps a backup of your original cursors.

## Developing

```bash
npm install
npm start        # run the app
npm test         # 66 unit tests
npm run build    # Windows installer + zip in ./release
python scripts/generate_assets.py   # re-draw the built-in artwork (needs pillow + numpy)
```

Known limitations and planned work are tracked in [Issues](https://github.com/William20100221/Wall-Paper-Engine/issues).

## License

Copyright © 2026 William ([William20100221](https://github.com/William20100221)). Released under the [MIT License](LICENSE). See [NOTICE.md](NOTICE.md) for third-party software and trademarks.

Driftwall is an independent project and is not affiliated with Microsoft, Valve / Wallpaper Engine, Lively Wallpaper, OpenAI or Google.
