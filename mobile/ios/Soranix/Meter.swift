import AVFoundation
import Accelerate
import MediaToolbox
import UIKit

/* The visualizers' sound on iOS. The page's own players play straight to the phone (iOS silences a page's Web Audio when the
   screen locks, and the song with it), so the page cannot measure them. Instead the page says which stream is playing and where,
   and this plays the same stream here, muted, and measures what it plays (an audio tap on the player's item): the same numbers
   an AnalyserNode gives (1024 frequency bytes, then 2048 waveform bytes), sent to the page ~25 times a second as 'hiddenAudio',
   which the page's visualizers and MilkDrop read as they are. Only while the screen is on: when the app is left, it stops. */
final class Meter {
    private let emit: (String, [String: Any]) -> Void
    private let queue = DispatchQueue(label: "soranix.meter")
    private var player: AVPlayer?
    private var url = ""
    private var timer: DispatchSourceTimer?
    private var ring = [Float](repeating: 0, count: 2048)
    private var wrote = 0
    private let lock = NSLock()
    fileprivate var floats = true
    private var smooth = [Float](repeating: 0, count: 1024)
    private let setup = vDSP_create_fftsetup(11, FFTRadix(kFFTRadix2))!
    private var window = [Float](repeating: 0, count: 2048)

    init(emit: @escaping (String, [String: Any]) -> Void) {
        self.emit = emit
        vDSP_blkman_window(&window, 2048, 0)
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.stop() }
    }

    /* the page's report, once a second: the stream it plays (nil: nothing it plays itself), its place, and whether it is live */
    func follow(url u: String, at t: Double, live: Bool, playing: Bool) {
        guard playing, let link = URL(string: u), UIApplication.shared.applicationState == .active else { stop(); return }
        if u != url || player == nil {
            stop(); url = u
            let asset = AVURLAsset(url: link)
            let item = AVPlayerItem(asset: asset)
            let p = AVPlayer(playerItem: item)
            p.volume = 0   // (silent, but the tap still hears it: isMuted zeroes what the tap gets)
            p.allowsExternalPlayback = false
            p.automaticallyWaitsToMinimizeStalling = false
            player = p
            Task { [weak self] in
                guard let self, let track = try? await asset.loadTracks(withMediaType: .audio).first else { return }
                var cb = MTAudioProcessingTapCallbacks(version: kMTAudioProcessingTapCallbacksVersion_0, clientInfo: Unmanaged.passUnretained(self).toOpaque(),
                    init: tapInit, finalize: tapFinalize, prepare: tapPrepare, unprepare: tapUnprepare, process: tapProcess)
                var tap: MTAudioProcessingTap?
                guard MTAudioProcessingTapCreate(kCFAllocatorDefault, &cb, kMTAudioProcessingTapCreationFlag_PreEffects, &tap) == noErr, let tp = tap else { return }
                let params = AVMutableAudioMixInputParameters(track: track)
                params.audioTapProcessor = tp
                let mix = AVMutableAudioMix(); mix.inputParameters = [params]
                await MainActor.run { item.audioMix = mix }
            }
            if !live, t > 1 { p.seek(to: CMTime(seconds: t, preferredTimescale: 600)) }
            p.play()
            start()
        } else if let p = player {
            if !live, abs(p.currentTime().seconds - t) > 1.5 { p.seek(to: CMTime(seconds: t, preferredTimescale: 600)) }
            if p.timeControlStatus == .paused { p.play() }
            start()
        }
    }

    func stop() {
        player?.pause(); player = nil; url = ""
        timer?.cancel(); timer = nil
    }

    private func start() {
        if timer != nil { return }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: .milliseconds(40))
        t.setEventHandler { [weak self] in self?.frame() }
        t.resume(); timer = t
    }

    // the tap's samples (any format: mixed down to one channel)
    fileprivate func push(_ bufs: UnsafeMutablePointer<AudioBufferList>, _ n: Int) {
        let abl = UnsafeMutableAudioBufferListPointer(bufs)
        var mono = [Float](repeating: 0, count: n), channels = 0
        for b in abl {
            guard let d = b.mData else { continue }
            let ch = max(1, Int(b.mNumberChannels))
            channels += ch
            if floats {
                let p = d.assumingMemoryBound(to: Float.self)
                for i in 0..<n { for c in 0..<ch { mono[i] += p[i * ch + c] } }
            } else {
                let p = d.assumingMemoryBound(to: Int16.self)
                for i in 0..<n { for c in 0..<ch { mono[i] += Float(p[i * ch + c]) / 32768 } }
            }
        }
        guard channels > 0 else { return }
        lock.lock()
        for i in 0..<n { ring[wrote % 2048] = mono[i] / Float(channels); wrote += 1 }
        lock.unlock()
    }

    private func frame() {
        lock.lock()
        if wrote < 2048 { lock.unlock(); return }
        var x = [Float](repeating: 0, count: 2048)
        let start = wrote % 2048
        for i in 0..<2048 { x[i] = ring[(start + i) % 2048] }
        lock.unlock()
        var bytes = [UInt8](repeating: 0, count: 3072)
        for i in 0..<2048 { bytes[1024 + i] = UInt8(max(0, min(255, 128 + 128 * x[i]))) }   // (the waveform, as an AnalyserNode gives it)
        var w = [Float](repeating: 0, count: 2048)
        vDSP_vmul(x, 1, window, 1, &w, 1, 2048)
        var re = [Float](repeating: 0, count: 1024), im = [Float](repeating: 0, count: 1024)
        re.withUnsafeMutableBufferPointer { rp in im.withUnsafeMutableBufferPointer { ip in
            var split = DSPSplitComplex(realp: rp.baseAddress!, imagp: ip.baseAddress!)
            w.withUnsafeBufferPointer { wp in wp.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: 1024) { vDSP_ctoz($0, 2, &split, 1, 1024) } }
            vDSP_fft_zrip(setup, &split, 1, 11, FFTDirection(FFT_FORWARD))
        } }
        im[0] = 0
        for k in 0..<1024 {
            let mag = (re[k] * re[k] + im[k] * im[k]).squareRoot() / 4096   // (zrip gives twice the transform; an AnalyserNode divides by the size)
            smooth[k] = 0.55 * smooth[k] + 0.45 * mag
            let db = 20 * log10(max(smooth[k], 1e-9))
            bytes[k] = UInt8(max(0, min(255, (db + 100) / 70 * 255)))   // (-100 dB to -30 dB onto 0..255)
        }
        emit("hiddenAudio", ["data": Data(bytes).base64EncodedString()])
    }
}

private let tapInit: MTAudioProcessingTapInitCallback = { _, clientInfo, storage in storage.pointee = clientInfo }
private let tapFinalize: MTAudioProcessingTapFinalizeCallback = { _ in }
private let tapPrepare: MTAudioProcessingTapPrepareCallback = { tap, _, asbd in
    let m = Unmanaged<Meter>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
    m.floats = asbd.pointee.mFormatFlags & kAudioFormatFlagIsFloat != 0
}
private let tapUnprepare: MTAudioProcessingTapUnprepareCallback = { _ in }
private let tapProcess: MTAudioProcessingTapProcessCallback = { tap, frames, _, bufs, framesOut, flagsOut in
    guard MTAudioProcessingTapGetSourceAudio(tap, frames, bufs, flagsOut, nil, framesOut) == noErr else { return }
    Unmanaged<Meter>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().push(bufs, Int(framesOut.pointee))
}
