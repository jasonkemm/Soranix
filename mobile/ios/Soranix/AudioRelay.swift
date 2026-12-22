import Foundation
import Network

/* A tiny audio relay on this phone only (127.0.0.1), as Android's AudioRelay.java: the player asks it for
   http://127.0.0.1:PORT/SECRET/a?u=<song link>, and it streams the song from the music service with the
   header the page needs for its equalizer and visualizers (Access-Control-Allow-Origin), which the service's
   own servers leave out. Seeking works (Range is passed along). Only the music services' own hosts are
   relayed (Pandora's, and the servers the page was given links to: your Navidrome or Plex server, a radio
   station's), and where they redirect to, nothing else. Only Soranix's page may use it: every address starts
   with a secret, new each time the app starts (other apps, and web pages in a browser, can reach 127.0.0.1
   too), and only the page's own address may read what it answers. */
final class AudioRelay {
    static let shared = AudioRelay()
    static let origin = "http://127.0.0.1:\(LocalServer.port)"
    let secret: String = (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()

    private let queue = DispatchQueue(label: "soranix.relay")
    private var listener: NWListener?
    private var port: UInt16 = 0
    private var extraHosts = Set<String>()
    private let lock = NSLock()

    /// The relay's address for the page: http://127.0.0.1:PORT/SECRET/a?u= (it starts on first use).
    func base() throws -> String {
        lock.lock(); defer { lock.unlock() }
        if port == 0 {
            let l = try NWListener(using: .tcp, on: .any)
            let ready = DispatchSemaphore(value: 0)
            l.newConnectionHandler = { [weak self] c in self?.accept(c) }
            l.stateUpdateHandler = { s in if case .ready = s { ready.signal() } }
            l.start(queue: queue)
            guard ready.wait(timeout: .now() + 5) == .success, let p = l.port?.rawValue else { l.cancel(); throw NSError(domain: "relay", code: 1, userInfo: [NSLocalizedDescriptionKey: "it did not start"]) }
            listener = l; port = p
        }
        return "http://127.0.0.1:\(port)/\(secret)/a?u="
    }

    func allow(_ host: String) { lock.lock(); extraHosts.insert(host.lowercased()); lock.unlock() }

    func allowed(_ u: URL) -> Bool {
        guard let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https", let h = u.host?.lowercased() else { return false }
        let hp = u.port.map { "\(h):\($0)" } ?? h
        lock.lock(); defer { lock.unlock() }
        return h.hasSuffix(".p-cdn.us") || h.hasSuffix(".p-cdn.com") || h.hasSuffix(".pandora.com") || extraHosts.contains(hp) || extraHosts.contains(h)
    }

    /// Whether a server is on this phone or a private network (home, carrier, link-local): a public server's redirect may not lead there.
    /// A name that can't be looked up counts as private.
    static func isPrivate(_ host: String) -> Bool {
        var hints = addrinfo(); hints.ai_socktype = SOCK_STREAM
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &res) == 0, let first = res else { return true }
        defer { freeaddrinfo(res) }
        var p: UnsafeMutablePointer<addrinfo>? = first
        while let a = p {
            if a.pointee.ai_family == AF_INET {
                let b = a.pointee.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
                let o = (b >> 24, (b >> 16) & 255)
                if o.0 == 127 || o.0 == 10 || o.0 == 0 || (o.0 == 172 && (16...31).contains(o.1)) || (o.0 == 192 && o.1 == 168) || (o.0 == 169 && o.1 == 254) || (o.0 == 100 && (64...127).contains(o.1)) { return true }
            } else if a.pointee.ai_family == AF_INET6 {
                let bytes = a.pointee.ai_addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) } }
                if bytes.count == 16, (bytes[0] & 0xfe) == 0xfc || (bytes[0] == 0xfe && (bytes[1] & 0xc0) == 0x80) || bytes[0..<15].allSatisfy({ $0 == 0 }) && (bytes[15] == 1 || bytes[15] == 0) { return true }
                // (::ffff:a.b.c.d: the IPv4 address inside)
                if bytes.count == 16, bytes[0..<10].allSatisfy({ $0 == 0 }), bytes[10] == 255, bytes[11] == 255, bytes[12] == 127 || bytes[12] == 10 || (bytes[12] == 192 && bytes[13] == 168) || (bytes[12] == 172 && (16...31).contains(bytes[13])) { return true }
            }
            p = a.pointee.ai_next
        }
        return false
    }

    // MARK: connections
    private func accept(_ c: NWConnection) {
        c.start(queue: queue)
        // (the request, at once: a connection that says nothing in 5 seconds is let go)
        let timer = DispatchWorkItem { c.cancel() }
        queue.asyncAfter(deadline: .now() + 5, execute: timer)
        c.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { [weak self] data, _, _, _ in
            timer.cancel()
            guard let self = self, let data = data, let head = String(data: data, encoding: .isoLatin1) else { c.cancel(); return }
            self.handle(c, head)
        }
    }

    private func reply(_ c: NWConnection, _ status: String, extra: String = "") {
        c.send(content: Data("HTTP/1.1 \(status)\r\n\(extra)Access-Control-Allow-Origin: \(AudioRelay.origin)\r\nConnection: close\r\n\r\n".utf8), completion: .contentProcessed { _ in c.cancel() })
    }

    private func handle(_ c: NWConnection, _ head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let first = lines.first?.split(separator: " ").map(String.init) ?? []
        guard first.count >= 2 else { c.cancel(); return }
        var range: String?
        for l in lines.dropFirst() { if let i = l.firstIndex(of: ":"), l[..<i].trimmingCharacters(in: .whitespaces).lowercased() == "range" { range = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces) } }
        // the secret, as the address's whole first part (compared in constant time)
        let mine = Array("/\(secret)/".utf8), asked = Array(first[1].utf8)
        guard asked.count > mine.count, zip(mine, asked).reduce(0, { $0 | ($1.0 ^ $1.1) }) == 0 else { reply(c, "403 Forbidden"); return }
        let path = String(first[1].dropFirst(mine.count - 1))
        if first[0] == "OPTIONS" { reply(c, "204 No Content", extra: "Access-Control-Allow-Headers: Range\r\n"); return }
        guard let q = path.range(of: "?u="), let target = URL(string: String(path[q.upperBound...]).removingPercentEncoding ?? "") else { reply(c, "404 Not Found"); return }
        guard allowed(target) else { reply(c, "403 Forbidden"); return }
        let method = first[0] == "HEAD" ? "HEAD" : "GET"
        let task = Stream(self, c, target, method: method, range: range)
        c.stateUpdateHandler = { s in switch s { case .failed, .cancelled: task.stop(); default: break } }   // (the player stopped or skipped)
        task.start()
    }

    /// One song, streamed from the service to the page.
    private final class Stream: NSObject, URLSessionDataDelegate {
        private let relay: AudioRelay, conn: NWConnection, url: URL, method: String, range: String?
        private let fromPrivate: Bool
        private var task: URLSessionDataTask?
        private var session: URLSession?
        private var sentHead = false

        init(_ relay: AudioRelay, _ conn: NWConnection, _ url: URL, method: String, range: String?) {
            self.relay = relay; self.conn = conn; self.url = url; self.method = method; self.range = range
            self.fromPrivate = AudioRelay.isPrivate(url.host ?? "")
        }
        func start() {
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 30
            session = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
            var req = URLRequest(url: url)
            req.httpMethod = method
            req.setValue("identity", forHTTPHeaderField: "Accept-Encoding")   // (as it is: the length and the ranges are the file's own)
            if let r = range { req.setValue(r, forHTTPHeaderField: "Range") }
            task = session?.dataTask(with: req)
            task?.resume()
        }
        func stop() { task?.cancel(); session?.invalidateAndCancel() }

        // redirects, followed up to 5 times, http to https too: where an allowed link leads is allowed, but a public server's
        // redirect into this phone or the home network is refused (your own server at home may send it elsewhere at home)
        func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest q: URLRequest, completionHandler done: @escaping (URLRequest?) -> Void) {
            guard let next = q.url, ["http", "https"].contains(next.scheme?.lowercased() ?? ""), task.taskDescription.map({ Int($0) ?? 0 }) ?? 0 < 5 else { done(nil); return }
            if !fromPrivate, !relay.allowed(next), AudioRelay.isPrivate(next.host ?? "") { done(nil); relay.reply(conn, "403 Forbidden"); task.cancel(); return }
            task.taskDescription = String((Int(task.taskDescription ?? "0") ?? 0) + 1)
            done(q)
        }
        func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler done: @escaping (URLSession.ResponseDisposition) -> Void) {
            guard let r = response as? HTTPURLResponse else { done(.cancel); relay.reply(conn, "502 Bad Gateway"); return }
            var h = "HTTP/1.1 \(r.statusCode) \(r.statusCode == 206 ? "Partial Content" : r.statusCode == 200 ? "OK" : "Error")\r\n"
            for k in ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"] { if let v = r.value(forHTTPHeaderField: k) { h += "\(k): \(v)\r\n" } }
            if r.value(forHTTPHeaderField: "Accept-Ranges") == nil { h += "Accept-Ranges: bytes\r\n" }
            h += "Access-Control-Allow-Origin: \(AudioRelay.origin)\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range\r\nConnection: close\r\n\r\n"
            sentHead = true
            conn.send(content: Data(h.utf8), completion: .contentProcessed { _ in })
            if method == "HEAD" { conn.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [conn] _ in conn.cancel() }); done(.cancel); return }
            done(.allow)
        }
        func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { conn.send(content: data, completion: .contentProcessed { _ in }) }
        func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            if !sentHead { relay.reply(conn, error == nil ? "502 Bad Gateway" : "504 Gateway Timeout"); return }
            conn.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [conn] _ in conn.cancel() })
            session?.finishTasksAndInvalidate()
        }
    }
}
