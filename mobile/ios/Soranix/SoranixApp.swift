import UIKit

/* Soranix for iOS: the app is a shell around the same page the Android app and the desktop run
   (mobile/web + the page's own files), held in a web view (PageHost) and served from 127.0.0.1 by
   the app itself (LocalServer). What the page asks of the phone comes through Bridge. */
@main
final class SoranixApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = PageViewController()
        w.makeKeyAndVisible()
        window = w
        return true
    }
}
