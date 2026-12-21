# Gulabi Mahal CRM

The hotel's own CRM: its own app, its own database and its own address (`https://crm.gi24x7.in`).
It shares nothing with any other CRM or website. It was built from general ideas used in the GI EVENTS build
(sign-in, leads desk, live chat, cookie-free visitor count, backups), written new for a hotel.

## What it does

| Area | For the team (CRM screens at the CRM's address) | For the website |
|---|---|---|
| Enquiries & bookings | every enquiry and booking request, status (New, Contacted, Confirmed, Checked in, Checked out, Cancelled, Closed), room, dates, agreed rate, notes and history, earlier enquiries from the same phone or email, "Add a booking" for phone/WhatsApp/walk-in guests | `POST /api/leads` (enquiry form and booking dialog) |
| Calendar | 21 days of rooms × nights: confirmed stays and blocked dates | |
| Rooms & prices | "from" rate per room, most guests, offered on/off (administrators); festival and season prices (% extra or a fixed rate); blocked dates | `GET /api/public/stays/availability` |
| Live chats | "Available for chat" tick, waiting chats, take, reply, end; a chat nobody takes ends as missed | `/api/public/live-chat/status, start, poll, send, end` |
| Website visitors | today, yesterday, 7 and 30 days, 30-day bars, top pages, where visitors came from, countries and cities, phones vs computers, browsing now. No cookies, nothing that identifies anyone | `POST /api/public/page-view`, `/api/public/still-here` (`visits.js`) |
| My booking | guests' change and cancel requests, which the team confirms | `/api/public/stays/sign-in…`, `/bookings…` (booking reference + phone; or an emailed code once SMTP is set) |
| Team & settings | team members (administrator or team member), live chat and guest sign-in switches, backup download | |

Rules built in:

- Only a **confirmed** or **checked-in** stay holds a room. A website request never blocks a room by itself.
- A room cannot be confirmed twice for the same night, or on a blocked night.
- Only the addresses in `ALLOWED_ORIGINS` can send enquiries, chats and counts from a browser.
- Guests' change and cancel requests are requests: the team confirms them; nothing changes by itself.
- Team passwords are stored as bcrypt hashes; sessions, chat keys and guest codes are stored only as hashes.
- Visitor places: the CRM downloads DB-IP's free "IP to City Lite" file (CC BY 4.0) once a month into `GM_DATA_DIR/geo` and looks each new visitor's address up in memory; only daily counts per place are kept, never the address. `GEO_LOOKUP=off` switches it off.
- Daily database copy in `GM_DATA_DIR/backups` (14 kept), plus "Download a backup now" for administrators.

Not in this first version: WhatsApp messages from the CRM (sign-in codes by WhatsApp, answering chats from
WhatsApp), payments, and channel managers (Booking.com, Airbnb). Booking-site guests are added by hand with
"Add a booking".

## Go live on Hostinger

Steps marked **(owner)** need the hPanel or domain login.

1. **(owner) Create the subdomain.** hPanel > Domains (or Websites) > add `crm.gi24x7.in` as a subdomain of gi24x7.in.
   If gi24x7.in's DNS is not at Hostinger, add the record hPanel shows (an A record for `api`) where the DNS is held.
   Turn on the free SSL certificate for it.
2. **(owner) Create a Node.js web app** for `crm.gi24x7.in`: hPanel > Websites > Create site > **Web App** > domain `crm.gi24x7.in` >
   Import your Git repository > `gulabimahal`, branch `main`. Build settings: framework **Express** (or Other), Node **22.x**,
   package manager npm, entry file **`crm/server.js`**. The repository's top-level `package.json` installs the CRM's packages and
   `npm start` runs `crm/server.js`. A domain that is already a normal (Git/PHP) website can't be switched in place: remove that
   website first (it only holds a copy of the site), then create the Web App with the same domain.
3. **(owner) Environment variables** (same Node.js page), from `.env.example`:
   - `NODE_ENV=production`
   - `ALLOWED_ORIGINS=https://gi24x7.in,https://www.gi24x7.in` (add `https://gulabimahal.com,https://www.gulabimahal.com` when the site moves)
   - `CRM_PUBLIC_URL=https://crm.gi24x7.in`
   - `GM_DATA_DIR` = a private folder outside `public_html`, for example `/home/<user>/domains/crm.gi24x7.in/private`
   - `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD` (10+ characters), `INITIAL_ADMIN_NAME`
   - optional email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `ALERT_EMAILS`
4. **(owner) Start the app**, open `https://crm.gi24x7.in`, sign in, then **delete `INITIAL_ADMIN_PASSWORD`** from the variables and restart.
   `https://crm.gi24x7.in/api/health` should answer `{"ok":true}`.
5. In the CRM: check room rates, add festival prices and blocked dates, add the team, switch on live chat and guest sign-in when ready.
6. On the website: set `ON = true` in `visits.js` (visitor count). The enquiry form, booking dialog, availability, live chat and
   My booking already call `https://crm.gi24x7.in`.
7. Send one test booking from the website and confirm it in the CRM; check the calendar and the website's availability.

Moving to gulabimahal.com later: add its origins to `ALLOWED_ORIGINS`, and (if the CRM moves too) change `CRM_PUBLIC_URL` and the
website's `CRM_API` / `API` constants.

## Run it locally

```
npm install
INITIAL_ADMIN_USERNAME=owner INITIAL_ADMIN_PASSWORD='a long password' npm start   # http://localhost:3200
npm test
```

## Code map

- `server.js` starts the app; `src/config.js` reads the settings.
- `src/db.js` tables and the starting rooms; `src/auth.js` team sign-in.
- `src/routes/public.js` routes the website calls; `src/routes/staff.js` team routes.
- `src/stays.js` availability and prices; `src/livechat.js`; `src/visitors.js`; `src/mail.js`; `src/backup.js`.
- `public/` the team's screens (plain HTML, CSS and JavaScript, no build step).
- `test/` end-to-end tests of the routes (`npm test`).
