# Gulabi Mahal Heritage Stay website

A single static page for Gulabi Mahal Heritage Stay, B1/184 Assi Ghat, Varanasi. No build step: upload the files as they are.

| File | What it is |
| --- | --- |
| `index.html` | The whole site: rooms, story, experiences, location, FAQ, enquiry form and the "Ask Gulabi Mahal" assistant |
| `llms.txt` | Plain facts for AI assistants and search |
| `images/` | Photos. `images/house/facade.jpg` and `images/rooms/<id>.jpg` (ganga, court, banaras, deluxe, family) are waiting for the owner's real photos; until then the page shows illustrations |

## Enquiries

The enquiry form posts to the CRM at `https://api.gi24x7.in/api/leads` (the `CRM_API` constant in `index.html`; empty turns it off). If that fails, the guest still gets WhatsApp and email buttons. The CRM's `ALLOWED_ORIGINS` must list the site's address.

## Assistant

"Ask Gulabi Mahal" is rule-based (no outside AI), on the pattern of the GI EVENTS assistant. Its answers are the `KB` array in `index.html`, built only from facts on the page; the FAQ section and its search data are made from the same array. Anything not on the site is passed to the team on WhatsApp.

## Live chat with the team

"Talk to the team" checks the CRM (`GET /api/public/live-chat/status`). When someone is reachable it offers "Chat with our team now", which uses `POST /api/public/live-chat/start|poll|send|end`. The team answers on the CRM's Live Chats page or from their own WhatsApp (LIVE, TAKE C-101, END C-101). Set up on the CRM: Settings > Live chat (switch on), each person's WhatsApp number on the Live Chats page, and the Meta webhook `https://api.gi24x7.in/api/whatsapp/webhook`. WhatsApp, call and email are always offered as well.

## Hosting

Static hosting of any kind. On Hostinger: Git deploy of this repository into `public_html` (or a subfolder for a demo).

## Heritage concept artwork (December 2026)

`images/concepts/` contains an AI-generated Ganga dusk hero and five room-themed illustrations, optimized as WebP. These are illustrative artwork, not verified property photographs. Each room card carries a visible label. Original owner photo paths remain untouched.

The hero uses an SVG image with three CSS-animated flame/glow overlays. A pause button, reduced-motion preference, page visibility and intersection visibility control the animation. Mobile shows the scene above the text to keep both readable. No animation library or video download is needed.


## Journey, experiences and Varanasi guide

The eight dawn-to-night tiles use `images/journey/` artwork. Four matching scenes are reused by the five experience cards; the fifth has a dedicated arrival image. All nine images are lazy-loaded WebP illustrations. Mobile day tiles stack so every moment remains visible.

`images/varanasi-guide.svg` is a hand-authored, labelled orientation map, also embedded inline on the page. It includes eight ghats and seven landmarks, with keyboard-accessible Google Maps links, a separate Sarnath inset, and an explicitly approximate heritage stay marker. The map scrolls horizontally on small screens. It is not a navigation or scale map. Geographic context: https://varanasi.nic.in/tourist-places/ and https://varanasi.nic.in/adventures/ .

Validation: JavaScript/JSON syntax, executed generation of all eight day and five experience cards with local asset checks, SVG XML parsing and all fifteen destination links. Browser rendering was not verified in this environment.

## Agent-ready files (added 21 Dec 2026)

- `robots.txt` (crawl policy, `Content-Signal: search=yes, ai-input=yes, ai-train=no`, sitemap pointer) and `sitemap.xml`.
- `about.html`, `contact.html`, `terms.html` (terms and privacy), linked from the homepage footer.
- `index.md`: the homepage as Markdown. `.htaccess` serves it for `Accept: text/markdown` and adds an RFC 8288 `Link` header (llms.txt, index.md, sitemap). Tested on Apache 2.4; Hostinger runs LiteSpeed, which reads the same rules.
- Structured data in the homepage head is static: WebSite, WebPage, Organization, LodgingBusiness (rooms as HotelRoom, experiences as Service offers) and FAQPage. If FAQ answers change in the KB, update the FAQPage block too.
- WebMCP: the page registers `get_property_info`, `ask_gulabi_mahal` and `prepare_stay_enquiry` with `navigator.modelContext` when a browser offers it, and the enquiry form carries `toolname`/`tooldescription`. Nothing is sent without the guest pressing Send.
- No MCP Server Card: there is no MCP server to describe yet. If the CRM at api.gi24x7.in gets one, publish `/.well-known/mcp/server-card.json` pointing at it.

**Domain:** these files use `https://gi24x7.in`. When the site moves to gulabimahal.com, replace it in `index.html` (canonical, og:url, JSON-LD), `about.html`, `contact.html`, `terms.html`, `robots.txt`, `sitemap.xml`, `llms.txt` and `index.md`.

## Rates and direct booking (added 21 Dec 2026)

