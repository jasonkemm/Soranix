import AudioToolbox
import Foundation

/* AAC in fragmented MP4, as YouTube Music hands it to its player (DASH: a header, then fragments: moof + mdat), decoded to sound
   for measuring. The hidden page passes on the pieces its player is given (android-hidden.js, IOS_FEED); each fragment says where
   in the song it starts (tfdt), so the sound comes out with its place in the song and the visualizers can be measured exactly at
   the player's own place. Nothing is played. A fragment it cannot read (encrypted, another codec) gives nothing. */
final class Fmp4Aac {
    private let sink: (Double, [Float], Double) -> Void   // (where in the song, the sound in one channel, its sample rate)
    private var buf = [UInt8]()
    private var at = 0                // (where buf's first byte is in the stream)
    private var timescale: UInt32 = 44100
    private var trexDuration: UInt32 = 1024, trexSize: UInt32 = 0
    private var conv: AudioConverterRef?
    private var channels = 2
    private var rate = 44100.0
    private var frag: (dataAt: Int, base: UInt64, sizes: [UInt32])?

    init(sink: @escaping (Double, [Float], Double) -> Void) { self.sink = sink }
    deinit { if let c = conv { AudioConverterDispose(c) } }

    private static func u32(_ b: [UInt8], _ i: Int) -> UInt32 { UInt32(b[i]) << 24 | UInt32(b[i + 1]) << 16 | UInt32(b[i + 2]) << 8 | UInt32(b[i + 3]) }
    private static func u64(_ b: [UInt8], _ i: Int) -> UInt64 { UInt64(u32(b, i)) << 32 | UInt64(u32(b, i + 4)) }
    private static func type(_ b: [UInt8], _ i: Int) -> String { String(bytes: b[i..<i + 4], encoding: .ascii) ?? "" }

    // the boxes in b[from..<to]: (type, where its contents start, where it ends)
    private static func boxes(_ b: [UInt8], _ from: Int, _ to: Int, _ f: (String, Int, Int) -> Void) {
        var i = from
        while i + 8 <= to {
            var size = Int(u32(b, i)), hdr = 8
            if size == 1, i + 16 <= to { size = Int(u64(b, i + 8)); hdr = 16 }
            if size == 0 { size = to - i }
            if size < hdr || i + size > to { return }
            f(type(b, i + 4), i + hdr, i + size)
            i += size
        }
    }

    func feed(_ d: [UInt8]) {
        buf.append(contentsOf: d)
        while buf.count >= 8 {
            var size = Int(Fmp4Aac.u32(buf, 0)), hdr = 8
            if size == 1 { if buf.count < 16 { return }; size = Int(Fmp4Aac.u64(buf, 8)); hdr = 16 }
            if size < hdr { buf.removeAll(); return }   // (not a box: lost)
            if buf.count < size { return }              // (the rest is still to come)
            switch Fmp4Aac.type(buf, 4) {
            case "moov": moov(hdr, size)
            case "moof": moof(hdr, size)
            case "mdat": mdat(hdr, size)
            default: break
            }
            buf.removeFirst(size); at += size
        }
    }

