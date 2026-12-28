import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Notifier.shared.configure()
        Notifier.shared.registerBackgroundTask()
        Notifier.shared.syncSchedule()

        let win = UIWindow(frame: UIScreen.main.bounds)
        win.backgroundColor = UIColor(red: 0xEF / 255.0, green: 0xDF / 255.0, blue: 0xC7 / 255.0, alpha: 1)
        win.rootViewController = WebViewController()
        win.makeKeyAndVisible()
        window = win
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        Notifier.shared.syncSchedule()
    }
}
