# Google Calendar on your desktop

Driftwall can show your Google Calendar on your wallpaper, in two ways:

- **Week**: a week view over the whole wallpaper, like Google Calendar's
  week view, in frosted glass: days side by side, the hours down the side,
  all-day events as bars on top and a red line at the current time.
- **Bar**: a small list of what's next in a corner.

Both can also show **event details**: the notes you wrote in an event in
Google Calendar (a task list for the session, links to what to study...) for
what's on now and what's next. In the week view they are in a panel on the
right; in the bar they are under those events.

It updates by itself every 5 minutes, after your PC wakes up, and when you
press **Refresh**. It works over still pictures and live wallpapers, on your
main monitor or on all of them.

<p align="center">
  <img src="screenshots/calendar-desktop.jpg" width="720" alt="The week view on the wallpaper">
</p>
<p align="center">
  <img src="screenshots/calendar-bar.jpg" width="720" alt="The bar in the top right corner">
</p>

The calendar is part of your wallpaper, so it sits behind your apps and
desktop icons and can't be clicked. Nothing on it looks like a button. To
open an event, right-click Driftwall in the tray and choose **Open Google
Calendar**.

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
calendar on the desktop and in the app; one click on **Sign in with Google** fixes it.

To stop this, open [Audience](https://console.cloud.google.com/auth/audience)
and click **Publish app**, then **Confirm**. Google may say that the app
needs verification: for an app only you use, you can ignore that. You will
just keep seeing the *"Google hasn't verified this app"* page when you sign
in, where you click **Continue**. Then sign in once more in Driftwall.

## Options

<p align="center">
  <img src="screenshots/calendar-page.png" width="720" alt="The Calendar page in Driftwall">
</p>

- **Layout**: **Week** (the whole wallpaper) or **Bar** (a corner).
- **Days shown** (week): **This week**, starting on the first day of the week
  you chose in Google Calendar, or **Today + 6 days**. Times use 12 or
  24 hours like your Google Calendar, and *Hide weekends* is followed too.
- **Corner** (bar): top right (default), top left, bottom right or bottom
  left. The bar never goes under the taskbar, and shows as many events as
  fit.
- **Show events for** (bar): today, 3 days, 7 days or 14 days.
- **Leave room for desktop icons**: your icons are always drawn on top of the
  wallpaper, so the calendar can start after them. Choose **Top** (icons in
  rows along the top, the default), **Left** (icons in columns, like a new
  Windows PC) or **None**, and how many rows or columns.
- **Monitors**: only the main monitor, or all of them.
- **Text size**: small, medium or large.
- **Show event names**: turn it off before sharing your screen; the calendar
  then says *Busy* instead of the event name, and names (and notes) are not
  even sent to the wallpaper.
- **Show event details**: the notes of what's on now and the next event
  (two upcoming ones when nothing is on). Bullet points become a list, and
  web addresses are shortened, because the wallpaper can't be clicked. In the
  app, the **Coming up** list shows every event's notes with real links, and
  a button that opens the event in Google Calendar.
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
- Events and their notes are kept in memory only and never written to disk.
  Driftwall talks only to Google. Notes are turned into plain text before
  they are shown, so nothing in them can run as code.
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
| The calendar is not on the desktop | Check **Show the calendar on the desktop** and the **Monitors** option. Driftwall must keep running in the tray. |
| Desktop icons cover the calendar | Change **Leave room for desktop icons** (Top or Left) and the number of rows or columns. |
| The picture behind the calendar looks cut off or stretched | Driftwall copies the fit (Fill, Fit, Stretch, Tile, Centre, Span) and the background colour you chose in Windows Settings > Personalisation > Background. After changing them there, wait up to 30 seconds. |

## How it works (for the curious)

- `src/main/calendar/google-auth.js`: sign-in (loopback redirect + PKCE),
  token refresh and revoke.
- `src/main/calendar/google-calendar.js`: reads the calendar list, this
  week's and the coming events (`singleEvents=true`, only the fields the
  calendar needs, including each event's notes) and merges them. Notes,
  which Google stores as simple HTML, become plain text here
  (`descriptionToText`).
- `src/main/calendar/service.js`: keeps the agenda up to date and decides what
  the app and the desktop calendar may see.
- `src/main/plan.js`: a monitor showing a still picture gets a wallpaper
  window with the same picture, drawn with the same fit and background colour
  as Windows, while the calendar is on, so the calendar can be drawn behind
  your desktop icons. Live wallpapers draw the calendar themselves.
- `src/live/calendar.js` and `calendar.css`: the week view, the details
  panel and the bar. Event names and notes are only ever inserted as plain
  text.
- Besides your events, Driftwall reads three of your Google Calendar settings
  (first day of the week, 24-hour time, hide weekends) so the week looks like
  yours.
