# Cerritos Surf Watch

A static progressive web app for seven days of offshore marine conditions near Los Cerritos, Baja California Sur. [Open the app](https://t30-03t.github.io/cerritos-surf-watch/).

## What the app shows

- Combined significant wave height, mean period and direction; swell and secondary swell where the provider supplies them.
- Wind speed, gusts and direction, modeled sea surface temperature, local Baja time and sunrise/sunset.
- Seven local calendar days, with full-day wave ranges, coverage counts and clearly labeled noon samples.
- An hourly offshore trend, a local observation journal, and an educational BreakLab.
- Verified UABCS astronomical tide predictions, kept separate from the marine forecast.

The offshore forecast is not a measurement of the breaking waves at Big Fun beach. Significant wave height describes the highest third of waves on average; individual waves may be larger. No local sandbar survey, rip-current observations or official alert feed is integrated. The app does not score safety or recommend whether or when to enter the water. BreakLab uses an illustrative offshore profile or an explicitly hypothetical sandbox.

## Data and limitations

Marine and weather forecasts are fetched independently from [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) and [Open-Meteo Weather](https://open-meteo.com/en/docs). The requested point is 23.330°N, 110.177°W; the returned grid coordinates are displayed because models may choose a nearby ocean cell. Directions describe where wind or waves come **from**, clockwise from true north. The provider's swell field may aggregate swell components; secondary swell can be unavailable.

All forecast timestamps are UTC epoch seconds and are displayed/grouped in `America/Mazatlan`. Heights are stored in metres, periods in seconds, wind in mph, and sea temperature in Celsius. Feet and Fahrenheit are display conversions. Missing or invalid values remain unavailable, and different feeds are joined by timestamp rather than array position.

Forecast snapshots retain their original retrieval times. They are marked stale after 3 hours and hidden after 24 hours. A current card also requires a sample no more than 90 minutes old. Retrieval time is not model-run time. Later forecast days are less certain; no numerical confidence is fabricated. If one provider fails, the other can still display its data.

### Verified tide bundle

`data/tides.json` contains 10,224 hourly Los Cerritos predictions from November 1, 2026 through December 31, 2027. Station coordinates are 23.34123°N, 110.221922°W. Source dates use GMT−7; values are metres relative to **TPXO model mean sea level**. The app shows sampled daily ranges without claiming exact high/low times or beach water depth. Dates outside the verified coverage display unavailable.

Sources: [UABCS tide portal](https://mareas.uabcs.mx/), [2026 dataset](https://doi.org/10.5281/zenodo.20817628), and [2027 dataset](https://doi.org/10.5281/zenodo.22921711), by José Alejandro Ramos-Rodríguez, Juan Manuel López-Vivas, Romeo Saldívar-Lucio and Georgina Brabata Domínguez. Licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The bundled adaptation extracts the Los Cerritos column, converts timestamps and rounds elevations to 0.0001 m without interpolation. Source URLs, authors, checksums, retrieval time, datum and coverage are retained in the JSON.

These are TPXO v10 astronomical predictions, not tide-gauge observations. They exclude storm surge, atmospheric pressure, wind setup and wave-induced water-level changes. Hourly resolution does not establish precise extrema.

To reproduce the extraction with Python 3.9+ and network access:

```sh
python scripts/import-tides.py
```

The script uses only Python's standard library, verifies source checksums, station, license, datum and time zone, and rejects gaps or duplicate hours. Extending coverage requires verifying new source datasets and updating the importer; do not extrapolate missing tide values.

## Run and check locally

No build step, API key, npm install or production dependency is required. Use Node.js 20+ for checks; CI uses Node.js 24.

```sh
npm run check
npm test
python -m http.server 8080
```

Open `http://localhost:8080/`. Use an HTTP server rather than opening `index.html` directly so modules and service workers work. Localhost is allowed for service-worker development; the deployed app uses HTTPS.

`npm run check` syntax-checks all JavaScript, validates JSON and manifest paths, verifies local asset/import references and anchors, and checks that the HTML, worker and package versions match. `npm test` covers timestamp alignment, local-day boundaries, partial/missing data, invalid units, cache age, tide provenance/coverage, legacy journal entries and service-worker/install behavior. These checks do not replace real iPhone/Safari, browser installation, live API or deployment testing.

## Offline, installation and journal

The service worker precaches the complete app shell, icons and verified tide bundle. Navigation tries the network with a bounded wait and falls back to the canonical saved page, including URLs with query strings. Shell assets use the matching release cache. API responses are not service-worker cached; the app manages age-aware snapshots instead.

Updates wait for the **Update app** action. HTML and worker version markers keep cached modules with the matching page. Cache cleanup affects this app's scope, plus the known legacy `cerritos-v3` cache on the production path. Browser storage can be blocked or cleared; offline operation requires at least one successful online shell installation.

Supported browsers may offer **Install app**. On iPhone/iPad, open the site in Safari and use Share → Add to Home Screen. Availability depends on the browser. Installation does not make forecasts live while offline.

Existing v5 journal entries are preserved under the localStorage key `observations`. The app does not truncate them or migrate them to another service. Saving retains the text if storage fails; malformed stored journals are not overwritten. Export a JSON backup from the Journal tab. Entries belong to this browser and origin, so clearing site data or moving to another origin can lose access. Forecast cache cleanup does not delete journal entries. Unsaved notes trigger the browser's standard leave-page warning.

## Deployment and release

Keep the existing GitHub Pages deployment for the repository root. The added `.github/workflows/checks.yml` performs checks only; it does not publish, change Pages settings or replace the existing deployment mechanism. It does not make checks a required gate for Pages publication.

For each future release:

1. Update the version in `package.json`, the `app-version` meta tag in `index.html`, the visible footer version and `VERSION` in `sw.js` together.
2. Add any new runtime assets to the worker's `SHELL` list, keeping all paths relative for the repository Pages URL.
3. Run `npm run check` and `npm test` before publishing.
4. Verify Pages completes for the intended commit and that its HTML, scripts, manifest, icons and tide JSON return successfully.
5. Check a fresh browser load, the waiting-update flow, query-string offline navigation, journal persistence, installation and Safari on an actual device where available.

No deployment or device-test result is inferred merely from a successful source commit.
