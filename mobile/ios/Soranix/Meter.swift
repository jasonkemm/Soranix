import AVFoundation
import Accelerate
import UIKit

/* The visualizers' sound on iOS. The page's own players play straight to the phone (iOS silences a page's Web Audio when the
   screen locks, and the song with it), so the page cannot measure them. Instead the page says which stream is playing and where,
   and this downloads the same stream here and decodes it (never played: nothing to hear), pacing the measuring at the speed it
   plays: the same numbers
   an AnalyserNode gives (1024 frequency bytes, then 2048 waveform bytes), sent to the page ~25 times a second as 'hiddenAudio',
   which the page's visualizers and MilkDrop read as they are. Only while the screen is on: when the app is left, it stops. */
final class Meter {
    private let emit: (String, [String: Any]) -> Void
    private let queue = DispatchQueue(label: "soranix.meter")
    private var url = ""
    private var timer: DispatchSourceTimer?
    private var ring = [Float](repeating: 0, count: 2048)
    private var wrote = 0
    private var played = 0   // (samples taken out so far: where in the song the measuring is)
    private var anchor = (t: 0.0, at: 0.0)   // (the page's place in the song when it last said, and the clock then)
    private var ready = false                // (the page's player is making sound, not buffering)
    private var skip = 0      // (samples to drop first: to catch up with the song's place)
    private var live: LiveDecoder?
    private var fifo = [Float]()   // (a live stream's decoded sound, taken out at the speed it plays)
    private let lock = NSLock()
    private var smooth = [Float](repeating: 0, count: 1024)
    private let setup = vDSP_create_fftsetup(11, FFTRadix(kFFTRadix2))!
    private var window = [Float](repeating: 0, count: 2048)

