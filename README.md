# Agora SDK Pricing Calculator

An unofficial calculator for estimating Agora Video Calling / Interactive Live Streaming / Broadcast Streaming costs, including recording and AI add-ons. The total updates live as you type, and you can see it per session, per month or per year.

> **Disclaimer:** This is not an official Agora calculator and may be wrong. Always confirm quotes against [Agora's pricing](https://www.agora.io/en/pricing/agora-rtc/). Free monthly minutes are **not** deducted.

Prices last verified: **December 14, 2026**.

## Usage

Open `index.html` in a browser. There is no build step. (Use a local server such as `python3 -m http.server` if you want the share-link "copy" button to use the clipboard API.)

The page has two modes, switched in the header:

- **Quick estimate** (default): hosts and their resolutions, audience size and mode, duration, and one discount. It gives a per-session cost.
- **Full calculator**: everything below, including screen share, low stream, add-ons, monthly and yearly totals, advanced discounts, package comparison and saved customer quotes. Settings made here are kept, but ignored, while you're in Quick estimate.

The UI follows the agora.io design system: dark canvas, Agora blue `#00c2ff`, MiSans/Inter type and pill buttons. The logo is the official SVG from agora.io (`assets/agora-logo.svg`).

### Full calculator

1. Enter the **customer name** (optional). **Save quote** stores the scenario and discounts in this browser, and you can reopen it later from the saved-quotes list. **New quote** starts from a clean slate.
1. Pick a **Quick start** preset or set the scenario manually.
2. **Session:** duration and sessions per month.
3. **Hosts:** add hosts and choose each one's published resolution. Each host shows its billed tier and aggregate resolution. Hover the pixel count for the calculation.
   - **Media Gateway** (with or without transcoding) replaces the hosts with one RTMP/SRT stream from an encoder such as OBS. Set the ingested resolution (or audio only); the audience and recording are billed at that resolution. While it's checked, hosts, screen share, AINS and low stream are hidden.
4. **Screen share:** shared by Host 1. Other hosts and the audience subscribe to it.
5. **Audience:** count and pricing mode:
   - *Interactive Live Streaming*: ultra-low latency, standard RTC rates.
   - *Broadcast Streaming*: low latency, audience-only rates.
6. **Low-quality (dual) stream:** optionally bill the audience, or everyone, at the low-stream resolution.
7. **Add-ons:** AI Noise Suppression, Cloud Recording, Web Page Recording, Real-Time STT (with an "audio unmuted %" input), language identification and translation.
8. **Discounts:** simple RTC/AINS, Recording, STT/Translation and Media Gateway (shown when Media Gateway is on) percentages, or **Advanced…** for per-tier discounts and monthly volume tiers.

The results panel shows:

- A basic cost per line item with its tier badge, with list price struck through when a discount applies. **Cost details** has the rates, minutes, subscriptions and aggregate-pixel math.
- An Interactive vs Broadcast audience comparison.
- A self-serve package comparison.
- Buttons for **Cost details**, **Tier breakdown**, **Copy share link**, **Export CSV** and **Export PDF**.

Saved quotes and the current draft live in this browser's localStorage, so they aren't shared between computers or browsers. To hand a quote to someone else, use **Copy share link** (the link encodes the full scenario, discounts and customer name) or export CSV/PDF.

## How costs are calculated

| | Audio | HD (≤ 921,600 px) | Full HD (≤ 2,073,600 px) | 2K (≤ 3,686,400 px) | 2K+ |
|---|---|---|---|---|---|
| Interactive (hosts and interactive audience) | $0.99 | $3.99 | $8.99 | $15.99 | $35.99 |
| Broadcast Streaming audience | $0.59 | $1.99 | $4.59 | $7.99 | $17.99 |
| Cloud Recording | $1.49 | $5.99 | $13.49 | $23.99 | $53.99 |

Prices are USD per 1,000 minutes.

| Add-on | Price per 1,000 min |
|---|---|
| Web Page Recording | $14 (720p) / $28 (1080p) |
| AI Noise Suppression | $0.59 per host |
| Media Gateway | $0.99 audio / $2.99 video, no transcoding / $5.99 video, with transcoding (flat per stream, any resolution) |
| Real-Time STT | $16.99 per host, while their audio is published |
| Translation | $8.99 per host, per target language (on top of STT) |
| Language identification (2+ source languages) | $5.00 |

Billing rules:

- **Aggregate resolution:** each user is billed at the tier of the *sum* of all video streams they subscribe to. A user who subscribes to no video is billed at the audio rate. Audio isn't billed separately when video is subscribed.
- **Hosts** subscribe to every other host, plus the screen share if it's on. A lone host is billed at the audio rate.
- **Screen share** joins as its own user, publishes only, and is billed at the audio rate.
- **Audience** subscribes to all hosts plus the screen share.
- **Low stream:** subscribers are billed at the low-stream resolution they actually receive. It never bills higher than the host's own resolution.
- **Cloud Recording** is billed per session at the aggregate resolution of the recorded streams. Individual and composite modes cost the same. Idle time is not included.
- **STT and Translation** are billed for every minute a host's audio is published, **including silence**. Only muting or unpublishing the audio (`setMuted` / `setEnabled(false)`) stops billing. Leave "audio unmuted %" at 100% unless hosts mute when they aren't talking.
- **Rounding:** each line is rounded to the cent and the total is the sum of the displayed lines.

### Volume tiers (advanced)

Monthly minutes (duration × sessions per month × users) are **pooled across all users billed at the same resolution tier**, then split into your volume tiers (in thousands of minutes). Interactive and Broadcast Streaming have separate tier tables. With volume tiers on, per-session figures are the monthly average.

### Self-serve packages

Since Aug 29, 2025, Agora sells self-serve packages in *standard minutes*:

- Interactive: audio 1, HD 4, Full HD 9, 2K 16, 2K+ 36.
- Broadcast audience: 0.57, 2, 4.57, 8, 18.
- Overage: $0.99 per 1,000 standard minutes.

The package panel compares list pay-as-you-go RTC cost against each package. It ignores negotiated discounts and covers RTC only.

## Project layout

```
index.html            UI markup
style.css             Styles (agora.io design tokens and tier colors as CSS variables)
assets/               Official Agora logo (SVG)
pricing.js            ALL prices and the calculation engine (no DOM)
app.js                UI: data binding, rendering, popups, saved quotes, export, share links
test/pricing.test.js  Engine tests: node test/pricing.test.js
```

### Updating prices

Edit the `PRICING` object at the top of `pricing.js` and update `verified`. Every screen, export and test reads from it. Run `node test/pricing.test.js` afterwards. Some tests assert current list prices, so update them in the same change.

### Not modeled (intentionally)

- Free monthly minutes.
- Conversational AI Engine.
- Media Push / Media Pull / Cloud Transcoder.
- Extensions that are free or billed at RTC rates (Virtual Background, AI Echo Cancellation, Super Resolution, Beauty, Server Gateway, App Builder).
