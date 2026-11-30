# BolBill — voice-first GST billing in 11 Indian languages 🎙️🧾

A thumb-friendly **GST billing web app** for Indian shopkeepers, kirana owners, hardware dealers
and wholesale traders. Speak the whole order at a busy counter — in English, Hindi/Hinglish or your
regional language — and BolBill turns it into a GST tax invoice with a UPI QR, ready for WhatsApp.
A **female voice assistant** reads the bill back and asks for anything missing, in the same language.

> “Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST.”
> “ஷர்மா டிரேடர்ஸுக்கு 50 பைப் ஒவ்வொன்றும் 360 ரூபாய் 18% ஜிஎஸ்டி”
> → Subtotal ₹18,000 · CGST 9% ₹1,620 · SGST 9% ₹1,620 · **Total ₹21,240**

No login, no backend, **no API keys**. Zero dependencies — the multilingual parser, QR encoder and
PDF writer are hand-written vanilla JavaScript.

---

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**. No `.env` needed (see `.env.example` to change the port).
Without Docker, any static server works, e.g. `python -m http.server 3000`.

Test suite (runs in the browser, no tooling): **http://localhost:3000/tests.html** — 65 tests:
parser, Hindi number words, edit commands, every language's example phrases, female-voice choice,
remembered prices/customers, GST maths, weekly stats, QR and PDF structure.

### Optional: AI understanding (Claude)

Off by default — the app never needs it. When switched on, every spoken order is also sent to
Claude, which returns the bill fields as validated JSON. It copes with any phrasing, number words in
any language, mis-heard words and mixed languages. The built-in parser fills the card instantly, the
card shows *“AI is checking…”*, and the AI's answer refines it (an edit made meanwhile always wins).
If the service, the key or the network is missing, the app silently keeps its own parse.

```bash
cp .env.example .env          # then set ANTHROPIC_API_KEY=... in .env
docker compose --profile ai up --build
```

Without Docker: `pip install -r ai/requirements.txt`, set `ANTHROPIC_API_KEY`, then
`python ai/server.py --static .` and open http://localhost:3000 (serves the app + AI, this PC only).

- Model: `claude-opus-5-5` by default (`AI_MODEL` in `.env`), low effort for speed, structured JSON
  output, server-side refusal fallback enabled. The API key stays on the server (`ai/` service behind
  nginx `/api/`); requests are size- and rate-limited, and order text is never logged.
- Privacy: with AI on, what the shopkeeper says is sent to Anthropic's API to be understood.
- Settings shows whether AI understanding is on.

