import Foundation

/// SİSMAR iOS tercih ve bildirim geçmişi saklayıcısı (UserDefaults, sıfır dış bağımlılık).
final class Prefs {
    static let shared = Prefs()
    private let d = UserDefaults.standard
    private let lock = NSLock()

    var notifyEnabled: Bool { d.object(forKey: "notify") as? Bool ?? true }
    var minMag: Double { max(1.5, min(6.5, d.object(forKey: "min_mag") as? Double ?? 3.0)) }
    var maxKm: Int { max(0, min(2000, d.integer(forKey: "max_km"))) }
    var sound: Bool { d.object(forKey: "sound") as? Bool ?? true }
    var vibrate: Bool { d.object(forKey: "vibrate") as? Bool ?? true }
    var fontScale: Int { max(85, min(120, d.object(forKey: "font_scale") as? Int ?? 100)) }
    var lastEtag: String { d.string(forKey: "etag") ?? "" }
    var hasLoc: Bool { d.object(forKey: "lat") != nil && d.object(forKey: "lon") != nil }
    var lastLat: Double { d.double(forKey: "lat") }
    var lastLon: Double { d.double(forKey: "lon") }

    func saveSettings(notify: Bool, minMag: Double, maxKm: Int, sound: Bool, vibrate: Bool, fontScale: Int) {
        d.set(notify, forKey: "notify")
        d.set(max(1.5, min(6.5, minMag)), forKey: "min_mag")
        d.set(max(0, min(2000, maxKm)), forKey: "max_km")
        d.set(sound, forKey: "sound")
        d.set(vibrate, forKey: "vibrate")
        d.set(max(85, min(120, fontScale)), forKey: "font_scale")
    }

    func saveLocation(lat: Double, lon: Double) {
        d.set(lat, forKey: "lat")
        d.set(lon, forKey: "lon")
    }

    func saveEtag(_ etag: String) {
        d.set(etag, forKey: "etag")
    }

    /// Depremi bir kez bildirim geçmişine işler; zaten bildirildiyse false döner.
    func markNotified(_ id: String) -> Bool {
        guard !id.isEmpty else { return false }
        lock.lock()
        defer { lock.unlock() }
        var seen = d.stringArray(forKey: "seen") ?? []
        if seen.contains(id) { return false }
        seen.append(id)
        if seen.count > 80 { seen.removeFirst(seen.count - 80) }
        d.set(seen, forKey: "seen")
        return true
    }

    func jsonString(canNotify: Bool) -> String {
        var obj: [String: Any] = [
            "notify": notifyEnabled,
            "minMag": (minMag * 10).rounded() / 10,
            "maxKm": maxKm,
            "sound": sound,
            "vibrate": vibrate,
            "fontScale": fontScale,
            "canNotify": canNotify,
            "hasLoc": hasLoc,
        ]
        if hasLoc {
            obj["lat"] = lastLat
            obj["lon"] = lastLon
        }
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }
}