Starting rates per room per night (owner approved): Banaras Heritage Chamber ₹7,500, Traditional Family Chamber ₹20,000, Ganga Heritage Chamber ₹10,000, Royal Courtyard Suite ₹13,750, Deluxe Heritage Suite ₹16,250. They live in the `rooms` array (`from`) and in the static JSON-LD, `llms.txt`, `index.md` and `about.html`.

"Book now" and "Book this room" open a three-step booking dialog (dates, room, details). The request goes to the CRM as a lead (`event_type: "Hotel booking request"`, `metadata.intent: "booking_request"`, plus nights, arrival time and the rate shown). If the CRM cannot be reached, the guest gets the same request ready for WhatsApp or email. A stay is booked only once the team confirms it.

**Live availability (for the CRM team).** The GI EVENTS CRM has no availability API today, so the dialog shows starting rates and "on request". When the CRM adds this route, the dialog uses it automatically, with no change to the site:

```
GET https://api.gi24x7.in/api/public/stays/availability?property=gulabimahal&check_in=YYYY-MM-DD&check_out=YYYY-MM-DD&guests=2
200 {"rooms":[{"id":"ganga","available":true,"nightly_rate":10000,"currency":"INR"}, {"id":"court","available":false}, ...]}
```

Room ids: ganga, court, banaras, deluxe, family. A room missing from the list, or with `available:false`, is shown as not available. `nightly_rate` is optional. Any error or timeout (6 s) falls back to starting rates. The site's origin must be in the CRM's ALLOWED_ORIGINS.

## Guides, Hindi page and My booking (added 21 Dec 2026)

- Guides: `guides.html` (index), `ganga-aarti.html`, `dev-deepawali.html` (13 Nov 2027, with Event schema), `sarnath.html`, `how-to-reach.html`. Linked from the header, footer and the Experiences section; in `sitemap.xml` and `llms.txt`.
- Hindi: `hi.html`, with hreflang links both ways. The booking dialog and assistant stay in English; the Hindi page books through WhatsApp with a Hindi message.
- Booking references: each booking request gets a reference like `GM-270210-ABCD` (check-in date plus 4 random letters), shown to the guest, put in the WhatsApp/email text and sent as `metadata.booking_ref`. The browser keeps the guest's last 10 requests (reference, dates, room) in localStorage for `my-booking.html`.

**My booking (`my-booking.html`), passwordless.** Until the CRM opens the routes below, the page says online sign-in is not open yet and offers change/add/cancel as ready-made WhatsApp messages, plus the requests sent from this browser. The GI EVENTS CRM today has an emailed sign-in link and Google sign-in for its own My Event portal (cookie scoped to `/api/customer`, links landing on the GI site), but no stay bookings, no WhatsApp codes and no change/cancel. Routes the CRM would need (all JSON, `property: "gulabimahal"`, rate-limited, codes stored hashed):

```
GET  /api/public/stays/sign-in                      -> {open:true|false}
POST /api/public/stays/sign-in/start      {contact, channel:"email"|"whatsapp"} -> {token, sent_to (masked)}
POST /api/public/stays/sign-in/verify     Bearer token, {code}                  -> {session}
POST /api/public/stays/sign-in/reference  {reference, phone}                    -> {session}
GET  /api/public/stays/bookings           Bearer session -> {bookings:[{reference,status,status_label,check_in,check_out,guests,room,can_change,can_cancel}]}
POST /api/public/stays/bookings/:ref/change  Bearer session, {check_in, check_out, note}
POST /api/public/stays/bookings/:ref/cancel  Bearer session, {}
POST /api/public/stays/sign-out           Bearer session
```

Changes and cancellations are requests the team confirms; 401 sends the guest back to sign-in. The session token lives in sessionStorage only.

## Visitor counts (added 21 Dec 2026)

Every page loads GoatCounter (`https://gulabimahal.goatcounter.com/count`): cookie-free, no personal data, no backend needed. It counts only once the GoatCounter account with the code `gulabimahal` exists; until then the request fails quietly. Stats: https://gulabimahal.goatcounter.com. For reports through the API, create a key under the account menu → API and use `Authorization: Bearer <key>` on `/api/v0/stats/total` and `/api/v0/stats/hits`.

**GI CRM visitor counter.** `visits.js` (on every page) can also send page views to the GI CRM's own cookie-free counter (`POST /api/public/page-view`, `/api/public/still-here`, the same format as GestureIndia's `analytics.js`, plus `site: "gulabimahal"`). It is switched off (`ON = false`) because today the CRM counts every website as one: hotel visits would be added to GestureIndia's numbers, and `/` would be the same page for both. CRM changes needed before switching it on: (1) add the hotel's origins (https://gi24x7.in, later https://gulabimahal.com) to `ALLOWED_ORIGINS`; (2) store a site key per page view (from the `site` field or the request's Origin) in the `site_visitor_*` tables, and let the Website Visitors page pick the site. Then set `ON = true`. Team devices: open any page once with `?gm_internal=1` to stop counting that browser.
