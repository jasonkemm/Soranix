# Soranix for iOS (first steps)

A Swift shell around the same page the desktop and Android apps run (the page's own files and `mobile/web`). The web view (`WKWebView`) loads it from a small server inside the app, at `http://127.0.0.1:8890/`; what the page asks of the phone (`window.Capacitor.Plugins.*`, as on Android) is answered by `Bridge.swift`: HTTP without browser rules (`NativeHttp`), secrets in the Keychain, links, and the lock screen / Control Center (`NativeApi`).

## Build and run in the simulator
```
SORANIX_WWW=$PWD/public node ../sync-web.js        # from mobile/ios: copies the page into public/ (not committed)
xcodebuild -project Soranix.xcodeproj -scheme Soranix -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
xcrun simctl boot "iPhone 17 Pro"; xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/Soranix.app
xcrun simctl launch booted com.soranix.mobile
```
Or open `Soranix.xcodeproj` in Xcode and run (copy the page first).

## What works / what doesn't yet
- Works: the page and its windows, the service picker, HTTP, Keychain, lock screen controls, background audio mode.
- Not yet (the call says "is not on iOS yet"; the page's own fallbacks take over): the hidden pages (YouTube Music, Spotify's web session), the audio relay and output equalizer, cookies for hidden pages, the local player's files.
- Spotify Premium's player needs Widevine, which iOS web views don't have: see the notes in the pull request.
