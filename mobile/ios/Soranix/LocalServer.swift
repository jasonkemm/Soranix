import Foundation
import Network

/* The page's files (the app's "public" folder), served at http://127.0.0.1:<port>/ as the desktop app
   serves them at 127.0.0.1:8888: the page needs a real address of its own (its storage, its
   cookies, its sign-in redirects), and 127.0.0.1 counts as a secure context. */
final class LocalServer {
    static let port: UInt16 = 8890
    private let root: URL
    /// Debug builds in the simulator only (never on a phone: any page or app there could post to it): POST /__eval with JavaScript runs it in the page and answers its result (for testing from the command line).
    var evalHandler: ((String, @escaping (String) -> Void) -> Void)?
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "soranix.server")

    init(root: URL) { self.root = root }

    func start(ready: @escaping () -> Void) throws {
        let l = try NWListener(using: .tcp, on: NWEndpoint.Port(rawValue: LocalServer.port)!)
        l.newConnectionHandler = { [weak self] c in self?.serve(c) }
        l.stateUpdateHandler = { s in if case .ready = s { DispatchQueue.main.async(execute: ready) } }
        l.start(queue: queue)
        listener = l
    }

    private func serve(_ c: NWConnection) {
        c.start(queue: queue)
        c.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, _, _ in
            guard let self = self, let data = data, let head = String(data: data, encoding: .utf8) else { c.cancel(); return }
            let line = head.split(separator: "\r\n", maxSplits: 1).first.map(String.init) ?? ""
            let parts = line.split(separator: " ")
            #if DEBUG && targetEnvironment(simulator)
            if parts.count >= 2, parts[0] == "POST", parts[1] == "/__eval", let h = self.evalHandler {
                let body = head.components(separatedBy: "\r\n\r\n").dropFirst().joined(separator: "\r\n\r\n")
                h(body) { out in self.send(c, 200, "text/plain; charset=utf-8", Data(out.utf8)) }
                return
            }
            #endif
            guard parts.count >= 2, parts[0] == "GET" || parts[0] == "HEAD" else { self.send(c, 405, "text/plain", Data("no".utf8)); return }
            var path = String(parts[1].split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)[0]).removingPercentEncoding ?? "/"
            if path.hasSuffix("/") { path += "index.html" }
            let file = self.root.appendingPathComponent(String(path.dropFirst()))
            // (nothing outside the folder)
            guard file.standardizedFileURL.path.hasPrefix(self.root.standardizedFileURL.path), let body = try? Data(contentsOf: file) else {
                self.send(c, 404, "text/plain", Data("not found".utf8)); return
            }
            self.send(c, 200, LocalServer.type(file.pathExtension), parts[0] == "HEAD" ? Data() : body, length: body.count)
        }
    }

    private func send(_ c: NWConnection, _ status: Int, _ type: String, _ body: Data, length: Int? = nil) {
        let text = status == 200 ? "OK" : status == 404 ? "Not Found" : "Error"
        let head = "HTTP/1.1 \(status) \(text)\r\nContent-Type: \(type)\r\nContent-Length: \(length ?? body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        c.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in c.cancel() })
    }

    static func type(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "svg": return "image/svg+xml"
        case "ttf": return "font/ttf"
        case "woff2": return "font/woff2"
        case "txt": return "text/plain; charset=utf-8"
        case "wsz", "zip": return "application/zip"
        default: return "application/octet-stream"
        }
    }
}
