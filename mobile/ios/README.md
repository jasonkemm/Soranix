# Soranix for iOS (testing)

A Swift shell around the same page the desktop and Android apps run (the page's own files and `mobile/web`). The web view (`WKWebView`) loads it from a small server inside the app, at `http://127.0.0.1:8890/`; what the page asks of the phone (`window.Capacitor.Plugins.*`, as on Android) is answered by `Bridge.swift` and `NativeApi.swift`: HTTP without browser rules (`NativeHttp`), secrets in the Keychain, links, the lock screen and Control Center, the audio relay (`AudioRelay`), the hidden pages (`HiddenWebs`) and the visualizers' sound (`Meter`, `Fmp4`).

## On your iPhone or iPad
You need a Mac with Xcode and an Apple ID (a free one works; the app then has to be installed again every 7 days).
1. Copy the page into the app, from the repository's top folder:
   `SORANIX_WWW=$PWD/mobile/ios/public node mobile/sync-web.js`
2. Open `mobile/ios/Soranix.xcodeproj` in Xcode.
3. Target Soranix > Signing & Capabilities: pick your Team, and change the Bundle Identifier to one of your own (for example `com.yourname.soranix`).
4. Plug in the phone, pick it at the top of Xcode, and press Run. The first time, the phone asks you to trust the developer: Settings > General > VPN & Device Management.

## In the simulator
```
SORANIX_WWW=$PWD/public node ../sync-web.js        # from mobile/ios: copies the page into public/ (not committed)
xcodebuild -project Soranix.xcodeproj -scheme Soranix -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=YES CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="" build
xcrun simctl boot "iPhone 17 Pro"; xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/Soranix.app
xcrun simctl launch booted com.soranix.mobile
```
The ad-hoc signature matters: an unsigned simulator build can't use the Keychain (error -34018, "Could not lock it").

A freshly started simulator on an Intel Mac can spend its processor on Spotlight's indexing (`mediaanalysisd` at several hundred %), which makes everything slow; `xcrun simctl spawn booted launchctl disable system/com.apple.spotlightknowledged.updater` and a restart of the simulator should stop it.

## What works
- The page and its windows, skins, the service picker; Pandora, radio, TuneIn, your own server; YouTube Music and Spotify Free (in hidden web views).
- Music keeps playing with the screen locked; title, artist and cover on the lock screen.
- Real visualizers: radio, Pandora and your server's streams are decoded by the app; YouTube Music's (and Spotify Free's) from the pieces its player is given. Other services get the simulated beat.

## Known not right yet
- Spotify Premium: its player needs Widevine, which iOS web views don't have.
- YouTube Music: seeking past what is already loaded sticks; signing in to Google in the hidden page is untested.
- The lock screen's play/skip buttons: registered, but not seen yet (the simulator doesn't draw them; a phone should).
- The equalizer, the local player's files, iPad layout, CarPlay: not done.
