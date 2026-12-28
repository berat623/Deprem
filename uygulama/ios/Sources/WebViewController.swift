import CoreLocation
import SafariServices
import UIKit
import WebKit

/// Retain-cycle önleyen zayıf WKScriptMessageHandler sarmalayıcısı.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// SİSMAR iOS ana görünümü: sıfır dış kütüphane, gömülü tek paket HTML/JS/Poppins (<10 ms açılış),
/// Dynamic Island / çentik uyumlu güvenli alan, CoreLocation tek seferlik konum ve WebContent kurtarma.
final class WebViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, CLLocationManagerDelegate {
    private static let baseOrigin = URL(string: "https://berat623.github.io/Deprem/")!

    private var web: WKWebView!
    private var locMgr: CLLocationManager?
    private var locTimer: Timer?
    private var pendingEventId: String?
    private var bundledHTML: String = ""

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0xEF / 255.0, green: 0xDF / 255.0, blue: 0xC7 / 255.0, alpha: 1)

        if let url = Bundle.main.url(forResource: "sismar_ios", withExtension: "html"),
           let html = try? String(contentsOf: url, encoding: .utf8) {
            bundledHTML = html
        }

        Notifier.shared.onOpenEvent = { [weak self] id in
            self?.openEvent(id)
        }
        mountWebView()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushInsets()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        Notifier.shared.refreshAuthStatus { [weak self] _ in
            self?.pushPrefsToWeb()
        }
    }

    func openEvent(_ id: String) {
        pendingEventId = id
        let escaped = id.replacingOccurrences(of: "\"", with: "")
        evalJs("window.__sismarOpen && window.__sismarOpen(\"\(escaped)\");")
    }

    private func mountWebView() {
        if let old = web {
            old.configuration.userContentController.removeScriptMessageHandler(forName: "sismar")
            old.removeFromSuperview()
            web = nil
        }

        let ucc = WKUserContentController()
        ucc.add(WeakMessageHandler(self), name: "sismar")

        // iOS köprü katmanı: Android'deki window.SismarNative arayüzünün birebir aynısı
        let initPrefs = Prefs.shared.jsonString(canNotify: Notifier.shared.authorized)
        let bridgeJs = """
        (function(){
          var cache = \(initPrefs);
          window.__sismarSetPrefsCache = function(p){ cache = p || cache; };
          window.SismarNative = {
            getPrefs: function(){ return JSON.stringify(cache); },
            savePrefs: function(j){
              try { cache = Object.assign({}, cache, JSON.parse(j)); } catch(e) {}
              window.webkit.messageHandlers.sismar.postMessage({ cmd: 'savePrefs', data: j });
            },
            testNotify: function(){ window.webkit.messageHandlers.sismar.postMessage({ cmd: 'testNotify' }); },
            notifyLive: function(j){ window.webkit.messageHandlers.sismar.postMessage({ cmd: 'notifyLive', data: j }); },
            requestLocation: function(){ window.webkit.messageHandlers.sismar.postMessage({ cmd: 'requestLocation' }); },
            openExternal: function(u){ window.webkit.messageHandlers.sismar.postMessage({ cmd: 'openExternal', data: u }); }
          };
        })();
        """
        ucc.addUserScript(WKUserScript(source: bridgeJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.allowsInlineMediaPlayback = true
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true

        let wv = WKWebView(frame: view.bounds, configuration: cfg)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.isOpaque = false
        wv.backgroundColor = view.backgroundColor
        wv.scrollView.backgroundColor = view.backgroundColor
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.bounces = true
        wv.navigationDelegate = self

        view.addSubview(wv)
        web = wv
        loadApp()
    }

    private func loadApp() {
        applyFontScale()
        web.loadHTMLString(bundledHTML, baseURL: Self.baseOrigin)
    }

    private func applyFontScale() {
        let pct = Prefs.shared.fontScale
        evalJs("document.documentElement.style.fontSize='\(pct)%';")
    }

    private func pushInsets() {
        let top = Int(view.safeAreaInsets.top.rounded())
        let bot = Int(view.safeAreaInsets.bottom.rounded())
        evalJs("document.documentElement.style.setProperty('--sat','\(top)px');document.documentElement.style.setProperty('--sab','\(bot)px');")
    }

    private func pushPrefsToWeb() {
        let j = Prefs.shared.jsonString(canNotify: Notifier.shared.authorized)
        evalJs("window.__sismarSetPrefsCache && window.__sismarSetPrefsCache(\(j)); window.__sismarPrefsChanged && window.__sismarPrefsChanged();")
    }

    private func evalJs(_ js: String) {
        DispatchQueue.main.async { [weak self] in
            self?.web?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pushInsets()
        applyFontScale()
        if let id = pendingEventId, !id.isEmpty {
            pendingEventId = nil
            openEvent(id)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, navigationAction.navigationType == .linkActivated {
            if url.host == "berat623.github.io" && url.path.hasPrefix("/Deprem/") {
                decisionHandler(.allow)
                return
            }
            openExternal(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // Düşük RAM'de WebContent kapanırsa çökmez, sessizce yenilenir
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadApp()
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "savePrefs":
            guard let raw = body["data"] as? String,
                  let data = raw.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let notify = obj["notify"] as? Bool ?? true
            let minMag = (obj["minMag"] as? NSNumber)?.doubleValue ?? 3.0
            let maxKm = (obj["maxKm"] as? NSNumber)?.intValue ?? 0
            let sound = obj["sound"] as? Bool ?? true
            let vibrate = obj["vibrate"] as? Bool ?? true
            let fontScale = (obj["fontScale"] as? NSNumber)?.intValue ?? 100
            Prefs.shared.saveSettings(notify: notify, minMag: minMag, maxKm: maxKm, sound: sound, vibrate: vibrate, fontScale: fontScale)
            applyFontScale()
            if notify {
                Notifier.shared.requestPermission { [weak self] _ in self?.pushPrefsToWeb() }
            } else {
                Notifier.shared.syncSchedule()
                pushPrefsToWeb()
            }

        case "testNotify":
            Notifier.shared.requestPermission { [weak self] granted in
                self?.pushPrefsToWeb()
                if granted {
                    Notifier.shared.postQuake(id: "test", mag: Prefs.shared.minMag, magType: "ML", place: "Örnek Konum (Türkiye)", depth: 9.4, dur: 5.2, t0: Date().timeIntervalSince1970, lat: 39.0, lon: 35.0, isTest: true)
                }
            }

        case "notifyLive":
            guard Prefs.shared.notifyEnabled, Notifier.shared.authorized,
                  let raw = body["data"] as? String,
                  let data = raw.data(using: .utf8),
                  let e = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            guard let id = e["id"] as? String, !id.isEmpty,
                  let t0 = (e["t0"] as? NSNumber)?.doubleValue, Date().timeIntervalSince1970 - t0 <= 1800,
                  let mag = (e["mag"] as? NSNumber)?.doubleValue,
                  (mag * 10).rounded() >= (Prefs.shared.minMag * 10).rounded() else { return }
            let magType = e["magtype"] as? String ?? "ML"
            let grade = e["grade"] as? String ?? "D"
            let nsta = (e["nsta"] as? NSNumber)?.intValue ?? 0
            if magType == "MLp" || grade == "D" || nsta < 8 { return }
            let lat = (e["lat"] as? NSNumber)?.doubleValue
            let lon = (e["lon"] as? NSNumber)?.doubleValue
            if Prefs.shared.maxKm > 0, Prefs.shared.hasLoc, let la = lat, let lo = lon {
                if Notifier.haversineKm(Prefs.shared.lastLat, Prefs.shared.lastLon, la, lo) > Double(Prefs.shared.maxKm) { return }
            }
            guard Prefs.shared.markNotified(id) else { return }
            let place = e["place"] as? String ?? "Deprem"
            let depth = (e["depth"] as? NSNumber)?.doubleValue ?? 0
            let dur = (e["dur"] as? NSNumber)?.doubleValue ?? -1
            Notifier.shared.postQuake(id: id, mag: mag, magType: magType, place: place, depth: depth, dur: dur, t0: t0, lat: lat, lon: lon, isTest: false)

        case "requestLocation":
            requestOneShotLocation()

        case "openExternal":
            if let s = body["data"] as? String, let url = URL(string: s), (url.scheme == "https" || url.scheme == "http") {
                openExternal(url)
            }
        default:
            break
        }
    }

    private func openExternal(_ url: URL) {
        if presentedViewController != nil {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            return
        }
        let vc = SFSafariViewController(url: url)
        vc.preferredBarTintColor = view.backgroundColor
        vc.preferredControlTintColor = UIColor(red: 0x35 / 255.0, green: 0x1E / 255.0, blue: 0x13 / 255.0, alpha: 1)
        present(vc, animated: true)
    }

    // MARK: - CoreLocation (tek seferlik, arka planda asla açık kalmaz)

    private func requestOneShotLocation() {
        if locMgr == nil {
            let m = CLLocationManager()
            m.delegate = self
            m.desiredAccuracy = kCLLocationAccuracyHundredMeters
            locMgr = m
        }
        guard let m = locMgr else { return }
        switch m.authorizationStatus {
        case .notDetermined:
            m.requestWhenInUseAuthorization()
        case .denied, .restricted:
            evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum izni verilmedi');")
        case .authorizedWhenInUse, .authorizedAlways:
            if let last = m.location, Date().timeIntervalSince(last.timestamp) < 300 {
                deliver(last)
            }
            locTimer?.invalidate()
            locTimer = Timer.scheduledTimer(withTimeInterval: 10, repeats: false) { [weak self] _ in
                self?.locMgr?.stopUpdatingLocation()
                if let last = self?.locMgr?.location {
                    self?.deliver(last)
                } else {
                    self?.evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum alınamadı');")
                }
            }
            m.requestLocation()
        @unknown default:
            break
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways {
            requestOneShotLocation()
        } else if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum izni verilmedi');")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        locTimer?.invalidate()
        locTimer = nil
        if let loc = locations.last { deliver(loc) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        locTimer?.invalidate()
        locTimer = nil
        if let last = manager.location {
            deliver(last)
        } else {
            evalJs("window.__sismarLocErr && window.__sismarLocErr('Konum alınamadı');")
        }
    }

    private func deliver(_ loc: CLLocation) {
        Prefs.shared.saveLocation(lat: loc.coordinate.latitude, lon: loc.coordinate.longitude)
        let js = String(format: "window.__sismarLoc && window.__sismarLoc(%.6f,%.6f,%.0f);", locale: Locale(identifier: "en_US_POSIX"), loc.coordinate.latitude, loc.coordinate.longitude, max(0, loc.horizontalAccuracy))
        evalJs(js)
        pushPrefsToWeb()
    }
}
