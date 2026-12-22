import Foundation
import CommonCrypto

/* Blowfish, ECB, no padding: Pandora's sign-in and its song lists are sealed with it (what Android's
   NativeApi.blowfish does with javax.crypto). */
enum Blowfish {
    enum Failure: Error { case blocks, key, crypt(Int32) }

    static func run(_ data: Data, key: Data, encrypt: Bool) throws -> Data {
        guard data.count % 8 == 0 else { throw Failure.blocks }
        guard key.count >= kCCKeySizeMinBlowfish && key.count <= kCCKeySizeMaxBlowfish else { throw Failure.key }
        var out = Data(count: data.count + kCCBlockSizeBlowfish)
        var n = 0
        let status = out.withUnsafeMutableBytes { o in
            data.withUnsafeBytes { i in
                key.withUnsafeBytes { k in
                    CCCrypt(CCOperation(encrypt ? kCCEncrypt : kCCDecrypt), CCAlgorithm(kCCAlgorithmBlowfish), CCOptions(kCCOptionECBMode),
                            k.baseAddress, key.count, nil, i.baseAddress, data.count, o.baseAddress, o.count, &n)
                }
            }
        }
        guard status == kCCSuccess else { throw Failure.crypt(status) }
        return out.prefix(n)
    }

    static func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }
    static func bytes(_ h: String) -> Data? {
        guard h.count % 2 == 0 else { return nil }
        var d = Data(), i = h.startIndex
        while i < h.endIndex { let j = h.index(i, offsetBy: 2); guard let b = UInt8(h[i..<j], radix: 16) else { return nil }; d.append(b); i = j }
        return d
    }
}
