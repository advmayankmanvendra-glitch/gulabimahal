# Gulabi Mahal Guest House website

A single static page for Gulabi Mahal Guest House, B1/184 Assi Ghat, Varanasi. No build step: upload the files as they are.

| File | What it is |
| --- | --- |
| `index.html` | The whole site: rooms, story, experiences, location, FAQ, enquiry form and the "Ask Gulabi Mahal" assistant |
| `llms.txt` | Plain facts for AI assistants and search |
| `images/` | Photos. `images/house/facade.jpg` and `images/rooms/<id>.jpg` (ganga, court, banaras, deluxe, family) are waiting for the owner's real photos; until then the page shows illustrations |

## Enquiries

The enquiry form posts to the CRM at `https://api.gi24x7.com/api/leads` (the `CRM_API` constant in `index.html`; empty turns it off). If that fails, the guest still gets WhatsApp and email buttons. The CRM's `ALLOWED_ORIGINS` must list the site's address.

## Assistant

"Ask Gulabi Mahal" is rule-based (no outside AI), on the pattern of the GI EVENTS assistant. Its answers are the `KB` array in `index.html`, built only from facts on the page; the FAQ section and its search data are made from the same array. Anything not on the site is passed to the team on WhatsApp.

## Hosting

Static hosting of any kind. On Hostinger: Git deploy of this repository into `public_html` (or a subfolder for a demo).
