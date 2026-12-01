# Google Calendar on your desktop

Driftwall can show your next events from Google Calendar in a corner of your
wallpaper. The card updates by itself every 5 minutes, after your PC wakes
up, and when you press **Refresh**. It works over still pictures and live
wallpapers, on your main monitor or on all of them.

<p align="center">
  <img src="screenshots/calendar-desktop.jpg" width="720" alt="The calendar card on a live wallpaper">
</p>

Driftwall only asks Google for **read-only** access
(`calendar.readonly`): it can see your calendars, but it can never add,
change or delete anything.

## Why there is a setup step

Google asks every app that reads calendars to have its own sign-in "client"
in Google Cloud. Driftwall is a free, open-source app with no server of its
own, so instead of sharing one client between everyone, you make your own.
It is free and takes about 5 minutes, once. Nothing is billed: the Calendar
API has no cost for this kind of use.

## Setup (about 5 minutes)

Use the same Google account as your calendar for all of these steps. In
Driftwall, open **Calendar** in the sidebar: every step has a button that
opens the right page.

1. **Create a project.** Go to
   [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate),
   give it any name (for example *Driftwall*) and click **Create**.
2. **Turn on the Google Calendar API.** Open
   [the Calendar API page](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com),
   check that your new project is selected at the top, and click **Enable**.
3. **Set up the sign-in screen.** Open
   [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click
   **Get started**:
   - App name: `Driftwall`
   - User support email and contact email: your Gmail address
   - Audience: **External**
   - Agree to the policy and click **Create**.

   Then open [Audience](https://console.cloud.google.com/auth/audience), find
   **Test users**, click **Add users** and add your own Gmail address.
4. **Create a client for Driftwall.** Open
   [Clients](https://console.cloud.google.com/auth/clients), click
   **Create client**, choose Application type **Desktop app**, name it
   *Driftwall* and click **Create**. Click **Download JSON** in the window
   that appears (Google only shows the secret once).
5. **Give the file to Driftwall.** In Driftwall's Calendar page, drop the
   downloaded `client_secret_....json` file on the box (or click it to choose
   the file). You can also paste the Client ID and Client secret instead.
6. **Sign in.** Click **Sign in with Google**. Your web browser opens:
   choose your account, click **Continue** on the *"Google hasn't verified this
   app"* page (it is your own app), tick the calendar permission, and click
   **Continue**. Go back to Driftwall: your calendar is on your desktop.

## Stay signed in

While your app's publishing status is **Testing** (the default), Google ends
the sign-in after **7 days**. Driftwall then shows *"sign in again"* on the
desktop card and in the app; one click on **Sign in with Google** fixes it.

To stop this, open [Audience](https://console.cloud.google.com/auth/audience)
and click **Publish app**, then **Confirm**. Google may say that the app
needs verification: for an app only you use, you can ignore that. You will
just keep seeing the *"Google hasn't verified this app"* page when you sign
in, where you click **Continue**. Then sign in once more in Driftwall.

## Options

<p align="center">
  <img src="screenshots/calendar-page.png" width="720" alt="The Calendar page in Driftwall">
</p>

- **Corner**: top right (default, away from desktop icons), top left, bottom
  right or bottom left. The card never goes under the taskbar.
- **Monitors**: only the main monitor, or all of them.
- **Size**: small, medium or large.
- **Show events for**: today, 3 days, 7 days or 14 days.
- **Show event names**: turn it off before sharing your screen; the card then
  says *Busy* instead of the event name, and names are not even sent to the
  wallpaper.
- **Calendars**: tick the calendars you want. Calendars you have not chosen
  follow what you show in Google Calendar itself.

Declined events, cancelled events and *working location* markers are not
shown. The same meeting in two of your calendars is shown once.

## Privacy and security

- Sign-in uses Google's recommended method for desktop apps: your normal
  browser, a one-time local address on this PC (`127.0.0.1`), and PKCE.
  Driftwall never sees your Google password.
- Your sign-in (a *refresh token*) and the client secret are encrypted with
  Windows (DPAPI) in `%APPDATA%\Driftwall\calendar-secrets.json`. Only your
  Windows account on this PC can read them. They are never in any project
  file or in Git.
- Events are kept in memory only and never written to disk. Driftwall talks
  only to Google.
- **Sign out** removes the sign-in from your PC and asks Google to revoke
  Driftwall's access. You can also remove it at any time at
  [myaccount.google.com/connections](https://myaccount.google.com/connections).

## If something goes wrong

| What you see | What to do |
|---|---|
| Browser: *"Access blocked: Driftwall has not completed the Google verification process"* | Your Gmail is not a test user yet. Do the last part of step 3 (Audience > Test users), then sign in again. |
| Browser: *"Error 400: redirect_uri_mismatch"* or *"invalid_request"* | The client is not a **Desktop app** client. Create a new client with Application type *Desktop app* (step 4) and give Driftwall the new JSON file. |
| Driftwall: *"The Google Calendar API is not turned on"* | Do step 2 in the same project as your client, wait a minute and press **Refresh**. |
| Driftwall: *"Google did not accept the client ID or secret"* | The client was deleted, or the ID and secret come from different clients. Click **Change Google client** and add the JSON file again. |
| Driftwall: *"Driftwall needs permission to see your calendar"* | On Google's consent page, tick *See and download any calendar you can access*. |
| Signed out every week | See [Stay signed in](#stay-signed-in). |
| The card is not on the desktop | Check **Show the calendar on the desktop** and the **Monitors** option. Driftwall must keep running in the tray. |

## How it works (for the curious)

- `src/main/calendar/google-auth.js`: sign-in (loopback redirect + PKCE),
  token refresh and revoke.
- `src/main/calendar/google-calendar.js`: reads the calendar list and events
  (`singleEvents=true`, only the fields the card needs) and merges them.
- `src/main/calendar/service.js`: keeps the agenda up to date and decides what
  the app and the desktop card may see.
- `src/main/plan.js`: a monitor showing a still picture gets a wallpaper
  window with the same picture while the calendar is on, so the card can be
  drawn behind your desktop icons. Live wallpapers draw the card themselves.
- `src/live/calendar.js` and `calendar.css`: the card itself. Event names are
  only ever inserted as plain text.
