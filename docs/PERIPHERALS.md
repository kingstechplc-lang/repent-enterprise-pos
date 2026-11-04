# Peripherals Guide — Printers, Scanners, Cash Drawers, Labels

**Repent Enterprise supports shop-floor POS hardware on both the cloud deployment (`vercel.app`) and branch-local laptop/desktop deployments — with per-till configuration.**

Everything is configured in **Settings → Devices** (each terminal configures its own attached hardware; the configuration is stored in that browser, so a branch laptop and a front-counter PC can have different printers).

| Device | Cloud deployment | Branch-local deployment | Setup needed |
|---|---|---|---|
| Thermal receipt printer — **browser print** | ✅ | ✅ | None (default) |
| Thermal receipt printer — **USB cable** (WebUSB) | ✅ Chrome/Edge | ✅ Chrome/Edge | One click to grant |
| Thermal receipt printer — **Ethernet/WiFi** (network) | ✅ via bridge | ✅ via bridge | Device Bridge on the till |
| Barcode / QR scanner (USB keyboard mode) | ✅ | ✅ (works offline too) | None (factory default mode) |
| Cash drawer (RJ11 through printer) | ✅ with USB/bridge printer | ✅ with USB/bridge printer | None |
| Shelf labels (thermal roll or A4 sheet) | ✅ | ✅ | None |

---

## 1. Receipt printers

Three connection methods, chosen in **Settings → Devices → Receipt Printer & Cash Drawer**. Every method prints the same receipt: organisation, branch/storefront, receipt number, cashier, customer, line items, discounts, tax, TOTAL, payments, change, loyalty points, receipt footer, and a **CODE128 barcode of the receipt code** (scan it to pull up the sale for returns).

### Method 1 — Browser print (default; works everywhere)

The app renders a clean 58/80 mm receipt and opens the **system print dialog** — pick your thermal printer (it appears once the driver is installed) or “Save as PDF”. This works on every browser and OS, on the cloud app and on branch laptops, with zero setup. Chrome can remember the destination printer for next time.

### Method 2 — USB printer (WebUSB)

For USB-cabled thermal printers (Xprinter XP-58/80, Epson TM-T20, Rongta, Goojprt…):

1. In **Settings → Devices**, choose **USB printer**.
2. Press **Test print** → Chrome shows its device picker → select the printer → **Pair**.
3. Done. Chrome remembers the printer for the site; receipts, labels and drawer kicks now send **automatically — no dialog**.

Requirements: Chrome or Edge (desktop), page served over HTTPS (the cloud app qualifies) or `localhost` (branch laptops qualify). The raw path prints native ESC/POS: bold, double-height headers, CODE128 barcodes, QR codes, auto-cutter — no driver needed at all.

### Method 3 — Local bridge (network printers — the standard shop setup)

Ethernet/WiFi thermal printers cannot be reached by a browser directly; a tiny service on the till forwards raw bytes to the printer over TCP port 9100 (the universal “raw/jetdirect” printer port):

