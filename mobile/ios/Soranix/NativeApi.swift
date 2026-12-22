import UIKit
import AVFoundation
import MediaPlayer
import Security

/* The page's own calls to the phone (what Android's NativeApi.java answers). What is not here yet
   says so, and the page's own "not available" paths take over: the hidden pages (YouTube Music's,
   Spotify's web session), the audio relay and the output equaliser come later. */
final class NativeApi {
    private let emit: (String, String, [String: Any]) -> Void
    private let host: () -> UIView?
    private var art: (url: String, image: UIImage)?
    private var commandsOn = false
    private lazy var meter = Meter { [weak self] ev, json in self?.emit("SoranixNative", ev, json) }
    private lazy var hidden: HiddenWebs = {
        let h = HiddenWebs(host: { [weak self] in self?.host() }, emit: { [weak self] ev, json in self?.emit("SoranixNative", ev, json) })
        h.feed = { [weak self] m in self?.meter.hiddenFeed(m) }
        return h
    }()
    private var hush: AVAudioPlayer?   // (a silent loop, while a song plays: see keepAlive)

    init(emit: @escaping (String, String, [String: Any]) -> Void, host: @escaping () -> UIView? = { nil }) {
        self.emit = emit; self.host = host
        // (music keeps playing with the screen off and the app in the background: Info.plist's audio mode, and this)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    func handle(_ method: String, _ call: Call) {
        switch method {
        case "openUrl": openUrl(call)
        case "nowPlaying": nowPlaying(call)
        case "keep": keep(call)
        case "read": read(call)
        case "forget": forget(call)
        case "blowfish": blowfish(call)
        case "relay": relay(call)
        case "relayAllow": relayAllow(call)
        case "iosMeter":
            let a = call.args
            meter.follow(url: call.string("url"), at: a["t"] as? Double ?? 0, live: a["live"] as? Bool ?? false, playing: a["playing"] as? Bool ?? false, ready: a["ready"] as? Bool ?? false)
            call.resolve()
        case "hiddenOpen":
            hidden.open(call.string("name"), url: call.string("url"), ua: call.string("ua"), start: call.string("start")); call.resolve()
        case "hiddenUa": hidden.userAgent(call.string("name"), call.string("ua")); call.resolve()
        case "hiddenLoad": hidden.load(call.string("name"), call.string("url")); call.resolve()
        case "hiddenShow": hidden.show(call.string("name"), on: call.args["on"] as? Bool ?? true); call.resolve()
        case "hiddenClose": hidden.close(call.string("name")); call.resolve()
        case "hiddenUrl": call.resolve(["url": hidden.url(call.string("name"))])
        case "hiddenRun": hidden.run(call.string("name"), call.string("js", "undefined"), call)
        case "hiddenExec": hidden.exec(call.string("name"), call.string("code"), call)
        case "hasCookie": hidden.hasCookie(call.string("url"), call.string("cookie")) { call.resolve(["has": $0]) }
        case "getCookies": hidden.cookieHeader(call.string("url")) { call.resolve(["cookie": $0]) }
        case "setCookie": hidden.setCookie(call.string("url"), call.string("value")) { call.resolve() }
        case "clearCookies": hidden.clearCookies(call.args["urls"] as? [String] ?? []) { call.resolve() }
        case "meterStop": call.resolve()
        default: call.reject("\(method) is not on iOS yet")
        }
    }

    // MARK: links
    private func openUrl(_ call: Call) {
        let u = call.string("url")
        guard u.hasPrefix("https://") || u.hasPrefix("http://"), let url = URL(string: u) else { call.reject("not a web address"); return }
        DispatchQueue.main.async { UIApplication.shared.open(url); call.resolve() }
    }

    // MARK: the lock screen and Control Center
    private func nowPlaying(_ call: Call) {
        let title = call.string("title")
        DispatchQueue.main.async {
            self.commands()
            let center = MPNowPlayingInfoCenter.default()
            if title.isEmpty { center.nowPlayingInfo = nil; center.playbackState = .stopped; self.keepAlive(false); call.resolve(); return }
            let playing = call.args["playing"] as? Bool ?? false
            let ms = { (k: String) -> Double in (call.args[k] as? Double ?? Double(call.args[k] as? Int ?? 0)) / 1000 }
            var info: [String: Any] = [MPMediaItemPropertyTitle: title, MPMediaItemPropertyArtist: call.string("artist"), MPMediaItemPropertyAlbumTitle: call.string("album"),
                                       MPNowPlayingInfoPropertyElapsedPlaybackTime: ms("pos"), MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0]
            if ms("dur") > 0 { info[MPMediaItemPropertyPlaybackDuration] = ms("dur") }
            let artUrl = call.string("art")
            if let a = self.art, a.url == artUrl { info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: a.image.size) { _ in a.image } }
            center.nowPlayingInfo = info
            center.playbackState = playing ? .playing : .paused
            self.keepAlive(playing)
            call.resolve()
            if !artUrl.isEmpty, self.art?.url != artUrl, let url = URL(string: artUrl), url.scheme?.hasPrefix("http") == true {
                URLSession.shared.dataTask(with: url) { data, _, _ in
                    guard let data = data, let image = UIImage(data: data) else { return }
                    DispatchQueue.main.async {
                        self.art = (artUrl, image)
                        var now = center.nowPlayingInfo ?? [:]
                        now[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                        center.nowPlayingInfo = now
                    }
                }.resume()
            }
        }
    }

