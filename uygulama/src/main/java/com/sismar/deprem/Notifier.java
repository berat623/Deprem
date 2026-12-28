package com.sismar.deprem;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Sıfır Play Services, sıfır kalıcı arka plan servisi: yerel Android bildirimi ve pil dostu JobScheduler. */
public final class Notifier {
    public static final int JOB_ID = 1001;
    public static final String EXTRA_EVENT_ID = "event_id";
    private static final String CH_LOUD = "sismar_deprem_alert";
    private static final String CH_QUIET = "sismar_deprem_quiet";

    private Notifier() {}

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            NotificationChannel loud = new NotificationChannel(CH_LOUD, "Deprem Bildirimleri", NotificationManager.IMPORTANCE_HIGH);
            loud.setDescription("Ayarladığınız büyüklük eşiğindeki yeni depremler");
            loud.enableVibration(true);
            loud.setVibrationPattern(new long[]{0, 220, 120, 280});
            loud.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            AudioAttributes aa = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            loud.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), aa);
            nm.createNotificationChannel(loud);

            NotificationChannel quiet = new NotificationChannel(CH_QUIET, "Sessiz Deprem Bildirimleri", NotificationManager.IMPORTANCE_DEFAULT);
            quiet.setDescription("Ses kapalıyken gelen deprem bildirimleri");
            quiet.setSound(null, null);
            quiet.enableVibration(false);
            quiet.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(quiet);
        } catch (Throwable ignored) {}
    }

    public static boolean canPost(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                if (ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.areNotificationsEnabled();
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Yalnız bildirim açıksa 15 dakikalık Doze uyumlu hafif JobScheduler kurar; kapalıysa tamamen iptal eder. */
    public static void syncSchedule(Context ctx) {
        try {
            JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            Prefs p = new Prefs(ctx);
            if (!p.notifyEnabled()) {
                js.cancel(JOB_ID);
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                if (js.getPendingJob(JOB_ID) != null) return;
            }
            JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, QuakePollJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15L * 60L * 1000L)
                .setPersisted(true)
                .build();
            js.schedule(job);
        } catch (Throwable ignored) {}
    }

    public static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double r = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
            * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2.0 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    }

    public static void postQuake(Context ctx, String id, double mag, String magType, String place, double depth, double dur, double t0, double lat, double lon, boolean isTest) {
        if (!canPost(ctx)) return;
        ensureChannels(ctx);
        Prefs prefs = new Prefs(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String kind = "MLp".equals(magType) ? "ML" : (magType == null || magType.isEmpty() ? "ML" : magType);
        String badge = mag >= 5.0 ? "\uD83D\uDD34" : mag >= 4.0 ? "\uD83D\uDFE0" : mag >= 3.0 ? "\uD83D\uDFE1" : "\uD83D\uDD35";
        String title = String.format(Locale.US, "%s %s %.1f · %s", badge, kind, mag, place == null ? "Deprem" : place);
        if (isTest) title = "SİSMAR Test · " + title;

        SimpleDateFormat sdf = new SimpleDateFormat("HH:mm:ss", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("GMT+3"));
        String timeStr = sdf.format(new Date((long) (t0 * 1000.0)));

        StringBuilder body = new StringBuilder();
        body.append(String.format(Locale.US, "Derinlik: %.1f km", depth));
        if (dur > 0) body.append(String.format(Locale.US, " · Süre: %.1f sn", dur));
        body.append(" · ").append(timeStr).append(" TSİ");
        if (prefs.hasLoc() && !Double.isNaN(lat) && !Double.isNaN(lon)) {
            double km = haversineKm(prefs.lastLat(), prefs.lastLon(), lat, lon);
            body.append(String.format(Locale.US, " · %.0f km uzağınızda", km));
        }

        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!isTest && id != null && !id.isEmpty()) intent.putExtra(EXTRA_EVENT_ID, id);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, (id == null ? 0 : id.hashCode()), intent, flags);

        String channel = (prefs.sound() || prefs.vibrate()) ? CH_LOUD : CH_QUIET;
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(ctx, channel)
            : new Notification.Builder(ctx);

        b.setSmallIcon(R.drawable.ic_stat_sismar)
            .setColor(0xFF9C2418)
            .setContentTitle(title)
            .setContentText(body.toString())
            .setStyle(new Notification.BigTextStyle().bigText(body.toString()))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setWhen((long) (t0 * 1000.0))
            .setShowWhen(true);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            b.setPriority(Notification.PRIORITY_HIGH);
            int def = 0;
            if (prefs.sound()) def |= Notification.DEFAULT_SOUND;
            if (prefs.vibrate()) def |= Notification.DEFAULT_VIBRATE;
            b.setDefaults(def);
        }

        int nid = isTest ? 999999 : Math.abs((id == null ? "q" : id).hashCode());
        nm.notify(nid, b.build());
    }
}
