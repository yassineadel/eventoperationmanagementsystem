# Venue layout files

Venue layouts are authored by the development team as JSON, not through an admin editor (BRD §4.5).
One file per venue. Adding a venue = adding a file here.

The two launch venues are real Egyptian venues, but their layouts and capacities are **simplified
for the project**. They are not the venues' official seat maps.

| File | Type | Capacity |
|---|---|---|
| `cairo-opera-house-small-hall.json` | SEATED | 240 (Orchestra 160, Balcony 80) |
| `al-manara-arena.json` | STANDING | 2000 (Front Stage 600, VIP 300, General Admission 950, Family & Friends 150 for invited guests) |

## Common fields

| Field | Meaning |
|---|---|
| `slug` | Unique id for the file, kebab-case. Must match the filename. |
| `name`, `address`, `city`, `country` | Shown on the event page (FR-EVT-02). |
| `latitude`, `longitude` | Map pin (FR-EVT-02, FR-TKT-07). Approximate. |
| `type` | `SEATED` or `STANDING`. Decides which of `sections` / `zones` is used. |
| `capacity` | Total admissions. Must equal the sum of seats or zone capacities. |
| `categories` | Category **keys** the venue offers. Prices are NOT here: the admin sets price and service fee per category when creating an event (FR-ADM-07). |
| `categories[].invitationOnly` | Optional. `true` keeps the area for invited guests (e.g. Family & Friends): it is drawn on the map but never sold, and an event's invitation limit can't exceed its places. |
| `stage` | `position` (top, bottom, left, right). Optional `area` and `runway` rectangles draw the stage exactly where it stands. |
| `aspect` | Optional width ÷ height of the plan drawing (default 1.2), so the plan keeps the venue's real proportions. |

## SEATED: `sections`

Each section has `rows`; each row has a `label`, a seat count `seats`, and one `category`.
Seats are numbered `1..seats` left to right. A seat's label is `SECTION-ROW-NUMBER`, e.g. `ORC-A-7`.
Every seat belongs to exactly one category because the category is set per row (FR-TKT-13).

## STANDING: `zones`

Each zone has a `category`, a `capacity`, and a rectangle (`x`, `y`, `width`, `height`) in a
0-100 coordinate space, so the frontend can draw where the zone sits (FR-TKT-20).
A zone that isn't a rectangle adds `points`, its outline as `[x, y]` corners inside that rectangle
(Al Manara's General Admission is a trapezoid that widens toward the back).

When `stage.area` is set, the booking page draws the venue as a floor plan (stage, runway, every
zone in place, invitation areas marked). Without it, zones are listed under the stage as before.

## Validation rules (enforced by the loader)

1. `slug` unique and matches the filename.
2. Every `category` used by a row or zone is declared in `categories`.
3. Every declared category is used at least once.
4. No duplicate section keys, row labels within a section, or zone keys.
5. Sum of seats / zone capacities equals `capacity`.
6. `SEATED` files have `sections` and no `zones`; `STANDING` files the reverse.

## Venue photos

`image` points to a real photo of the venue in `Frontend/public/event-images/venues/`. Venues without
one (Al Manara, El Gomhouria) show an "Illustrative photo" until a licensed photo is added.
All photos are from Wikimedia Commons, resized to 1280 px wide:

| Venue | Source file | Licence |
|---|---|---|
| Cairo Opera House | Cairo Opera House at evening 06.jpg | CC BY-SA 4.0 |
| Sayed Darwish Theatre | Sayed Darwish Theatre in Alexandria, in Alexandria.JPG | CC BY-SA 4.0 |
| Bibliotheca Alexandrina | Bibliotheca Alexandrina GLAM EGY 05.jpg | Public domain |
| Giza Pyramids Plateau | Pyramid of Giza at night - panoramio.jpg | CC BY 3.0 |
| Cairo Stadium Indoor Halls | Egypt x Germany. August 11, 2009.jpg | CC BY-SA 3.0 |
| El Sawy Culturewheel | ZamalekSawyCultureWheel.jpg | CC BY-SA 4.0 |
| Ewart Memorial Hall (AUC Tahrir) | American University in Cairo.JPG | CC BY-SA 3.0 |
