# CleanWeb AdBlocker

**CleanWeb AdBlocker 2.0.0** is a lightweight, local-first Chromium extension built on Manifest V3. It blocks advertising, trackers, pop-ups and selected YouTube ad endpoints, and includes a visual element picker, per-site controls, statistics, custom filters and bilingual French/English settings.

## Features
- Four modular Declarative Net Request rulesets for ads, trackers, pop-ups and social widgets.
- Dynamic allow-list and custom blocked-domain support.
- Cosmetic filtering and an isolated visual element picker.
- YouTube playback-state restoration after ad interruptions.
- Popup controls, counters, themes and compact mode.
- Settings import/export in JSON; French and English interface.

## Install
1. Download the ZIP from [GitHub Releases](https://github.com/Karonxcx/cleanweb-adblocker/releases/latest).
2. Extract it to a permanent folder.
3. Open `chrome://extensions`, `edge://extensions` or `brave://extensions`.
4. Enable Developer mode and choose **Load unpacked**.
5. Select the extracted folder containing `manifest.json`.

## Development checks
Run these checks locally before packaging: validate JavaScript syntax, parse the Manifest V3 file and verify every referenced Declarative Net Request JSON ruleset.

## Repository layout
- `background.js`, `content.js`: background and page integration.
- `popup.*`, `options.*`: user interfaces.
- `rules/`: declarative filtering rules.
- `shared/`: defaults, localization and design tokens.
- `icons/`: extension artwork.

See [Releases](https://github.com/Karonxcx/cleanweb-adblocker/releases) for packaged builds.


## Developer

**Karonxcx** — [GitHub profile](https://github.com/Karonxcx).


## Languages

The extension keeps its French and English user-interface translations. Project documentation, repository presentation and release notes are maintained in English.

## Licensing

The original CleanWeb AdBlocker source is released under the [MIT License](LICENSE). The project currently has no separately bundled third-party runtime libraries. Browser APIs and browser engines remain the property of their respective providers.
