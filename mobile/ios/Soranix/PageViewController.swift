import UIKit
import WebKit

/* The player's page in a web view. The page's native calls (what Capacitor's plugins were, then
   Android's SxBridge) come in as messages and are answered through Bridge. */
final class PageViewController: UIViewController {
    static let address = "http://127.0.0.1:\(LocalServer.port)/"
    private var web: WKWebView!
    private var server: LocalServer?
    private var bridge: Bridge!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        let users = WKUserContentController()
        cfg.userContentController = users

        web = WKWebView(frame: view.bounds, configuration: cfg)
        // (inside the safe area: not under the Dynamic Island, the home indicator or a rounded corner)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        // (no zoom: focusing a text box under 16px zooms a page in on iOS, and the page fits the screen as it is)
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.isOpaque = false
        web.backgroundColor = .black
        if #available(iOS 16.4, *) { web.isInspectable = true }
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])

        bridge = Bridge(web: web)
        users.add(bridge, name: "sx")
        // the bridge's two ends, before the page's own scripts: SxBridge (to this app) and host-bridge.js (the page's side)
        users.addUserScript(WKUserScript(source: Bridge.shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // the page's sound is played, as music: the lock screen and the Home button don't stop it (the page's equalizer is Web Audio,
        // which WebKit plays as an ambient sound unless told: "auto" mutes with the screen)
        users.addUserScript(WKUserScript(source: "try { navigator.audioSession.type = 'playback'; } catch (e) {}", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // (and the page's own viewport says so too: the page's index.html only has width and initial-scale)
        users.addUserScript(WKUserScript(source: "document.addEventListener('DOMContentLoaded', () => { const m = document.querySelector('meta[name=viewport]'); if (m) m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'; });", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if let hb = Bundle.main.url(forResource: "host-bridge", withExtension: "js", subdirectory: "public"), var js = try? String(contentsOf: hb) {
            js = js.replacingOccurrences(of: "getPlatform: () => 'android'", with: "getPlatform: () => 'ios'")
            users.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        guard let root = Bundle.main.url(forResource: "public", withExtension: nil) else { fatalError("the page's files are not in the app (run node mobile/sync-web.js with SORANIX_WWW)") }
        let s = LocalServer(root: root)
        server = s
        #if DEBUG && targetEnvironment(simulator)
        let page: WKWebView = web
        s.evalHandler = { js, done in
            DispatchQueue.main.async {
                page.callAsyncJavaScript("const v = await (async () => (\(js)))(); return typeof v === 'string' ? v : JSON.stringify(v);", arguments: [:], in: nil, in: .page) { r in
                    switch r { case .success(let v): done("\(v)"); case .failure(let e): done("ERR \(e.localizedDescription)") }
                }
            }
        }
        #endif
        do { try s.start { [weak self] in self?.web.load(URLRequest(url: URL(string: PageViewController.address)!)) } }
        catch { NSLog("Soranix: could not start the page's server: \(error)") }
    }

    override var prefersHomeIndicatorAutoHidden: Bool { true }
}
