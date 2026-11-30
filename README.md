# BolBill

Voice billing for small shops in India. You say the order out loud, the app turns it into a GST
invoice with a UPI payment QR, and you can send it to the customer on WhatsApp.

Saying "Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST" gives a bill of
₹18,000 + ₹1,620 CGST + ₹1,620 SGST = ₹21,240.

## Running it

```
docker compose up --build
```

Open http://localhost:3000. No `.env` file or API key is needed. To change the port, copy
`.env.example` to `.env` and set `APP_PORT`.

Without Docker, any static file server works: `python -m http.server 3000`.

Tests run in the browser at http://localhost:3000/tests.html.

## What it does

- Takes a whole order in one go: customer, items, quantity, rate and GST.
- Works in English, Hindi (including Hinglish), Bengali, Marathi, Gujarati, Punjabi, Tamil, Telugu,
  Kannada, Malayalam and Odia. You pick the language when the app first opens.
- Reads the bill back and asks for anything missing, such as the GST rate.
- Any field can be fixed by tapping it, or by saying "quantity 60", "GST 12 percent" and so on.
- Uses CGST + SGST when the customer is in your state and IGST when they're not.
- Makes an A4 invoice PDF, a UPI QR code and a WhatsApp message for each bill.
- Tracks udhaar (credit). Say "Sharma ka paisa baaki" to keep a bill unpaid, "paisa aa gaya" when
  it's paid, or ask "kiska paisa baaki hai?". One tap sends a WhatsApp reminder with a UPI link.
- Tracks what the shop owes suppliers. Say "Gupta ko 5000 dene hain" to add it, "Gupta ko de diya"
  when it's paid, or ask "kisko kitna dena hai?". Home shows "To collect" and "To pay" side by side.
- Bills tab lists every bill, with search, date and unpaid filters, and CSV export.
- Store Stats shows the week's sales and top items, and answers questions like
  "how many pipes sold this week?"
- Remembers each item's last price and returning customers' details.

A week of sample bills is included so the stats aren't empty on first run.

## Browser support

Voice input needs Chrome or Edge (Safari also works) and an internet connection, because the
browser does the speech recognition. It works on localhost. On a phone over your local network you
need HTTPS. If voice isn't available, you can type the order instead.

## Optional: AI parsing with Claude

An optional service sends the order text to Claude, which helps with unusual phrasing. It only
runs if you turn it on and add a key:

```
cp .env.example .env    # then fill in ANTHROPIC_API_KEY
docker compose --profile ai up --build
```

Without it the app uses its own parser, and Settings shows AI as off. When it is on, what you say
is sent to Anthropic's API.

## Code

Plain JavaScript with no frameworks or npm packages. The QR code and PDF generators are written
from scratch.

```
src/main.js                              screens and voice flow
src/parser.js                            speech text -> bill
src/nlp.js, src/script.js, src/lexicon.js  language handling
src/gst.js                               tax calculations
src/history.js                           bill history and CSV export
src/dues.js                              to collect / to pay: voice commands, totals, reminders
src/stats.js                             weekly stats
src/qr.js, src/pdf.js, src/invoice.js    QR code and invoice PDF
src/locales.js                           text in all 11 languages
ai/server.py                             optional Claude service
tests/                                   browser test suite
```
