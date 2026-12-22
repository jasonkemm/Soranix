import UIKit
import AVFoundation
import MediaPlayer
import Security

/* The page's own calls to the phone (what Android's NativeApi.java answers). What is not here yet
   says so, and the page's own "not available" paths take over: the hidden pages (YouTube Music's,
   Spotify's web session), the audio relay and the output equaliser come later. */
final class NativeApi {
    private let emit: (String, String, [String: Any]) -> Void
    private var art: (url: String, image: UIImage)?
    private var commandsOn = false

    init(emit: @escaping (String, String, [String: Any]) -> Void) {
        self.emit = emit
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
        case "meterStop", "hiddenClose": call.resolve()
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
            if title.isEmpty { center.nowPlayingInfo = nil; center.playbackState = .stopped; call.resolve(); return }
            let playing = call.args["playing"] as? Bool ?? false
            let ms = { (k: String) -> Double in (call.args[k] as? Double ?? Double(call.args[k] as? Int ?? 0)) / 1000 }
            var info: [String: Any] = [MPMediaItemPropertyTitle: title, MPMediaItemPropertyArtist: call.string("artist"), MPMediaItemPropertyAlbumTitle: call.string("album"),
                                       MPNowPlayingInfoPropertyElapsedPlaybackTime: ms("pos"), MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0]
            if ms("dur") > 0 { info[MPMediaItemPropertyPlaybackDuration] = ms("dur") }
            let artUrl = call.string("art")
            if let a = self.art, a.url == artUrl { info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: a.image.size) { _ in a.image } }
            center.nowPlayingInfo = info
            center.playbackState = playing ? .playing : .paused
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
