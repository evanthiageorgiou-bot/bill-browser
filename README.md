<p align="center"><img src="docs/img/icon.png" width="120" alt="Bill Browser"></p>
<h1 align="center">Bill Browser</h1>
<p align="center"><b>The web, without the watching.</b><br>A free, open-source, privacy-first browser with a liquid glass design.<br>
Android · Windows · macOS · Linux</p>
<p align="center"><a href="https://evanthiageorgiou-bot.github.io/bill-browser/">Website</a> · <a href="https://github.com/evanthiageorgiou-bot/bill-browser/releases/latest">Download</a></p>

![Bill Browser on the desktop](docs/img/desktop.webp)

## Privacy tools, built in
| | Desktop | Android |
|---|:---:|:---:|
| Ad, tracker & fingerprinter blocking | ✅ Brave's adblock-rust engine (EasyList, EasyPrivacy, uBlock & Brave lists) | ✅ 87,000+ domains |
| Cookie-banner removal | ✅ | — |
| Brave-style fingerprint farbling (canvas, audio, WebGL, hardware) | ✅ | — |
| HTTPS-Only (auto-upgrade) | ✅ | ✅ |
| Strip tracking parameters (utm_, fbclid, gclid…) | ✅ | ✅ |
| Third-party cookie blocking | ✅ | ✅ |
| Referrer trimming | ✅ | — |
| Global Privacy Control + Do Not Track | ✅ | ✅ |
| No browsing history stored | ✅ | ✅ |
| Private windows / clear data on exit | ✅ | ✅ |
| WebRTC IP-leak protection, generic user agent | ✅ | ✅ (UA) |
| Ad-tech APIs off (Topics, FLEDGE, Attribution) | ✅ | — |
| Private search (DuckDuckGo default) | ✅ | ✅ |

## A full browser, not a toy (desktop)
- **Smart address bar**: suggestions from your open tabs and bookmarks, "switch to tab", one-key search (Ctrl+K)
- **Bookmarks** toolbar and panel (Ctrl+D to save, Ctrl+Shift+B to show or hide)
- **Downloads** panel with live progress, open and show-in-folder
- **Find in page** (Ctrl+F) with match count and match case
- **Zoom** per tab (Ctrl + / − / 0), full screen (F11), print (Ctrl+P), developer tools (F12)
- **Tabs**: drag to reorder, right-click menu, mute playing tabs, reopen closed tab (Ctrl+Shift+T), Ctrl+1…9
- **Right-click menus** on pages, links, images and text (open in private window, copy clean link, search selection…)
- Clean line icons throughout, liquid glass panels over a live blur of the page

## Layout
- `desktop/`: Electron (Chromium) browser for Windows, macOS and Linux
- `android/`: native Android browser (WebView), built with `android/build.sh`
- `docs/`: the website, served by GitHub Pages

## Build
**Desktop**
```bash
cd desktop
npm install
npm start              # run it
npm run dist:linux     # or dist:win / dist:mac
```
Pushing a tag like `v1.0.1` builds Windows, macOS and Linux installers on GitHub Actions and attaches them to a release.

**Android** (needs the Android SDK with platform 34 and build-tools 34.0.0, plus JDK 17+)
```bash
cd android
./build.sh             # -> android/build/Bill-Browser.apk
```

## Credits & licenses
Bill Browser is MIT licensed. Desktop blocking uses [@ghostery/adblocker](https://github.com/ghostery/adblocker) (MPL-2.0).
The Android blocklist comes from [StevenBlack/hosts](https://github.com/StevenBlack/hosts) (CC BY 3.0 / CC BY-SA 4.0).
Built on [Electron](https://www.electronjs.org/) and Chromium.