### Voice needs
- **Chrome or Edge** (desktop or Android) for speech recognition. Safari 14.5+ also works.
- A **secure origin**: `http://localhost` is fine. From a phone on your LAN use HTTPS (or a tunnel).
- Internet (the browser's speech service runs online).
- No mic / unsupported browser? Tap ⌨️ **Type** — typed text goes through the exact same parser.
- The assistant uses the best **female** voice the device has for the chosen language. Most natural:
  Microsoft Edge (“Swara”, “Pallavi”, “Shruti”, “Neerja”… *Natural* voices). If a device has no voice
  for a language, the assistant says the same line in English and the app shows a note.

---

## Languages

Chosen on first launch (changeable in Settings). The choice drives the **UI**, **speech recognition**
and the **assistant's voice**:

English · हिन्दी · বাংলা · मराठी · ગુજરાતી · ਪੰਜਾਬੀ · தமிழ் · తెలుగు · ಕನ್ನಡ · മലയാളം · ଓଡ଼ିଆ

How regional speech is understood (`src/script.js`, `src/nlp.js`, `src/lexicon.js`):
1. **One script for all.** Unicode lays out Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada
   and Malayalam in parallel blocks, so every Indic script is mapped onto Devanagari by offset, then
   transliterated to Roman with schwa deletion (`कमल → kamal`, `பைப் → paip → Pipe`).
2. **Billing words per language** — rupees, percent, GST, each, and, quantity, rate, yes, cancel,
   again, today, week, how many, sold… (`ரூபாய் / రూపాయలు / টাকা / રૂપિયા → rupees`).
3. **Case endings** — Tamil `-க்கு`, Telugu `-కి`, Kannada `-ಗೆ`, Bengali `-কে`, Marathi `-ला`,
   Gujarati `-ને`, Odia `-ଙ୍କୁ`, Malayalam `-ിന്`, Punjabi `ਨੂੰ` mark the customer
   (“ஷர்மா டிரேடர்ஸுக்கு” → customer *Sharma Traders*).
4. **Hindi/Hinglish number words** — *saade teen sau* = 350, *dedh sau* = 150, *ek hazaar do sau* = 1200.
   Regional recognisers return numbers as digits.

---

## The flow

| Step | What happens |
|---|---|
| **Language** | First launch shows a language picker (11 languages, each in its own script). |
| **Home** | Big **Tap to Speak** mic, today/week sales, recent bills (mock + new), Store Stats tab, one-time Settings (UPI ID, home state, shop name, optional GSTIN — state auto-fills from GSTIN). |
| **Speak** | Tap-to-speak only. Live transcript appears word by word. **Re-record** button, or say “Start over / Wapas suno / மீண்டும் …”. |
| **Parse + GST** | Customer, items (several allowed), quantity, unit, rate, GST %, customer state. Same state → CGST + SGST, other state → **IGST**. HSN codes auto-filled for common items. |
| **Confirm + Edit** | Large summary card. **Every field is tappable**; GST is one-tap chips. Or edit by voice: “Quantity 60”, “GST 12 percent”, “Confirm”… in any language. **Edit manually** opens a full form. |
| **Missing info** | The field turns **amber** and the assistant asks one short question (“How much GST should I add?” / “कितने प्रतिशत जीएसटी लगाऊँ?”) — just answer it. |
| **Read-back** | “Sharma Traders: 50 pipe at 360 rupees each, 18% GST. Total 21,240 rupees. Shall I confirm?” — in the chosen language, with a Siri-style animated orb + caption while speaking. |
| **PDF + Share** | A4 GST tax invoice (PDF), UPI deep link + QR, one-tap **WhatsApp** (PDF via share sheet on phones; `wa.me` + PDF download on desktop). The sale joins the stats instantly. |
| **Bills (history)** | Every bill ever made, grouped by day with day totals. Search by customer, item, bill number or amount; filter All / Today / This week / This month; hide sample bills. Tap a bill to re-download the PDF, re-share on WhatsApp or show the UPI QR. **Export CSV** (Excel-ready, GST split per bill) for your accountant. |
| **Store Stats** | Weekly card: total sale, items sold, bills, average bill, top-selling items, 7-day chart (with table view). Ask by voice: “How many pipes sold this week?” → *“This week, 140 pipe and 320 items in total were sold. Total sales: 68,400 rupees.”* |

The mock week is tuned so that after the first demo order the stats match the brief exactly
(140 pipes, 320 items, ₹68,400).

## Design

The UI follows the visual language of the **Microsoft Teams UI Kit (Fluent)** — brand purple
`#5B5FC7`, Segoe UI, 4 px controls, 8 px cards, Fluent shadows, underline tabs, tinted badges,
message bars and avatars — adapted for a mobile, thumb-first billing counter.

## Project layout

```
index.html            app shell
src/main.js           views, voice flow, follow-ups, edits, share
src/i18n.js           language list, t() lookup, spoken-line builder
src/locales.js        UI text + assistant lines + examples in 11 languages
src/script.js         any Indic script → Devanagari (parallel Unicode blocks)
src/nlp.js            tokenizer, transliteration, number assembly, case endings
src/lexicon.js        Hindi/Hinglish + regional vocabulary, states + GST codes, HSN map
src/parser.js         order / edit-command / stats-question understanding
src/gst.js            CGST/SGST/IGST maths, ₹ formatting, amount in words, UPI link
src/store.js          localStorage + mock bills (dates relative to today)
src/stats.js          weekly summary + stats answers
src/history.js        bill history: search, period filter, day groups, CSV export
src/voice.js          Web Speech API + female voice selection + live mic level
src/feedback.js       start/stop/success tones + vibration
src/ai.js             optional AI understanding client (instant local parse, AI refines)
ai/server.py          optional AI service: Claude (Anthropic Python SDK), structured JSON output
src/qr.js             QR encoder (ISO 18004, byte mode, level M) — no library
src/pdf.js            minimal PDF 1.4 writer — no library
src/invoice.js        GST tax-invoice layout, WhatsApp text
src/styles.css        Teams/Fluent-style, mobile-first UI
tests.html, tests/    in-browser test suite
Dockerfile, nginx.conf, docker-compose.yml
```

## Notes & limits (prototype)
- One GST rate per bill (applies to all items).
- Data lives in the browser (`localStorage`); Settings → demo reset clears created bills.
- Regional speech: names spoken in regional scripts are transliterated (tap to correct); quantities and
  prices are expected as digits (which is what the browsers' recognisers return).
- The PDF uses built-in Helvetica, so non-Latin names are transliterated on the invoice.