    // the header: the song's time scale, the AAC settings, the fragments' defaults
    private func moov(_ from: Int, _ to: Int) {
        let b = buf
        var esds: [UInt8]?, sr = 44100.0, ch = 2
        func walk(_ f: Int, _ t: Int) {
            Fmp4Aac.boxes(b, f, t) { ty, s, e in
                switch ty {
                case "trak", "mdia", "minf", "stbl", "mvex": walk(s, e)
                case "mdhd": timescale = Fmp4Aac.u32(b, s + (b[s] == 1 ? 20 : 12))
                case "trex": trexDuration = Fmp4Aac.u32(b, s + 12); trexSize = Fmp4Aac.u32(b, s + 16)
                case "stsd":
                    Fmp4Aac.boxes(b, s + 8, e) { ty2, s2, e2 in
                        guard ty2 == "mp4a", s2 + 28 <= e2 else { return }
                        ch = Int(b[s2 + 16]) << 8 | Int(b[s2 + 17])
                        sr = Double(Fmp4Aac.u32(b, s2 + 24) >> 16)
                        Fmp4Aac.boxes(b, s2 + 28, e2) { ty3, s3, e3 in if ty3 == "esds", s3 + 4 < e3 { esds = Array(b[(s3 + 4)..<e3]) } }
                    }
                default: break
                }
            }
        }
        walk(from, to)
        guard var cookie = esds else { return }
        if let c = conv { AudioConverterDispose(c); conv = nil }
        channels = max(1, min(2, ch))
        var asbd = AudioStreamBasicDescription(), size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        asbd.mFormatID = kAudioFormatMPEG4AAC
        if AudioFormatGetProperty(kAudioFormatProperty_FormatInfo, UInt32(cookie.count), &cookie, &size, &asbd) != noErr || asbd.mSampleRate == 0 {
            asbd = AudioStreamBasicDescription(mSampleRate: sr, mFormatID: kAudioFormatMPEG4AAC, mFormatFlags: 0, mBytesPerPacket: 0, mFramesPerPacket: 1024,
                                               mBytesPerFrame: 0, mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 0, mReserved: 0)
        }
        channels = max(1, min(2, Int(asbd.mChannelsPerFrame)))
        rate = asbd.mSampleRate
        var out = AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            mBytesPerPacket: UInt32(4 * channels), mFramesPerPacket: 1, mBytesPerFrame: UInt32(4 * channels), mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 32, mReserved: 0)
        guard AudioConverterNew(&asbd, &out, &conv) == noErr, let c = conv else { conv = nil; return }
        AudioConverterSetProperty(c, kAudioConverterDecompressionMagicCookie, UInt32(cookie.count), &cookie)
    }

    // a fragment's table: where its sound starts in the song, and the size of each AAC packet
    private func moof(_ from: Int, _ to: Int) {
        let b = buf, moofAt = at
        var base: UInt64 = 0, baseData: Int?, dataOffset = 0, defSize = trexSize, sizes: [UInt32] = []
        Fmp4Aac.boxes(b, from, to) { ty, s, e in
            guard ty == "traf", sizes.isEmpty else { return }
            Fmp4Aac.boxes(b, s, e) { t2, s2, _ in
                let flags = Int(b[s2 + 1]) << 16 | Int(b[s2 + 2]) << 8 | Int(b[s2 + 3])
                switch t2 {
                case "tfhd":
                    var i = s2 + 8
                    if flags & 0x1 != 0 { baseData = Int(Fmp4Aac.u64(b, i)); i += 8 }
                    if flags & 0x2 != 0 { i += 4 }
                    if flags & 0x8 != 0 { i += 4 }
                    if flags & 0x10 != 0 { defSize = Fmp4Aac.u32(b, i); i += 4 }
                case "tfdt": base = b[s2] == 1 ? Fmp4Aac.u64(b, s2 + 4) : UInt64(Fmp4Aac.u32(b, s2 + 4))
                case "trun":
                    let n = Int(Fmp4Aac.u32(b, s2 + 4))
                    var i = s2 + 8
                    if flags & 0x1 != 0 { dataOffset = Int(Int32(bitPattern: Fmp4Aac.u32(b, i))); i += 4 }
                    if flags & 0x4 != 0 { i += 4 }
                    for _ in 0..<n {
                        if flags & 0x100 != 0 { i += 4 }
                        if flags & 0x200 != 0 { sizes.append(Fmp4Aac.u32(b, i)); i += 4 } else { sizes.append(defSize) }
                        if flags & 0x400 != 0 { i += 4 }
                        if flags & 0x800 != 0 { i += 4 }
                    }
                default: break
                }
            }
        }
        frag = sizes.isEmpty ? nil : ((baseData ?? moofAt) + dataOffset, base, sizes)
    }

    // the fragment's sound: decoded, with its place in the song
    private func mdat(_ hdr: Int, _ size: Int) {
        guard let f = frag, let conv else { return }
        frag = nil
        let start = f.dataAt - at   // (where the first packet is in buf)
        var descs: [AudioStreamPacketDescription] = [], off = start
        for s in f.sizes { descs.append(AudioStreamPacketDescription(mStartOffset: Int64(off), mVariableFramesInPacket: 0, mDataByteSize: s)); off += Int(s) }
        guard start >= hdr, off <= size else { return }
        let pcm = buf.withUnsafeBytes { raw in decode(conv, raw.baseAddress!, descs) }
        if !pcm.isEmpty { sink(Double(f.base) / Double(timescale), pcm, rate) }
    }

    private final class Feed {
        let data: UnsafeRawPointer, descs: [AudioStreamPacketDescription], channels: UInt32
        var next = 0
        let one = UnsafeMutablePointer<AudioStreamPacketDescription>.allocate(capacity: 1)
        init(_ d: UnsafeRawPointer, _ ds: [AudioStreamPacketDescription], _ ch: UInt32) { data = d; descs = ds; channels = ch }
        deinit { one.deallocate() }
    }

    private func decode(_ conv: AudioConverterRef, _ data: UnsafeRawPointer, _ descs: [AudioStreamPacketDescription]) -> [Float] {
        let feed = Feed(data, descs, UInt32(channels))
        let cap = 4096
        var buf = [Float](repeating: 0, count: cap * channels), mono = [Float]()
        mono.reserveCapacity(descs.count * 1024)
        while true {
            var n = UInt32(cap)
            let st: OSStatus = buf.withUnsafeMutableBytes { raw in
                var abl = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: UInt32(channels), mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
                return AudioConverterFillComplexBuffer(conv, { _, num, bufs, outDesc, user in
                    let f = Unmanaged<Feed>.fromOpaque(user!).takeUnretainedValue()
                    guard f.next < f.descs.count else { num.pointee = 0; return 1 }
                    let d = f.descs[f.next]
                    f.one.pointee = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: d.mDataByteSize)
                    outDesc?.pointee = f.one
                    bufs.pointee.mNumberBuffers = 1
                    bufs.pointee.mBuffers = AudioBuffer(mNumberChannels: f.channels, mDataByteSize: d.mDataByteSize, mData: UnsafeMutableRawPointer(mutating: f.data + Int(d.mStartOffset)))
                    num.pointee = 1; f.next += 1
                    return noErr
                }, Unmanaged.passUnretained(feed).toOpaque(), &n, &abl, nil)
            }
            for i in 0..<Int(n) { var a: Float = 0; for c in 0..<channels { a += buf[i * channels + c] }; mono.append(a / Float(channels)) }
            if st != noErr || n == 0 { break }
        }
        return mono
    }
}
