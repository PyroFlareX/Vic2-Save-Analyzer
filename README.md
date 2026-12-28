<div align="center">

# ❦ Vic2 Save Analyzer

**Open your Victoria 2 campaign in a 3D War Cabinet and Economic Observatory, right in your browser.**

### [▶ Launch the analyzer](https://vic2save.thelongcentury.com)

Parsed locally · Raw saves stay on your device · Optional share links · No installation

[Highlights](#-highlights) · [Quick start](#-quick-start) · [How it works](#-how-it-works) · [Development](#-development) · [Limitations](#-limitations) · [Legacy desktop app](#-legacy-c-desktop-app)

</div>

---

Drop a `.v2` save onto the page to explore its wars, battles and armies, then switch to the economy and compare any country in the world. A Rust parser compiled to WebAssembly does the reading on your own machine, so the raw `.v2` save never leaves it. An optional **Share link** uploads only a compressed snapshot of the parsed analysis.

## ✨ Highlights

### ⚔️ War Cabinet

- **Explore a campaign** on the 3D table with army formations or in the searchable 2D ledger. Filter battles to **All / Land / Naval** in either view.
- **Sort wars** by first participant date, duration or attacker wins, and **sort battles** by domain or combined strength.
- **Read the timelines** for war counts and land casualties by war start year, not by individual battle date. Campaign dossiers show duration, battles per belligerent and wins by side.
- **Compare both sides** of a battle with charts of recorded strength, casualty or naval loss shares, and unit composition. Flag badges identify countries throughout the wars and economy views.

### 💰 Economy

Use the **Tag filter** to switch the country selector and rankings between **All tags** (default), **Active and alive**, and **Dead or inactive**. A tag counts as active if it has population, owned provinces or factories. The player and detected PUIR utility tags also count as active; enabling PUIR support excludes utility tags from rankings, not from the selector.

| Tab | What you can inspect | 3D Observatory scene |
| --- | --- | --- |
| **Overview** | Monthly budget history, treasury and world ranking preview | Overview diorama |
| **Rankings** | Compare tags across 15 categories, with the leader, median and country breakdown | Balance of Power |
| **Prices** | Goods icons, individual price histories and a market index (one unit per traded good with history, first common period = 100) | Market Tides |
| **Production** | RGO, factory and artisan income, plus top producers | Industrial Skyline |
| **Population** | POP class icons, provinces and political analysis by country or class: ideology shares, top issues, militancy and consciousness | Social Stratigraphy |
| **Map** | World map colored by province owner. Select an owner in the legend to highlight its territory and inspect province count, population and RGO income. | Imperial Atlas, with markers sized by province count |

Pie and donut charts show how totals break down. In 3D, **Overview**, **Production** and **Population** use pie wedges for income sources or population classes. **Rankings** shows each country's share of the displayed total for nonnegative, additive measures.

The observatory is interactive: orbit, zoom, and click to select or navigate. The **Table (3D) / Ledger (2D)** switch works in both the wars and economy views: Ledger (2D) hides the 3D observatory and stacks the panels so the tables are easier to scan. Without WebGL2, the app starts in 2D mode and charts are shown instead.

The 3D observatory is tuned for laptop GPUs and high-DPI screens: the render loop sleeps when idle (and while the page/tab is hidden or scrolled away) and resumes on input or auto-rotate, repeated geometries are merged into single draw calls (population tiers/bands, province markers, factory tiers/windows, ranking bands, price baselines), pick targets are invisible boxes rather than drawn meshes, labels are measured in one layout pass, high-DPI displays skip MSAA, and resolution adapts automatically when auto-rotate frames run slow.

#### PUIR mod support

Tick **PUIR mod support** in the Economy panel to enable analysis for save markers from **[nurse_reno's IGoR_puir](https://github.com/Nurse-Reno/IGoR_puir)**, a common Victoria 2 multiplayer mod. The checkbox is opt-in and does not modify the save. When PUIR markers are detected, the app:

- Labels PUIR's special tags in the country selector: **LCT** (Liechtenstein) as the **World Bank** and **GHO** as the **Ghost Country**, plus the tag carrying the `host_nation` flag as the **Host Nation**.
- Excludes PUIR's ghostland utility tags from **Rankings** while the checkbox is on, and explains the exclusion above the ranking table.
- Adds a **PUIR mod analysis** card to the Overview with the detected host nation, World Bank, Ghost Country, flag counts, global flags and PUIR assumptions/features.
- Counts **factory funding injections** across the save: factories with active `injected_money` / `injected_days` schedules, how many are active, which tags hold them and the total money still scheduled to be paid.
- Identifies the **World Bank money pump**: LCT's `precious_metal` RGO (directly converted to money), its `world_bank_factory` buildings (8 from the setup event plus any extra from the host's Restart Bank Construction decision), and its treasury.
- Distinguishes **standing World Bank demand from real demand** in the market. PUIR's standing RGO purchase orders inflate the save's `demand` field for raw goods; the Prices dossier shows both the raw market demand and Victoria 2's `real_demand` value so RGO price analysis isn't misled by the bank's buy orders.
- Marks **`precious_metal` as a money good** (not traded as a normal good; fixed price, output minted directly into money) and excludes it from top market movers.
- Adds section-specific notes: RGO income support from World Bank purchases and bank factory/precious-metal production under Production, immigrant-nation rotation/reduced emigration/faster assimilation for `new_world_nation` tags under Population, and utility-tag qualification for Ghost Country/World Bank.
- Adds a Rankings caveat line noting that day-one grants inflate treasuries, World Bank RGO purchases support RGO income, and new-world immigration shapes Americas populations.
- Surfaces known PUIR flags (`ghostland`, `world_bank_off`, `showing_host_decisions`, `host_nation`, `deny_grant`, `new_world_nation`, regional immigrant flags, `day_one_grants`, `host_nation_picked`, `host_flag_tagmove`, `canals`, etc.) and all flags on the selected tag in the dossier.

The PUIR notes shown in the card reflect the mod's documented assumptions: the World Bank replaces gold and buys excess RGO goods to inject money, `world_bank_factory` buildings consume `precious_metal` and mint it directly into money, Liechtenstein (LCT) is the World Bank tag with its precious-metal RGO as the money pump, the Host Nation holds host decisions and its Give Host Money decision adds £2,147,483 to LCT's treasury per use, player grants use a 7-day cooldown and can be declined with `deny_grant`, and PUIR immigration rotates monthly between North and South America. With the checkbox off, the app treats the save as a generic Victoria 2 save.

## 🚀 Quick start

### Use it online

1. Open **[vic2save.thelongcentury.com](https://vic2save.thelongcentury.com)**.
2. Drop an extracted `.v2` save on the page, choose one with **Choose save**, or press **Load example save**.
3. Use the **Wars / Economy** switch to move between the two views.
4. After loading a save, click **Share link** in the header actions to copy a short link that opens the same analysis.

> [!TIP]
> The example is a late-game Switzerland campaign (November 1907) with **212 wars, 1,521 battles** and full economy data. It is about 6.5 MiB to download and about 42 MiB once your browser decompresses it.

### Run it locally

You need Git, Node.js with npm, and Python 3. The built parser is committed, so Rust is not required just to run the app.

```sh
git clone https://github.com/PyroFlareX/Vic2-Save-Analyzer.git
cd Vic2-Save-Analyzer
npm run serve
```

Then open <http://127.0.0.1:8765/>.

Without npm:

```sh
python3 -m http.server 8765 -d site
```

The app must be served over HTTP(S); opening `index.html` directly from disk will not work. Three.js and the fonts are bundled, so no CDN is needed.

### Controls

| Input | Action |
| --- | --- |
| Click a piece, then click it again | Select, then open |
| Drag / Shift + drag / wheel | Orbit / pan / zoom |
| `↑` `↓` / `Home` `End` | Move through ledger rows |
| `Enter` / `Esc` | Open / up one level |
| `[` / `]` | Previous / next war or battle |
| `/` / `?` | Search wars / show help |
| Arrow keys on the focused table | Pan |
| `Q` `E` / `+` `−` / `0` | Rotate / zoom / reset view |

## 🔗 Share links

After loading a save, the **Share link** button creates a short URL such as `https://vic2save.thelongcentury.com/#/share/<id>`. The link preserves the current view, economy tag, PUIR mode, sorting, and selected row.

How it stays within the static-site model:

- Cloudflare static assets are read-only and cannot accept uploads, so raw save bytes are never sent to the server and cannot be embedded in a URL (a compressed save is megabytes and still too large for a practical URL).
- Clicking **Share link** is opt-in. The browser gzip-compresses a snapshot of the **parsed analysis** (wars, battles, market, countries, flags, and economy data), uploads it to the Worker’s `/api/share` endpoint, and stores it in Cloudflare KV for **7 days** under a random ID.
- The recipient fetches `/api/share/<id>`, decompresses the snapshot, and rebuilds the full analysis without the original `.v2` file. The raw save stays on the sender’s device.
- The Worker enforces an 8 MiB compressed-payload cap, validates ID format, and returns `404` for missing or expired links.

If you need recipients to download the original `.v2` save bytes, that is a separate storage feature (for example R2) with different privacy and retention implications; it is not implemented here.

## 🔍 How it works

```mermaid
flowchart LR
    A[".v2 save<br/>on your device"] --> B["parser.js"]
    B --> C["parser.wasm<br/>(Rust)"]
    C --> D["JSON data"]
    D --> E["War Cabinet"]
    D --> F["Economy dashboard<br/>+ 3D Observatory"]
```

The parser in [`tools/vic2-parser/`](tools/vic2-parser/) is Rust with **no external crates**, compiled for `wasm32-unknown-unknown` into [`site/parser.wasm`](site/parser.wasm). It:

- reads **UTF-8** saves and falls back to **Windows-1252**
- extracts active and previous wars, their battles and units, the save date and player tag
- derives `endDate` for past wars from the last participant removal, falling back to the last dated history event and then the last action. Active wars leave `endDate` empty; their duration runs to the save date.
- aggregates POP `ideology` and `issues` shares, consciousness (`con`) and militancy (`mil`) by country and class, weighted by population
- extracts global market prices and economic data for **every country tag**, including global and country flags, factory funding injection fields (`injected_money`, `injected_days`), and the market's standing `demand` alongside Victoria 2's `real_demand`

The site itself is plain HTML, CSS and JavaScript modules, served by [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/). It has no bundling step. On the production domain it loads Cloudflare Web Analytics for `vic2save.thelongcentury.com` (cookieless pageview and Core Web Vitals measurements); local development and tests never request it, and save contents stay in the browser.

## 📁 Repository layout

```text
.
├── site/                   # The deployed web app
│   ├── index.html
│   ├── parser.js           # JavaScript wrapper around the WASM parser
│   ├── parser.wasm         # Compiled parser
│   ├── js/                 # Models, views, 3D war table and economy scenes
│   ├── assets/             # Goods, POP and flag sprite sheets; province index map
│   ├── styles.css, panels.css
│   ├── vendor/             # Three.js bundle and license
│   ├── fonts/              # Local fonts and licenses
│   ├── example.v2.gz       # Built-in example save
│   └── economy-sample.v2   # Compact economy test fixture
├── tools/vic2-parser/      # Rust parser source
├── tests/                  # Parser tests, UI smoke test, war fixture
├── .github/workflows/      # ci.yml and deploy.yml
├── package.json
└── wrangler.jsonc          # Cloudflare Worker configuration
```

## 🔧 Development

### Rebuild the parser

Requires a Rust toolchain installed through [rustup](https://rustup.rs/).

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
```

This builds a release binary and copies it to `site/parser.wasm`.

### Test

Parser regression tests run against the committed `parser.wasm`, so rebuild first if you changed the Rust source:

```sh
npm test
```

The browser smoke test drives the app in headless Chromium, using SwiftShader for software WebGL:

```sh
npm ci
npx playwright install chromium
npm run test:ui
```

On Linux, `npx playwright install --with-deps chromium` also installs the system libraries, as CI does.

Both test scripts have extra checks enabled by `VIC2_REAL_SAVE`. Their expected values belong to one particular 1836 Japan campaign, so pointing the variable at a different save will fail those assertions.

[CI](.github/workflows/ci.yml) runs on pushes to `main`, on pull requests, and on demand. It tests the committed parser, rebuilds and retests it, and runs the UI smoke test.

### Deploy

Pushing to the `deploy` branch, or running the [deploy workflow](.github/workflows/deploy.yml) manually, rebuilds the parser, runs both test suites and publishes `site/` to the `vic2-save-analyzer` Worker. The workflow needs these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

To deploy from your own machine with Cloudflare credentials:

```sh
npx wrangler@4 login
npm run deploy
```

[`wrangler.jsonc`](wrangler.jsonc) targets the `vic2save.thelongcentury.com` custom domain. If you deploy a fork, change the Worker name and route first.

## 📌 Limitations

- **Formations are schematic.** Their placement on the table is not a geographic position.
- **The ownership map uses a bundled province layout.** Mods that change province IDs or boundaries may not line up with it.
- **Land casualties and naval losses are separate** figures.
- **Extract compressed saves first.** Your own files must be plain-text `.v2`; only the built-in example is decompressed by the app.
- **The example needs `DecompressionStream`.** In a browser without it, open a local `.v2` file instead.
- **Raw saves are never uploaded.** Saves are parsed only in the browser. Optional **Share link** uploads a gzip-compressed parsed-analysis snapshot (not the `.v2` file) to Cloudflare KV under a random link ID, stored for 7 days; the recipient reconstructs the analysis from that snapshot. The production host loads Cloudflare Web Analytics for cookieless pageview metrics.
- **The 3D views need WebGL2.** Both the War Cabinet and the economy observatory offer a 2D mode through the **Table (3D) / Ledger (2D)** switch; without WebGL2 the app starts in 2D mode and charts are shown instead.
- **PUIR support is marker-based.** The optional PUIR checkbox interprets tags, flags, buildings, market `real_demand` and `injected_money` fields present in the save from [nurse_reno's IGoR_puir](https://github.com/Nurse-Reno/IGoR_puir). It does not load the mod, and it cannot count host-decision clicks (such as Give Host Money) that the save does not record.

## 🏺 Legacy C++ desktop app

This project began as a C++ / Vulkan / ImGui desktop application. `main` now holds only the web app, and the original is preserved for the curious:

**[➜ Browse the `legacy-cpp` branch](https://github.com/PyroFlareX/Vic2-Save-Analyzer/tree/legacy-cpp)**

It is archived. It was built with CMake, Vulkan and Conan, and its economy analyzer was never finished. For day-to-day use, choose the [web app](https://vic2save.thelongcentury.com).

## 🙏 Credits and license

- [Three.js](https://threejs.org/) r188 with OrbitControls, MIT ([license](site/vendor/LICENSE-three.txt))
- [Libre Caslon Display](site/fonts/OFL-libre-caslon-display.txt) and [Alegreya Sans](site/fonts/OFL-alegreya-sans.txt), SIL Open Font License
- The bundled sprite sheets for goods, POP types and country flags, and the province index map, were derived from a local Victoria 2 installation.

The analyzer code is released under the [MIT License](LICENSE), © 2021 PyroFlareX.

*Victoria 2 is a Paradox Interactive game. This is an unofficial community tool.*
