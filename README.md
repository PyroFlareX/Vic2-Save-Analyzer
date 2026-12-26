# Vic2-Save-Analyzer

A Victoria 2 save analyzer. Originally a C++/Vulkan/ImGui desktop app; now a
static browser app that parses `.v2` saves locally inside a WebAssembly parser
and shows wars, battles, casualties, and armies in an interactive 3D "War
Cabinet", plus a 3D "Economic Observatory" for world prices, budget,
production and population classes.

Production URL: **https://vic2save.thelongcentury.com**

## Web app (Cloudflare static site)

Static site in `site/`, no deploy build step required:

- `site/index.html` — page shell
- `site/parser.js` — JS wrapper around the WASM parser (`init`, `parseSave`,
  `parseSaveBytes`, `formatDate`)
- `site/parser.wasm` — Rust parser compiled to WebAssembly; tries strict UTF-8
  and falls back to Windows-1252, extracts `active_war` / `previous_war`,
  battles, units, dates and player tag, plus the player economy: world-market
  prices and price history, treasury/budget/trade/stockpile, RGO and factory
  production, and player-owned provinces and pop classes
- `site/js/main.js`, `model.js` — local loading, navigation and loss/strength
  calculations
- `site/js/economyModel.js`, `site/js/views/economy.js` — economy view-model and
  Overview / Prices / Production / Population dashboard with dossiers and SVG
  price charts
- `site/js/economy3d.js` — interactive Three.js economic observatory scenes:
  Overview diorama, Market Tides price ribbons, Industrial Skyline towers and
  Social Stratigraphy class pillars (orbit/zoom, click to select or navigate)
- `site/js/views/`, `site/js/dom.js` — searchable ledger, campaign dossiers and
  unit comparisons
- `site/js/stage/` — interactive 3D table, campaigns and army formations
- `site/styles.css`, `site/panels.css` — responsive shell and panels
- `site/vendor/`, `site/fonts/` — bundled Three.js r188 with OrbitControls
  (MIT) and local Libre Caslon Display / Alegreya Sans fonts (OFL), with
  licenses
- `site/example.v2.gz` — built-in example: largest save (Switzerland, 1907;
  43 MB raw, 6.5 MB gzipped), fetched by **Load example save** and decompressed
  in-browser with `DecompressionStream` before parsing
- `site/economy-sample.v2` — compact economy fixture used by the tests
- `tests/fixtures/sample.v2` — compact war-only fixture used by the tests

### Run locally

```sh
npm run serve       # python3 -m http.server 8765 -d site
# open http://127.0.0.1:8765/
```

The whole `site/` directory must be served over HTTP(S), including its ES
modules, `parser.wasm` and fonts. No CDN is used. Drop an extracted `.v2` file
anywhere, or load the example save (a compressed 43 MB Switzerland 1907 save
with full war and economy data, decompressed in your browser). The cabinet
reads UTF-8 and Windows-1252 saves.
Select a piece twice to open it, or open a ledger row directly. Use the Wars /
Economy switch to open the Economy dashboard, then Overview, Prices, Production
and Population; select a row to see details. The economy dashboard includes a
3D observatory that stays 3D even when the War Cabinet is in 2D Ledger mode;
only browsers without WebGL2 fall back to the 2D charts. Press `?` for
shortcuts.

The table shows schematic formations, not geographic positions. Land casualties
and naval losses are separate. First date is the earliest recorded belligerent
addition; last action is the save's `action` date, not the war's start date.

### WASM parser

Source: `tools/vic2-parser/` (Rust, no external crates, compiled for
`wasm32-unknown-unknown`).

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
```

This writes `site/parser.wasm` (≈159 KB). Parser regression tests:

```sh
npm test
VIC2_REAL_SAVE="/path/to/save.v2" npm test   # optional real-save assertions
```

### Deploy

Config lives in `wrangler.jsonc` (`assets.directory: ./site`, custom domain
`vic2save.thelongcentury.com`). Push to the `deploy` branch to run CI
verification and deploy automatically; or deploy manually:

```sh
npx wrangler login   # once
npm run deploy
```

The GitHub Actions deploy workflow requires repository secrets
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (same names as the other
Cloudflare sites). CI (`.github/workflows/ci.yml`) runs the Rust WASM build +
parser tests and the Playwright headless UI smoke test on pushes to `main` and
PRs. Save files are parsed in the browser; nothing is uploaded.

## Original desktop app

The original C++/Vulkan code remains in `src/` and `Engine/`. It requires
CMake, Vulkan, and Conan (`conanfile.txt`); the Eco analyzer was never finished
in that version.

## License

MIT — see `LICENSE`.
