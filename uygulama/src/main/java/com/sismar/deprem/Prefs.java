package com.sismar.deprem;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.LinkedHashSet;
import java.util.Set;

/** Hafif, tek dosyalı tercih ve bildirim geçmişi saklayıcısı (sıfır dış bağımlılık). */
public final class Prefs {
    private static final String NAME = "sismar_prefs";
    private final SharedPreferences sp;

    public Prefs(Context ctx) {
        this.sp = ctx.getApplicationContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    public boolean notifyEnabled() { return sp.getBoolean("notify", true); }
    public float minMag() { return clamp(sp.getFloat("min_mag", 3.0f), 1.5f, 6.5f); }
    public int maxKm() { return Math.max(0, sp.getInt("max_km", 0)); }
    public boolean sound() { return sp.getBoolean("sound", true); }
    public boolean vibrate() { return sp.getBoolean("vibrate", true); }
    public int fontScale() { return Math.max(85, Math.min(120, sp.getInt("font_scale", 100))); }
    public String lastEtag() { return sp.getString("etag", ""); }
    public boolean hasLoc() { return sp.contains("lat") && sp.contains("lon"); }
    public double lastLat() { return Double.longBitsToDouble(sp.getLong("lat", 0L)); }
    public double lastLon() { return Double.longBitsToDouble(sp.getLong("lon", 0L)); }

    public void saveSettings(boolean notify, float minMag, int maxKm, boolean sound, boolean vibrate, int fontScale) {
        sp.edit()
            .putBoolean("notify", notify)
            .putFloat("min_mag", clamp(minMag, 1.5f, 6.5f))
            .putInt("max_km", Math.max(0, Math.min(2000, maxKm)))
            .putBoolean("sound", sound)
            .putBoolean("vibrate", vibrate)
            .putInt("font_scale", Math.max(85, Math.min(120, fontScale)))
            .apply();
    }

    public void saveLocation(double lat, double lon) {
        sp.edit()
            .putLong("lat", Double.doubleToRawLongBits(lat))
            .putLong("lon", Double.doubleToRawLongBits(lon))
            .apply();
    }

    public void saveEtag(String etag) {
        sp.edit().putString("etag", etag == null ? "" : etag).apply();
    }

    /** Deprem kimliğini bir kez bildirim listesine işler; zaten bildirildiyse false döner. */
    public synchronized boolean markNotified(String id) {
        if (id == null || id.isEmpty()) return false;
        String raw = sp.getString("seen", "");
        LinkedHashSet<String> set = new LinkedHashSet<>();
        if (!raw.isEmpty()) {
            for (String s : raw.split(",")) {
                if (!s.isEmpty()) set.add(s);
            }
        }
        if (set.contains(id)) return false;
        set.add(id);
        while (set.size() > 80) {
            set.remove(set.iterator().next());
        }
        StringBuilder sb = new StringBuilder();
        for (String s : set) {
            if (sb.length() > 0) sb.append(',');
            sb.append(s);
        }
        sp.edit().putString("seen", sb.toString()).apply();
        return true;
    }

    public boolean isNotified(String id) {
        if (id == null || id.isEmpty()) return true;
        String raw = sp.getString("seen", "");
        if (raw.isEmpty()) return false;
        for (String s : raw.split(",")) {
            if (id.equals(s)) return true;
        }
        return false;
    }

    private static float clamp(float v, float lo, float hi) {
        if (Float.isNaN(v)) return lo;
        return Math.max(lo, Math.min(hi, v));
    }
}
