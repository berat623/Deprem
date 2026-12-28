import BackgroundTasks
import Foundation
import UserNotifications

/// SİSMAR iOS yerel bildirim ve pil dostu BGAppRefreshTask yöneticisi (ETag / 304, sıfır gereksiz arka plan servisi).
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    static let taskId = "com.sismar.deprem.refresh"
    private static let apiURL = URL(string: "https://deprem.berat623.workers.dev/api/events?hours=2")!

    var onOpenEvent: ((String) -> Void)?
    private(set) var authorized = false

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        refreshAuthStatus(completion: nil)
    }

    func refreshAuthStatus(completion: ((Bool) -> Void)?) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let ok = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            self.authorized = ok
            DispatchQueue.main.async { completion?(ok) }
        }
    }

    func requestPermission(completion: ((Bool) -> Void)? = nil) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            self.authorized = granted
            DispatchQueue.main.async {
                self.syncSchedule()
                completion?(granted)
            }
        }
    }

    func registerBackgroundTask() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.taskId, using: nil) { task in
            guard let refresh = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self.handleAppRefresh(task: refresh)
        }
    }

    func syncSchedule() {
        let scheduler = BGTaskScheduler.shared
        if !Prefs.shared.notifyEnabled {
            scheduler.cancel(taskRequestWithIdentifier: Self.taskId)
            return
        }
        let req = BGAppRefreshTaskRequest(identifier: Self.taskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? scheduler.submit(req)
    }

    private func handleAppRefresh(task: BGAppRefreshTask) {
        syncSchedule()
        guard Prefs.shared.notifyEnabled else {
            task.setTaskCompleted(success: true)
            return
        }
        let urlTask = pollEvents { ok in
            task.setTaskCompleted(success: ok)
        }
        task.expirationHandler = {
            urlTask?.cancel()
            task.setTaskCompleted(success: false)
        }
    }

    private static func numVal(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }

    @discardableResult
    func pollEvents(completion: @escaping (Bool) -> Void) -> URLSessionDataTask? {
        var req = URLRequest(url: Self.apiURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("SismarIOS/1.0", forHTTPHeaderField: "User-Agent")
        let etag = Prefs.shared.lastEtag
        if !etag.isEmpty { req.setValue(etag, forHTTPHeaderField: "If-None-Match") }

        let task = URLSession.shared.dataTask(with: req) { data, resp, err in
            guard err == nil, let http = resp as? HTTPURLResponse else {
                completion(false)
                return
            }
            if http.statusCode == 304 {
                completion(true)
                return
            }
            guard http.statusCode == 200, let data = data,
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                completion(false)
                return
            }
            if let newEtag = http.value(forHTTPHeaderField: "ETag"), !newEtag.isEmpty {
                Prefs.shared.saveEtag(newEtag)
            }

            let prefs = Prefs.shared
            let now = Date().timeIntervalSince1970
            let minMag = prefs.minMag
            let maxKm = prefs.maxKm
            let hasLoc = prefs.hasLoc
            var sent = 0

            for e in arr where sent < 3 {
                guard let id = e["id"] as? String, !id.isEmpty,
                      let t0 = Self.numVal(e["t0"]), now - t0 <= 2700,
                      let mag = Self.numVal(e["mag"]),
                      (mag * 10).rounded() >= (minMag * 10).rounded() else { continue }
                let magType = e["magtype"] as? String ?? "ML"
                let grade = e["grade"] as? String ?? "D"
                let nsta = (e["nsta"] as? NSNumber)?.intValue ?? 0
                if magType == "MLp" || grade == "D" || nsta < 8 { continue }

                let lat = Self.numVal(e["lat"])
                let lon = Self.numVal(e["lon"])
                if maxKm > 0, hasLoc, let la = lat, let lo = lon {
                    if Self.haversineKm(prefs.lastLat, prefs.lastLon, la, lo) > Double(maxKm) { continue }
                }
                if !prefs.markNotified(id) { continue }

                let near = e["near"] as? String ?? ""
                var place = e["place"] as? String ?? "Deprem"
                if !near.isEmpty && !place.hasPrefix(near) { place = "\(near)–\(place)" }
                let depth = Self.numVal(e["depth"]) ?? 0
                let dur = Self.numVal(e["dur"]) ?? -1
                self.postQuake(id: id, mag: mag, magType: magType, place: place, depth: depth, dur: dur, t0: t0, lat: lat, lon: lon, isTest: false)
                sent += 1
            }
            completion(true)
        }
        task.resume()
        return task
    }

    static func haversineKm(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let r = 6371.0
        let dLat = (lat2 - lat1) * .pi / 180
        let dLon = (lon2 - lon1) * .pi / 180
        let a = sin(dLat / 2) * sin(dLat / 2)
            + cos(lat1 * .pi / 180) * cos(lat2 * .pi / 180)
            * sin(dLon / 2) * sin(dLon / 2)
        return 2 * r * atan2(sqrt(a), sqrt(1 - a))
    }

    func postQuake(id: String, mag: Double, magType: String, place: String, depth: Double, dur: Double, t0: Double, lat: Double?, lon: Double?, isTest: Bool) {
        let prefs = Prefs.shared
        let kind = magType == "MLp" ? "ML" : (magType.isEmpty ? "ML" : magType)
        let badge = mag >= 5.0 ? "🔴" : mag >= 4.0 ? "🟠" : mag >= 3.0 ? "🟡" : "🔵"
        let posix = Locale(identifier: "en_US_POSIX")
        let titleBase = String(format: "%@ %@ %.1f · %@", locale: posix, badge, kind, mag, place)
        let title = isTest ? "SİSMAR Test · \(titleBase)" : titleBase

        let fmt = DateFormatter()
        fmt.locale = posix
        fmt.timeZone = TimeZone(secondsFromGMT: 3 * 3600)
        fmt.dateFormat = "HH:mm:ss"
        let timeStr = fmt.string(from: Date(timeIntervalSince1970: t0))

        var parts = [String(format: "Derinlik: %.1f km", locale: posix, depth)]
        if dur > 0 { parts.append(String(format: "Süre: %.1f sn", locale: posix, dur)) }
        parts.append("\(timeStr) TSİ")
        if prefs.hasLoc, let la = lat, let lo = lon {
            let km = Self.haversineKm(prefs.lastLat, prefs.lastLon, la, lo)
            parts.append(String(format: "%.0f km uzağınızda", locale: posix, km))
        }

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = parts.joined(separator: " · ")
        if prefs.sound { content.sound = .default }
        if !isTest && !id.isEmpty { content.userInfo = ["event_id": id] }

        let reqId = isTest ? "sismar-test" : "sismar-\(id)"
        let req = UNNotificationRequest(identifier: reqId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    // Uygulama açıkken de bildirimi göster
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if Prefs.shared.sound {
            completionHandler([.banner, .sound, .list])
        } else {
            completionHandler([.banner, .list])
        }
    }

    // Bildirime dokunulunca ilgili depremin ayrıntısını aç
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if let id = response.notification.request.content.userInfo["event_id"] as? String, !id.isEmpty {
            DispatchQueue.main.async { self.onOpenEvent?(id) }
        }
        completionHandler()
    }
}