    init(emit: @escaping (String, [String: Any]) -> Void) {
        self.emit = emit
        vDSP_blkman_window(&window, 2048, 0)
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.stop() }
    }

    /* the page's report, once a second: the stream it plays (nothing: it plays none), its place, and whether it is live */
    func follow(url u: String, at t: Double, live isLive: Bool, playing: Bool, ready r: Bool) {
        anchor = (t, CACurrentMediaTime()); ready = playing && r
        // (the page's address is the relay's, /secret/a?u=<the stream>: this reads the stream itself, which it may: no CORS here)
        var from = u
        if let q = u.range(of: "/a?u="), let own = URL(string: u), own.host == "127.0.0.1" { from = String(u[q.upperBound...]).removingPercentEncoding ?? u }
        guard playing, let link = URL(string: from), UIApplication.shared.applicationState == .active else { stop(); return }
        if u == url, live != nil {
            // a song that was moved (a seek, a pause): started again, dropping what came before its place
            if !isLive, let d = live, abs(Double(played) / d.rate - t) > 3 { begin(link, u, skipping: t) }
            start(); return
        }
        begin(link, u, skipping: isLive ? 0 : t)
    }

    private func begin(_ link: URL, _ u: String, skipping t: Double) {
        stop(); url = u
        skip = Int(t * 44100); played = skip
        let d = LiveDecoder { [weak self] pcm in
            guard let self else { return }
            self.lock.lock()
            var p = pcm[...]
            if self.skip > 0 { let k = min(self.skip, p.count); p = p.dropFirst(k); self.skip -= k }
            self.fifo.append(contentsOf: p)
            if self.fifo.count > 88200 { self.fifo.removeFirst(self.fifo.count - 88200) }
            self.lock.unlock()
        }
        live = d; d.start(link); start()
    }

    func stop() {
        live?.stop(); live = nil; url = ""
        lock.lock(); fifo.removeAll(); lock.unlock()
        timer?.cancel(); timer = nil
    }

    private func start() {
        if timer != nil { return }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: .milliseconds(40))
        t.setEventHandler { [weak self] in self?.frame() }
        t.resume(); timer = t
    }

    private func frame() {
        lock.lock()
        // the sound is taken out at the page's own place in the song (what it plays now), never ahead of it, and only while it plays
        if let d = live {
            guard ready else { lock.unlock(); return }
            let target = Int((anchor.t + (CACurrentMediaTime() - anchor.at)) * d.rate)
            var need = target - played
            if need > Int(d.rate * 1.5) { let drop = min(need - Int(d.rate * 0.2), fifo.count); fifo.removeFirst(drop); played += drop; need = target - played }   // (behind: catch up)
            let n = min(max(need, 0), fifo.count)
            if n == 0 { lock.unlock(); return }
            for v in fifo.prefix(n) { ring[wrote % 2048] = v; wrote += 1 }
            fifo.removeFirst(n); played += n
        }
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

/* A live stream (a radio station: MP3 or AAC in a plain HTTP stream) downloaded and decoded here to sound, for measuring: an audio
   tap on a player hears files, not these. Whatever it cannot decode (a playlist of segments, say) gives nothing, and the page's
   visualizers keep the simulated beat. */
final class LiveDecoder: NSObject, URLSessionDataDelegate {
    private let sink: ([Float]) -> Void
    private var stream: AudioFileStreamID?
    private var conv: AudioConverterRef?
    private var channels = 2
    private var session: URLSession?
    private let q: OperationQueue = { let o = OperationQueue(); o.maxConcurrentOperationCount = 1; return o }()   // (decoding and clean-up never overlap)
    private(set) var rate = 44100.0

    init(sink: @escaping ([Float]) -> Void) { self.sink = sink }

    func start(_ url: URL) {
        AudioFileStreamOpen(Unmanaged.passUnretained(self).toOpaque(), { me, id, prop, _ in
            guard prop == kAudioFileStreamProperty_DataFormat else { return }
            Unmanaged<LiveDecoder>.fromOpaque(me).takeUnretainedValue().format(id)
        }, { me, bytes, count, data, descs in
            Unmanaged<LiveDecoder>.fromOpaque(me).takeUnretainedValue().packets(data, Int(count), descs)
        }, 0, &stream)
        var req = URLRequest(url: url)
        req.setValue("Soranix", forHTTPHeaderField: "User-Agent")
        session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: q)
        session?.dataTask(with: req).resume()
    }

    func stop() {
        session?.invalidateAndCancel(); session = nil
        q.addOperation { [self] in
            if let c = conv { AudioConverterDispose(c); conv = nil }
            if let st = stream { AudioFileStreamClose(st); stream = nil }
        }
    }

    func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let st = stream else { return }
        data.withUnsafeBytes { _ = AudioFileStreamParseBytes(st, UInt32($0.count), $0.baseAddress, []) }
    }

    fileprivate func format(_ id: AudioFileStreamID) {
        var asbd = AudioStreamBasicDescription(), size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        guard AudioFileStreamGetProperty(id, kAudioFileStreamProperty_DataFormat, &size, &asbd) == noErr, conv == nil else { return }
        channels = max(1, min(2, Int(asbd.mChannelsPerFrame)))
        rate = asbd.mSampleRate > 0 ? asbd.mSampleRate : 44100
        var out = AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            mBytesPerPacket: UInt32(4 * channels), mFramesPerPacket: 1, mBytesPerFrame: UInt32(4 * channels), mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 32, mReserved: 0)
        AudioConverterNew(&asbd, &out, &conv)
    }

    private final class Feed {
        var data: UnsafeRawPointer, count: Int, descs: UnsafePointer<AudioStreamPacketDescription>?, next = 0, inChannels: UInt32
        let one = UnsafeMutablePointer<AudioStreamPacketDescription>.allocate(capacity: 1)
        init(_ d: UnsafeRawPointer, _ c: Int, _ ds: UnsafePointer<AudioStreamPacketDescription>?, _ ch: UInt32) { data = d; count = c; descs = ds; inChannels = ch }
        deinit { one.deallocate() }
    }

    fileprivate func packets(_ data: UnsafeRawPointer, _ count: Int, _ descs: UnsafePointer<AudioStreamPacketDescription>?) {
        guard let conv, descs != nil else { return }
        let feed = Feed(data, count, descs, UInt32(channels))
        let cap = 4096
        var buf = [Float](repeating: 0, count: cap * channels)
        while true {
            var n = UInt32(cap)
            let st: OSStatus = buf.withUnsafeMutableBytes { raw in
                var abl = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: UInt32(channels), mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
                return AudioConverterFillComplexBuffer(conv, { _, num, bufs, outDesc, user in
                    let f = Unmanaged<Feed>.fromOpaque(user!).takeUnretainedValue()
                    guard f.next < f.count, let d = f.descs?[f.next] else { num.pointee = 0; return 1 }
                    f.one.pointee = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: d.mVariableFramesInPacket, mDataByteSize: d.mDataByteSize)
                    outDesc?.pointee = f.one
                    bufs.pointee.mNumberBuffers = 1
                    bufs.pointee.mBuffers = AudioBuffer(mNumberChannels: f.inChannels, mDataByteSize: d.mDataByteSize, mData: UnsafeMutableRawPointer(mutating: f.data + Int(d.mStartOffset)))
                    num.pointee = 1; f.next += 1
                    return noErr
                }, Unmanaged.passUnretained(feed).toOpaque(), &n, &abl, nil)
            }
            if n > 0 {
                var mono = [Float](repeating: 0, count: Int(n))
                for i in 0..<Int(n) { var a: Float = 0; for c in 0..<channels { a += buf[i * channels + c] }; mono[i] = a / Float(channels) }
                sink(mono)
            }
            if st != noErr || n == 0 { break }
        }
    }
}
