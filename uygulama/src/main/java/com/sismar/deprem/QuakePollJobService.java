package com.sismar.deprem;

import android.app.job.JobParameters;
import android.app.job.JobService;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Pil dostu arka plan denetimi: yalnız bildirim açıksa 15 dk aralıkla ETag/304 destekli tek istek atar ve kapanır. */
public final class QuakePollJobService extends JobService {
    private static final String API_URL = "https://deprem.berat623.workers.dev/api/events?hours=2";
    private volatile boolean stopped = false;

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Prefs prefs = new Prefs(this);
        if (!prefs.notifyEnabled() || !Notifier.canPost(this)) {
            jobFinished(params, false);
            return false;
        }
        stopped = false;
        Thread t = new Thread(() -> {
            try {
                checkEvents(prefs);
            } catch (Throwable ignored) {
            } finally {
                jobFinished(params, false);
            }
        }, "sismar-poll");
        t.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        stopped = true;
        return false;
    }

    private void checkEvents(Prefs prefs) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(API_URL).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "SismarAndroid/1.0");
            String etag = prefs.lastEtag();
            if (!etag.isEmpty()) conn.setRequestProperty("If-None-Match", etag);

            int code = conn.getResponseCode();
            if (code == 304 || code != 200 || stopped) return;

            String newEtag = conn.getHeaderField("ETag");
            if (newEtag != null && !newEtag.isEmpty()) prefs.saveEtag(newEtag);

            StringBuilder sb = new StringBuilder(4096);
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while (!stopped && (line = br.readLine()) != null) sb.append(line);
            }
            if (stopped || sb.length() < 2) return;

            JSONArray arr = new JSONArray(sb.toString());
            double now = System.currentTimeMillis() / 1000.0;
            float minMag = prefs.minMag();
            int maxKm = prefs.maxKm();
            boolean hasLoc = prefs.hasLoc();
            int sent = 0;

            for (int i = 0; i < arr.length() && sent < 3; i++) {
                JSONObject e = arr.optJSONObject(i);
                if (e == null) continue;
                String id = e.optString("id", "");
                double t0 = e.optDouble("t0", 0);
                double mag = e.optDouble("mag", 0);
                String magType = e.optString("magtype", "ML");
                String grade = e.optString("grade", "D");
                int nsta = e.optInt("nsta", 0);
                if (id.isEmpty() || now - t0 > 2700.0) continue;
                if (Math.round(mag * 10.0) < Math.round(minMag * 10.0)) continue;
                if ("MLp".equals(magType) || "D".equals(grade) || nsta < 8) continue;

                double lat = e.optDouble("lat", Double.NaN);
                double lon = e.optDouble("lon", Double.NaN);
                if (maxKm > 0 && hasLoc && !Double.isNaN(lat) && !Double.isNaN(lon)) {
                    if (Notifier.haversineKm(prefs.lastLat(), prefs.lastLon(), lat, lon) > maxKm) continue;
                }
                if (!prefs.markNotified(id)) continue;

                String near = e.optString("near", "");
                String place = e.optString("place", "Deprem");
                if (!near.isEmpty() && !place.startsWith(near)) place = near + "–" + place;
                double depth = e.optDouble("depth", 0);
                double dur = e.has("dur") && !e.isNull("dur") ? e.optDouble("dur", -1) : -1;
                Notifier.postQuake(this, id, mag, magType, place, depth, dur, t0, lat, lon, false);
                sent++;
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