    /* The songs play in the web view's own process; iOS hands the lock screen and Control Center to the app that is playing
       audio itself. While a song plays, the app plays a silent loop of its own: it is the music app, its now-playing info and
       its buttons (MPRemoteCommandCenter) are the ones shown, and it is kept running with the screen locked. */
    private func keepAlive(_ on: Bool) {
        if !on { hush?.pause(); return }
        if hush == nil {
            let sr = 8000, n = sr, d = NSMutableData()
            func u32(_ v: Int) { var x = UInt32(v).littleEndian; d.append(&x, length: 4) }
            func u16(_ v: Int) { var x = UInt16(v).littleEndian; d.append(&x, length: 2) }
            d.append(Data("RIFF".utf8)); u32(36 + n * 2); d.append(Data("WAVEfmt ".utf8)); u32(16); u16(1); u16(1); u32(sr); u32(sr * 2); u16(2); u16(16)
            d.append(Data("data".utf8)); u32(n * 2); d.append(Data(count: n * 2))
            hush = try? AVAudioPlayer(data: d as Data)
            hush?.numberOfLoops = -1
            hush?.prepareToPlay()
        }
        // (the session is made active only when the loop starts: made active again with each now-playing update, about once a
        //  second, it interrupted the web views' own sound each time)
        if hush?.isPlaying != true { try? AVAudioSession.sharedInstance().setActive(true); hush?.play() }
    }

    // the lock screen's, headphones' and car's buttons come back to the page as its own media actions
    private func commands() {
        if commandsOn { return }
        commandsOn = true
        let c = MPRemoteCommandCenter.shared()
        func tell(_ action: String, _ extra: [String: Any] = [:]) -> MPRemoteCommandHandlerStatus {
            emit("SoranixNative", "media", ["action": action].merging(extra) { a, _ in a }); return .success
        }
        c.playCommand.addTarget { _ in tell("play") }
        c.pauseCommand.addTarget { _ in tell("pause") }
        c.togglePlayPauseCommand.addTarget { _ in tell("play") }
        c.nextTrackCommand.addTarget { _ in tell("nexttrack") }
        c.previousTrackCommand.addTarget { _ in tell("previoustrack") }
        c.changePlaybackPositionCommand.addTarget { e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            return tell("seekto", ["seekMs": Int(e.positionTime * 1000)])
        }
    }

    // MARK: the audio relay (AudioRelay.swift)
    private func relay(_ call: Call) {
        DispatchQueue.global().async {
            do { call.resolve(["base": try AudioRelay.shared.base()]) } catch { call.reject("Audio relay failed: \(error.localizedDescription)") }
        }
    }
    private func relayAllow(_ call: Call) {
        let h = call.string("host")
        if !h.isEmpty { AudioRelay.shared.allow(h) }
        call.resolve()
    }

    // MARK: Pandora's cipher
    private func blowfish(_ call: Call) {
        guard let data = Blowfish.bytes(call.string("hex")) else { call.reject("Blowfish needs hex"); return }
        do { call.resolve(["hex": Blowfish.hex(try Blowfish.run(data, key: Data(call.string("key").utf8), encrypt: call.args["encrypt"] as? Bool ?? true))]) }
        catch Blowfish.Failure.blocks { call.reject("Blowfish needs whole 8-byte blocks") }
        catch { call.reject("Blowfish failed: \(error)") }
    }

    // MARK: secrets (the Keychain: what Android keeps in its Keystore)
    private func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "soranix-secrets", kSecAttrAccount as String: name]
    }
    private func keep(_ call: Call) {
        var q = query(call.string("name"))
        SecItemDelete(q as CFDictionary)
        q[kSecValueData as String] = Data(call.string("value").utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let s = SecItemAdd(q as CFDictionary, nil)
        s == errSecSuccess ? call.resolve() : call.reject("Could not lock it: \(s)")
    }
    private func read(_ call: Call) {
        var q = query(call.string("name"))
        q[kSecReturnData as String] = true
        var out: CFTypeRef?
        if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, let s = String(data: d, encoding: .utf8) { call.resolve(["value": s]) }
        else { call.resolve([:]) }   // (as if nothing was kept)
    }
    private func forget(_ call: Call) { SecItemDelete(query(call.string("name")) as CFDictionary); call.resolve() }
}
