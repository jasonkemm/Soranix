import UIKit
import WebKit

/* The hidden pages the desktop app keeps in hidden windows (main.js): YouTube Music (it plays the music and answers searches:
   Spotify Free's sound, and YouTube Music itself) and Spotify's web player (it reads the Spotify library); the page makes the same
   calls it makes on Android (HiddenWebs.java): hiddenOpen / hiddenLoad / hiddenUa / hiddenShow / hiddenClose / hiddenUrl, hiddenRun
   (an expression in the page, its answer) and hiddenExec (a script), and the cookies of the sites (sign-in, sign-out). Each page is a
   web view behind the player, unseen and running; hiddenShow brings it to the front (to sign in) and back. */
final class HiddenWebs: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private let host: () -> UIView?
    private let emit: (String, [String: Any]) -> Void
    var feed: (([String: Any]) -> Void)?   // (what the YouTube Music page's player is given, and where it is: Meter)
    private var views: [String: WKWebView] = [:]
    private var runs: [String: Call] = [:]

    init(host: @escaping () -> UIView?, emit: @escaping (String, [String: Any]) -> Void) { self.host = host; self.emit = emit }

    private static func quote(_ s: String) -> String {
        let d = try? JSONSerialization.data(withJSONObject: [s], options: [])
        return d.flatMap { String(data: $0, encoding: .utf8) }.map { String($0.dropFirst().dropLast()) } ?? "\"\""
    }

    func open(_ name: String, url: String, ua: String, start: String) {
        if let w = views[name] {
            // (this page started again, the hidden page lived on: tell the new page where it is, as it will not hear it load)
            emit("hiddenNav", ["name": name, "url": w.url?.absoluteString ?? url, "loaded": !w.isLoading && w.url != nil])
            return
        }
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        let shim = "(() => { if (window.SxHidden) return; const p = m => window.webkit.messageHandlers.sxh.postMessage(Object.assign({ n: \(HiddenWebs.quote(name)) }, m));"
            + " window.SxHidden = { done: (id, json) => p({ done: id, json }), audio: b => p({ audio: b }) }; })();"
        cfg.userContentController.addUserScript(WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        if !start.isEmpty { cfg.userContentController.addUserScript(WKUserScript(source: start, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        cfg.userContentController.add(self, name: "sxh")
        let w = WKWebView(frame: host()?.bounds ?? .zero, configuration: cfg)
        w.navigationDelegate = self
        w.uiDelegate = self
        w.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        if !ua.isEmpty { w.customUserAgent = ua }
        views[name] = w
        place(w, shown: false)
        if let u = URL(string: url) { w.load(URLRequest(url: u)) }
    }

    // behind the player and unseen (not hidden outright: iOS stops a page it thinks nobody sees), or in front of everything
    private func place(_ w: WKWebView, shown: Bool) {
        guard let h = host() else { return }
        w.removeFromSuperview()
        if shown {
            w.frame = h.bounds.inset(by: h.safeAreaInsets)
            w.alpha = 1; w.isUserInteractionEnabled = true
            h.addSubview(w)
        } else {
            w.frame = h.bounds
            w.alpha = 0.01; w.isUserInteractionEnabled = false
            h.insertSubview(w, at: 0)
        }
    }

    func show(_ name: String, on: Bool) { if let w = views[name] { place(w, shown: on) } }
    func userAgent(_ name: String, _ ua: String) { views[name]?.customUserAgent = ua.isEmpty ? nil : ua }
    func load(_ name: String, _ url: String) { if let w = views[name], let u = URL(string: url) { w.load(URLRequest(url: u)) } }
    func url(_ name: String) -> String { views[name]?.url?.absoluteString ?? "" }

    func close(_ name: String) {
        guard let w = views.removeValue(forKey: name) else { return }
        w.configuration.userContentController.removeScriptMessageHandler(forName: "sxh")
        w.stopLoading(); w.removeFromSuperview()
    }

    /// An expression in the page: its answer (a promise is waited for) comes back as { v } or { e }.
    func run(_ name: String, _ js: String, _ call: Call) {
        guard let w = views[name] else { call.reject("that page isn't open"); return }
        let id = UUID().uuidString, q = HiddenWebs.quote(id)
        runs[id] = call
        w.evaluateJavaScript("(async () => { let r; try { r = { v: await (\(js)) }; } catch (e) { r = { e: String(e && e.message || e) }; }"
            + " try { SxHidden.done(\(q), JSON.stringify(r)); } catch (e) { SxHidden.done(\(q), JSON.stringify({ e: 'answer not readable' })); } })()", completionHandler: nil)
    }

    /// A script, as it is (nothing comes back).
    func exec(_ name: String, _ code: String, _ call: Call) {
        guard let w = views[name] else { call.reject("that page isn't open"); return }
        w.evaluateJavaScript(code, completionHandler: nil)
        call.resolve()
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let b = m.body as? [String: Any] else { return }
        if let id = b["done"] as? String { runs.removeValue(forKey: id)?.resolve(["json": b["json"] as? String ?? "{}"]) }
        else if let a = b["audio"] as? String { emit("hiddenAudio", ["data": a]) }
        else if b["feed"] != nil || b["pos"] != nil { feed?(b) }
    }

    // ---- where the pages are, and when they've loaded
    private func name(of w: WKWebView) -> String? { views.first { $0.value === w }?.key }
    private func nav(_ w: WKWebView, loaded: Bool) { if let n = name(of: w) { emit("hiddenNav", ["name": n, "url": w.url?.absoluteString ?? "", "loaded": loaded]) } }
    func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { nav(w, loaded: false) }
    func webView(_ w: WKWebView, didCommit n: WKNavigation!) { nav(w, loaded: false) }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { nav(w, loaded: true) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        guard let n = name(of: w) else { return }
        views[n] = nil; w.removeFromSuperview()
        emit("hiddenNav", ["name": n, "url": "gone:", "loaded": false])
    }
    // a link that wants a new window (a sign-in's pop-up): in the same page
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if a.targetFrame == nil, let u = a.request.url { w.load(URLRequest(url: u)) }
        return nil
    }

    // ---- cookies (the sites' sign-ins live in the web views' shared store)
    private var store: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }
    private static func matches(_ c: HTTPCookie, _ host: String) -> Bool {
        let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
        return host == d || host.hasSuffix("." + d)
    }
    func cookies(for url: String, _ done: @escaping ([HTTPCookie]) -> Void) {
        let host = URL(string: url)?.host ?? ""
        store.getAllCookies { done($0.filter { HiddenWebs.matches($0, host) }) }
    }
    func hasCookie(_ url: String, _ name: String, _ done: @escaping (Bool) -> Void) { cookies(for: url) { done($0.contains { $0.name == name }) } }
    func cookieHeader(_ url: String, _ done: @escaping (String) -> Void) { cookies(for: url) { done($0.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")) } }

    /// One cookie as written for a Set-Cookie header ("a=1; Domain=...; Path=/; Secure; Expires=..."), for an address.
    func setCookie(_ url: String, _ value: String, _ done: @escaping () -> Void) {
        let parts = value.split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
        guard let first = parts.first, let eq = first.firstIndex(of: "="), let host = URL(string: url)?.host else { done(); return }
        var p: [HTTPCookiePropertyKey: Any] = [.name: String(first[..<eq]), .value: String(first[first.index(after: eq)...]), .domain: host, .path: "/"]
        for a in parts.dropFirst() {
            let kv = a.split(separator: "=", maxSplits: 1).map(String.init), k = kv[0].lowercased(), v = kv.count > 1 ? kv[1] : ""
            if k == "domain" { p[.domain] = v } else if k == "path" { p[.path] = v } else if k == "secure" { p[.secure] = "TRUE" }
            else if k == "expires" {
                let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "GMT"); f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
                if let d = f.date(from: v) { p[.expires] = d }
            }
        }
        if let c = HTTPCookie(properties: p) { store.setCookie(c) { done() } } else { done() }
    }

    /// Signs out of sites: every cookie of these addresses is deleted.
    func clearCookies(_ urls: [String], _ done: @escaping () -> Void) {
        let hosts = urls.compactMap { URL(string: $0)?.host }
        store.getAllCookies { all in
            let mine = all.filter { c in hosts.contains { h in
                let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
                return h == d || h.hasSuffix("." + d) || d.hasSuffix("." + h)
            } }
            if mine.isEmpty { done(); return }
            let g = DispatchGroup()
            for c in mine { g.enter(); self.store.delete(c) { g.leave() } }
            g.notify(queue: .main) { done() }
        }
    }
}
