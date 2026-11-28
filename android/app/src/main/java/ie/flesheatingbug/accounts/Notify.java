package ie.flesheatingbug.accounts;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Phone notifications: reminders from the backend and app-update alerts. */
final class Notify {
    static final String CH_REMINDERS = "reminders";
    static final String CH_UPDATES = "updates";
    private static final int JOB_ID = 1001;

    private Notify() {
    }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel r = new NotificationChannel(CH_REMINDERS, "Bills & budgets", NotificationManager.IMPORTANCE_DEFAULT);
        r.setDescription("Upcoming bills, budget warnings and monthly summaries");
        nm.createNotificationChannel(r);
        NotificationChannel u = new NotificationChannel(CH_UPDATES, "App updates", NotificationManager.IMPORTANCE_LOW);
        nm.createNotificationChannel(u);
    }

    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33
                && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    /** Run the background check about every 6 hours (survives reboots). */
    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js.getPendingJob(JOB_ID) != null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(c, ReminderJob.class))
                .setPeriodic(6 * 60 * 60 * 1000L)
                .setPersisted(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_NONE)
                .build();
        js.schedule(job);
    }

    static PendingIntent openApp(Context c, String hash, int req, boolean update) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (hash != null) i.putExtra("hash", hash);
        if (update) i.putExtra("update", true);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void post(Context c, String channel, int id, String title, String body, PendingIntent tap) {
        if (!allowed(c)) return;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setColor(0xFF338CED)
                .setAutoCancel(true)
                .setContentIntent(tap);
        c.getSystemService(NotificationManager.class).notify(id, b.build());
    }

    /** Fetch /api/notifications and show the ones not shown before. Returns how many were posted. */
    static int checkReminders(Context c) throws Exception {
        String json = Backend.get(c, "/api/notifications");
        if (json == null) return 0;
        JSONArray items = new JSONObject(json).getJSONArray("items");
        SharedPreferences p = Backend.prefs(c);
        List<String> seen = new ArrayList<>(Arrays.asList(p.getString("notified_keys", "").split("\n")));
        int posted = 0;
        for (int i = 0; i < items.length(); i++) {
            JSONObject n = items.getJSONObject(i);
            String key = n.getString("key");
            if (seen.contains(key)) continue;
            post(c, CH_REMINDERS, key.hashCode(), n.getString("title"), n.optString("body"),
                    openApp(c, n.optString("hash", "#/overview"), key.hashCode(), false));
            seen.add(key);
            posted++;
        }
        while (seen.size() > 300) seen.remove(0);
        p.edit().putString("notified_keys", String.join("\n", seen)).apply();
        return posted;
    }
}