1. Install [Bun](https://bun.sh) on the till (one command; Windows/macOS/Linux).
2. Copy the `mini-services/device-bridge` folder to the till and run it once:
   ```bash
   cd device-bridge
   bun run start        # listens on http://127.0.0.1:9130
   ```
   Add it to the OS startup items so it runs every day.
3. In **Settings → Devices**, choose **Local bridge**, enter the **printer IP** (e.g. `192.168.1.50`; find it on the printer's self-test printout), press **Check bridge** to confirm, then **Test print**.

The bridge answers Chrome's *Private Network Access* preflight, so **the cloud app on Vercel can call the bridge on the till's localhost** — cloud and local deployments behave identically. Security: the bridge binds to `127.0.0.1` (only the till's own browser), can require a token (`BRIDGE_TOKEN`), and can optionally be exposed to the shop LAN (`BRIDGE_BIND=0.0.0.0`) when several tills share one printer.

### Behaviours you can switch on

- **Print automatically on every sale** — when a sale completes, the receipt prints immediately (browser method opens the print dialog; USB/bridge send it silently).
- **Auto-cut** — fires the cutter after each receipt (raw methods).
- **Open drawer on cash sales** — kicks the cash drawer whenever a sale includes a CASH payment (raw methods; see below).
- **Paper** — 58 mm or 80 mm roll width (changes wrapping and the printed columns).

The completed-sale dialog always shows the on-screen receipt with a **Print thermal copy** button and, for raw methods, a **Drawer** button.

## 2. Barcode / QR scanners

Any scanner in **USB keyboard (HID) mode** — the factory default for Honeywell, Zebra, Netum, Inateck, Alacrity and virtually all retail scanners — works with **zero setup, online or offline, cloud or local**:

- Scan anywhere on the POS screen: the app detects the scanner's ultra-fast key burst (inter-key gaps under ~60 ms — humans cannot type that fast) and **adds the product straight to the cart** with a confirmation beep.
- Unknown code → low double-beep + “No product found” toast. Several products sharing a code → the list filters so the cashier picks.
- **Normal typing and search are untouched** — slow typing + Enter behaves exactly as before (manual search). The scanner's Enter is swallowed so it never double-triggers.
- Works while offline (product data is already on the POS screen), and on branch laptops exactly as on the cloud.

Setup & testing (**Settings → Devices → Barcode / QR Scanner**):

- **Test pad** — click/scan any barcode; the pad shows the captured code and the timing (characters, average/max gap) so you can prove the scanner works before the shop opens.
- **Scanner sends Enter** — on by default (factory setting). If your scanner is configured without an Enter suffix, switch this off; the app then flushes on the burst's natural end.
- **Minimum code length** — bursts shorter than this are treated as typing (protects against stray fast keypresses). Default 4.
- Serial/Bluetooth-SPP-only scanners: scan the “USB HID / keyboard” configuration barcode in the device manual first (recommended for every till).

## 3. Cash drawer

Cash drawers connect to the thermal printer's **RJ11 drawer kick port** (the standard wiring in Ghana shops). The app fires the ESC/POS kick pulse:

- automatically after any sale that includes a CASH payment (switch: **Open drawer on cash sales**), and
- on demand from **Settings → Devices → Open cash drawer** and the completed-sale dialog's **Drawer** button.

Requires a raw printer method (USB or bridge) — the browser print dialog cannot signal hardware. A drawer cabled directly to the PC (no printer in between) is not kickable from the browser; keep the standard printer-driven wiring.

## 4. Product shelf labels

**Products → row action (tag icon) → Print labels** — per product:

- **Raw thermal** (USB/bridge): native ESC/POS labels — name, price, CODE128 barcode **and a QR code**, auto-cut between copies; 1–200 copies in one job.
- **A4 sheet** — a 3×8 grid (24 labels) through the system print dialog for Avery-style label sheets.
- **Browser thermal strip** — continuous 58/80 mm strip through the print dialog (choose your label printer as destination).

The live preview shows the exact barcode and QR that will print. Labels encode the product **barcode** (or SKU when no barcode is set) — scan them back at the POS and the product is recognised.

## 5. What the thermal receipt prints (raw mode)

Native ESC/POS, CP437 code page — the cedi prints as **GH¢** (the ₵ glyph does not exist in printer code pages; ¢ does). Long names word-wrap to the paper width (32 columns on 58 mm, 48 on 80 mm); non-representable characters are folded to ASCII. The receipt ends with the CODE128 barcode of the receipt code (e.g. `RCP-TEMA-000123`) so staff can scan a customer's receipt to find the sale for returns.

## 6. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| “Device Bridge not reachable at http://localhost:9130” | The bridge isn't running on this till — start it (`bun run start` in the device-bridge folder); check **Check bridge** turns green. |
| “Cannot reach printer 192.168.x.x:9100” | Printer off, wrong IP (print the printer's self-test page for its IP), or the till is on a different network/VLAN. |
| USB picker never appears / “browser cannot talk to USB printers” | Use Chrome or Edge (not Firefox/Safari); the page must be HTTPS (cloud) or localhost (branch laptop). Some printer drivers claim the USB port — close the vendor utility. |
| USB print worked yesterday, not today | Another tab/app claimed the printer, or the cable moved ports — press **Test print** and re-pair; Chrome keeps permissions per site. |
| Scanner types numbers into the search box but nothing is added | The product has no barcode matching — set it in Products; or the scanner is slow (gaps > 60 ms) — check the test pad's timing, then scan the manual's “high-speed/USB HID” barcode. |
| Scanner adds a product while the cashier types | Raise **Minimum code length**, or check that the cashier's keyboard isn't stuttering; the timing heuristic only triggers on sub-60 ms bursts. |
| Receipt prints but money shows “?” | Very old firmware without CP437 code-page support — the app falls back to ASCII folding; update printer firmware or use a modern printer (all current Xprinter/Epson units are fine). |
| Drawer doesn't open | Drawer must be cabled to the **printer's** RJ11 kick port (not the PC); raw method required; some clones need pin 2 (default) — the app sends the standard pulse. |

## 7. Verified behaviour

- **Byte-exact transport (automated):** the Device Bridge was exercised against a fake TCP printer — test slip (521 B), a full 58 mm receipt with drawer kick + cut (755 B), two shelf labels (281 B) and a drawer kick (5 B) arrived **byte-for-byte identical** to the ESC/POS builder output (1562/1562 bytes), including error paths (unreachable printer → actionable 502 message; invalid host/missing data → 400) and the CORS/Private-Network-Access preflight for cloud pages.
- **Production E2E** (deployed app, live Neon, admin session — see `worklog.md` Task 27): scanner test pad captured a real-speed scan (13 chars, avg gap 12.1 ms) and ignored human-speed typing; scanning real barcode `6001234000015` at the POS added *Perfume Rice 5kg* to the cart and cleared the search box; scanning an unknown code produced the “No product found” toast; a full checkout completed (RCP-000015, CASH, change GH₵ 80) with the receipt dialog routing and Drawer button for raw methods; the label dialog rendered a live CODE128 preview (44 bars) + QR and offered raw/A4/strip printing; every failure path showed its actionable sentence (bridge unreachable, drawer-needs-raw-printer, USB blocked). Mobile 390×844 and desktop 1366×696: no horizontal overflow, footer pinned/flush, zero console or page errors.
- **Environment limit, honestly stated:** the test browser runs in a separate network namespace from the test bridge, so the *browser-page → localhost:9130* fetch could not be exercised end-to-end from the cloud page inside the sandbox (the bridge itself, its PNA preflight and its byte delivery were verified directly; the page-side code path was verified through its error handling). On a real till the browser and the bridge share the machine's localhost — no such gap exists.
- **Honestly not testable here:** physical paper feeding, cutter mechanics and the Chrome USB pairing picker (no hardware in the test environment). The byte streams follow Epson ESC/POS specifications; every common Ghana-market printer (Xprinter, Epson, Rongta, Goojprt, Citizen) implements them.

## 8. Not yet covered (roadmap)

- Customer-facing second displays (may arrive via the same bridge).
- Kitchen/remote printers for food-service workflows.
- Serial-port scanners that cannot be switched to USB HID mode.
- Weight-scale integration.
