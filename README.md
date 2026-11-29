# BolBill — bolo aur GST bill banao 🎙️🧾

A thumb-friendly, voice-first **GST billing web app** for Indian shopkeepers, kirana owners,
hardware dealers and wholesale traders. Speak the whole order in Hinglish at a busy counter —
BolBill turns it into a GST tax invoice with a UPI QR, ready to share on WhatsApp.

> “Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST.”
> → Subtotal ₹18,000 · CGST 9% ₹1,620 · SGST 9% ₹1,620 · **Total ₹21,240**

No login, no backend, **no API keys**. Zero dependencies — everything (Hinglish parser, QR
encoder, PDF writer) is hand-written vanilla JavaScript.

---

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**. That's it — no `.env` needed (see `.env.example` to change the port).

Without Docker, any static server works, e.g. `python -m http.server 3000`.

Test suite (runs in the browser, no tooling): **http://localhost:3000/tests.html** — 36 tests covering
the parser, Hindi numbers, edit commands, GST maths, weekly stats, QR and PDF structure.

### Voice needs
- **Chrome or Edge** (desktop or Android) — they implement the Web Speech API (`hi-IN`). Safari 14.5+ also works.
- A **secure origin**: `http://localhost` is fine. From a phone on your LAN use HTTPS (or a tunnel), otherwise the browser blocks the mic.
- Internet (the browser's speech service runs online).
- No mic / unsupported browser? Tap ⌨️ **Type karein** — typed Hinglish goes through the exact same parser.

---

## The flow

| Step | What happens |
|---|---|
| **Home** | Big **Tap to Speak** mic at the bottom, today/week sales, recent bills (mock + new), Store Stats tab, one-time Settings (UPI ID, home state, shop name, optional GSTIN — the state auto-fills from the GSTIN). |
| **Speak** | Tap-to-speak only. Live transcript appears word-by-word while listening. **Re-record** button, or just say **“Wapas suno”**. |
| **Parse + GST** | Customer, items (several allowed), quantity, unit, rate, GST %, customer state. Same state → CGST + SGST, different state → **IGST**. HSN codes auto-filled for common items. |
| **Confirm + Edit** | Large summary card. **Every field is tappable**; GST is one-tap chips. Or edit by voice: “Quantity 60 kar do”, “pipe ka rate 400”, “GST 12 percent”, “customer ka naam Verma Stores”, “state Gujarat”, “aur 20 elbow 25 rupaye”, “Haan confirm”. **Edit Manually** opens a full form. |
| **Missing info** | The field turns **amber** and the app asks one short question with `speechSynthesis`: *“Kitna percent GST lagana hai?”*, *“Customer ka naam kya hai?”* — just answer (“atharah”, “Sharma Traders”). |
| **Read-back** | *“Sharma Traders ke liye 50 pipe, 360 rupaye each, 18% GST, total 21,240 rupaye. Confirm karein?”* (Devanagari text is spoken when a Hindi voice is installed, so it sounds natural.) |
| **PDF + Share** | Clean A4 GST tax invoice (PDF), UPI deep link + QR (`upi://pay?pa=…&am=…`), one-tap **WhatsApp** (shares the PDF via the share sheet on phones; opens `wa.me` with the bill summary on desktop and downloads the PDF). The sale is added to stats instantly. |
| **Store Stats** | Weekly card: total sale, items sold, bills, average bill, top-selling items, 7-day chart (with table view). Ask by voice: *“Is hafte kitne pipe bike?”* → *“Is hafte total 140 pipe aur 320 items bike hain, total sale 68,400 rupaye.”* |

### Try these (speak or type)
```
Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST
शर्मा ट्रेडर्स को पचास पाइप, साढ़े तीन सौ रुपये हर एक, अठारह प्रतिशत जीएसटी
Gupta Hardware ke liye 20 bori cement 380 rupaye aur 50 elbow 25 rupaye, 18% GST
Patel Brothers Gujarat wale ko 40 pipe 360 rupaye, GST 18        (→ IGST)
Verma Kirana ko 10 kilo cheeni 48 rupaye kilo                     (→ asks for GST)
Is hafte kitne pipe bike?   ·   Aaj ki sale kitni hui?   ·   Sabse zyada kya bika?
```
The mock week is tuned so that after the first demo order the stats answer matches the brief exactly
(140 pipes, 320 items, ₹68,400).

---

## How the Hinglish understanding works

Chrome's `hi-IN` recogniser returns a **mix of Devanagari and Roman** (`शर्मा ट्रेडर्स को 50 पाइप 360 रुपए each`).
`src/nlp.js` normalises that in five steps:

1. **Script** — Devanagari digits → 0-9; Devanagari words → Roman via a business dictionary
   (`ट्रेडर्स → traders`, `चीनी → cheeni`) with a rule-based transliterator + schwa deletion as fallback
   (`कमल → kamal`, `शर्मा → sharma`).
2. **Phrases** — verb phrases removed so “quantity 60 **kar do**” doesn’t become the number 2;
   “har ek” → *each*, “ke liye / ka bill” → customer marker, “bina GST” → 0%, state names → state tokens.
3. **Classify** — numbers, multipliers (sau, hazaar, lakh), fractions (saade, sava, paune), keywords
   (rupaye, percent, GST, rate, quantity…), units (bori, kilo, peti, darjan…), fillers.
4. **Numbers** — Hindi number grammar: *saade teen sau* = 350, *dedh sau* = 150, *paune do sau* = 175,
   *ek hazaar do sau* = 1200, *साढ़े 300* = 350 — while “50 360” stays two numbers.
5. **Sizes** — “4 inch” becomes part of the item name, not a quantity.

`src/parser.js` then extracts the GST rate, customer (“X ko”, “X ke liye”, “bill for X”, “customer X”),
customer state, and items via a small role-based state machine (a number next to *rupaye/each/rate* is a
rate; next to an item or unit it’s a quantity). The recogniser’s alternative transcripts are all parsed
and the most complete one wins.

## Project layout

```
index.html            app shell
src/main.js           views, voice flow, follow-ups, edits, share
src/nlp.js            tokenizer, transliteration, Hindi number assembly
src/lexicon.js        Hinglish/Hindi vocabulary, states + GST codes, HSN map
src/parser.js         order / edit-command / stats-question understanding
src/gst.js            CGST/SGST/IGST maths, ₹ formatting, amount in words, UPI link
src/store.js          localStorage + mock bills (dates relative to today)
src/stats.js          weekly summary + Hinglish answers
src/voice.js          Web Speech API (tap-to-speak) + speechSynthesis read-back
src/qr.js             QR encoder (ISO 18004, byte mode, level M) — no library
src/pdf.js            minimal PDF 1.4 writer — no library
src/invoice.js        GST tax-invoice layout, WhatsApp text
src/styles.css        mobile-first, high-contrast UI
tests.html, tests/    in-browser test suite
Dockerfile, nginx.conf, docker-compose.yml
```

## Notes & limits (prototype)
- One GST rate per bill (applies to all items).
- Data lives in the browser (`localStorage`); Settings → “demo reset” clears created bills.
- PDF uses the built-in Helvetica font, so Devanagari names are transliterated to Roman on the invoice.
