import UIKit
import WebKit

/* What the page asks of the phone. The page's host-bridge.js talks to an object SxBridge
   (call(id, plugin, method, argsJson), listen(plugin, event)); on Android that is a Java object
   (PageBridge.java), here it is this shim, which posts to the app, and Bridge answers through
   __sxHost.reply(id, ok, json) and tells through __sxHost.emit(plugin, event, json). */
final class Bridge: NSObject, WKScriptMessageHandler {
    static let shim = """
    (() => { if (window.SxBridge) return;
      const post = m => window.webkit.messageHandlers.sx.postMessage(m);
      post({ reset: true });   // (a new page: what the old one listened to is gone)
      for (const k of ['log', 'warn', 'error']) { const o = console[k].bind(console); console[k] = (...a) => { try { post({ log: k + ': ' + a.map(x => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ').slice(0, 600) }); } catch {} o(...a); }; }
      addEventListener('error', e => { try { post({ log: 'EXC ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno }); } catch {} });
      addEventListener('unhandledrejection', e => { try { post({ log: 'REJECT ' + String(e.reason && (e.reason.stack || e.reason)).slice(0, 400) }); } catch {} });
      window.SxBridge = { call: (id, plugin, method, args) => post({ id, plugin, method, args }), listen: (plugin, event) => post({ listen: true, plugin, event }) };
    })();
    """
    private weak var web: WKWebView?
    private var listening = Set<String>()
    // what was said before the page listened to it (a hidden page that loaded while this page was still starting): kept a minute, 20 at most
    private var kept: [(plugin: String, event: String, json: String, at: Date)] = []
    private lazy var native = NativeApi(emit: { [weak self] plugin, event, json in self?.emit(plugin, event, json) }, host: { [weak self] in self?.web?.superview })

    init(web: WKWebView) { self.web = web }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any] else { return }
        if let l = m["log"] as? String { NSLog("[page] %@", l); return }
        if m["reset"] as? Bool == true { listening.removeAll(); return }
        if m["listen"] as? Bool == true {
            if let p = m["plugin"] as? String, let e = m["event"] as? String {
                listening.insert(p + "." + e)
                let due = kept.filter { $0.plugin == p && $0.event == e && Date().timeIntervalSince($0.at) < 60 }
                kept.removeAll { $0.plugin == p && $0.event == e }
                for k in due { js("window.__sxHost && __sxHost.emit(\(Bridge.literal(k.plugin)), \(Bridge.literal(k.event)), \(Bridge.literal(k.json)))") }
            }
            return
        }
        guard let id = m["id"] as? String, let plugin = m["plugin"] as? String, let method = m["method"] as? String else { return }
        let args = (m["args"] as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } as? [String: Any] ?? [:]
        let call = Call(args: args) { [weak self] ok, value in self?.reply(id, ok, value) }
        switch plugin {
        case "CapacitorHttp": NativeHttp.handle(method, call)
        case "SoranixNative": native.handle(method, call)
        case "App": call.resolve([:])   // (minimizeApp and the like: nothing to do on iOS)
        default: call.reject("no plugin " + plugin)
        }
    }

    private func js(_ s: String) { DispatchQueue.main.async { [weak self] in self?.web?.evaluateJavaScript(s, completionHandler: nil) } }

    private static func literal(_ v: Any) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: [v], options: []), let s = String(data: d, encoding: .utf8) else { return "null" }
        return String(s.dropFirst().dropLast())
    }

    private func reply(_ id: String, _ ok: Bool, _ value: Any) {
        let json = (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        js("window.__sxHost && __sxHost.reply(\(Bridge.literal(id)), \(ok), \(Bridge.literal(json)))")
    }

    func emit(_ plugin: String, _ event: String, _ json: [String: Any]) {
        let text = (try? JSONSerialization.data(withJSONObject: json)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        guard listening.contains(plugin + "." + event) else {
            if event != "hiddenAudio" { kept.append((plugin, event, text, Date())); if kept.count > 20 { kept.removeFirst() } }
            return
        }
        js("window.__sxHost && __sxHost.emit(\(Bridge.literal(plugin)), \(Bridge.literal(event)), \(Bridge.literal(text)))")
    }
}

/* One call from the page: its arguments, and the way to answer it once. */
final class Call {
    let args: [String: Any]
    private let done: (Bool, Any) -> Void
    private var answered = false
    init(args: [String: Any], done: @escaping (Bool, Any) -> Void) { self.args = args; self.done = done }
    func string(_ k: String, _ d: String = "") -> String { args[k] as? String ?? d }
    func resolve(_ v: Any = [String: Any]()) { if !answered { answered = true; done(true, v) } }
    func reject(_ message: String) { if !answered { answered = true; done(false, ["message": message]) } }
}
