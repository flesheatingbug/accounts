package ie.flesheatingbug.accounts;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.DateFormat;
import java.util.Date;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * In-app updates from the GitHub release (same idea as mbrowser / Turbo Button).
 * The release notes carry "Build N"; N is the APK's versionCode. While the repo is private,
 * a read-only GitHub token (Contents: read) is needed to see releases.
 */
final class Updater {
    static final String REPO = "flesheatingbug/accounts";
    private static final long AUTO_INTERVAL = 6 * 60 * 60 * 1000L;

    interface Progress {
        void update(int percent);
    }

    static final class Release {
        String tag;
        int build;
        String notes;
        String assetUrl;
        long size;
    }

    private Updater() {
    }

    static SharedPreferences prefs(Context c) {
        return Backend.prefs(c);
    }

    static boolean auto(Context c) {
        return prefs(c).getBoolean("update_auto", true);
    }

    static int currentBuild(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    static String currentVersion(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    static String info(Context c) throws Exception {
        SharedPreferences p = prefs(c);
        JSONObject o = new JSONObject();
        o.put("version", currentVersion(c));
        o.put("build", currentBuild(c));
        o.put("auto", auto(c));
        o.put("hasToken", !p.getString("update_token", "").isEmpty());
        long last = p.getLong("update_last_check", 0);
        o.put("lastCheck", last == 0 ? "" : DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(new Date(last)));
        o.put("latest", p.getString("update_latest", ""));
        return o.toString();
    }

    private static HttpURLConnection open(Context c, String url, String accept, boolean auth) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(60000);
        con.setInstanceFollowRedirects(false);
        con.setRequestProperty("Accept", accept);
        con.setRequestProperty("User-Agent", "AccountsApp-Updater");
        String token = prefs(c).getString("update_token", "");
        if (auth && !token.isEmpty()) con.setRequestProperty("Authorization", "Bearer " + token);
        return con;
    }

    /** Latest published release, or throws with a readable message. */
    static Release latest(Context c) throws Exception {
        HttpURLConnection con = open(c, "https://api.github.com/repos/" + REPO + "/releases/latest",
                "application/vnd.github+json", true);
        int code = con.getResponseCode();
        prefs(c).edit().putLong("update_last_check", System.currentTimeMillis()).apply();
        if (code == 404 || code == 401) {
            boolean hasToken = !prefs(c).getString("update_token", "").isEmpty();
            throw new Exception(hasToken
                    ? "GitHub didn't accept the token (or there's no release yet). It needs read access to the accounts repo."
                    : "The repo is private - add a GitHub token in Settings → App updates.");
        }
        if (code != 200) throw new Exception("GitHub answered " + code);
        JSONObject r = new JSONObject(Backend.readAll(con.getInputStream()));
        Release rel = new Release();
        rel.tag = r.optString("tag_name");
        rel.notes = r.optString("body");
        Matcher m = Pattern.compile("Build (\\d+)").matcher(rel.notes);
        rel.build = m.find() ? Integer.parseInt(m.group(1)) : 0;
        JSONArray assets = r.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.getJSONObject(i);
            if (a.getString("name").endsWith(".apk")) {
                rel.assetUrl = a.getString("url");
                rel.size = a.optLong("size");
                break;
            }
        }
        prefs(c).edit().putString("update_latest", rel.tag + (rel.build > 0 ? " (build " + rel.build + ")" : "")).apply();
        return rel;
    }

    static boolean isNewer(Context c, Release r) {
        return r != null && r.assetUrl != null && r.build > currentBuild(c);
    }

    /** Used by the background job: notify once per new build. */
    static void backgroundCheck(Context c) throws Exception {
        SharedPreferences p = prefs(c);
        if (!auto(c)) return;
        if (System.currentTimeMillis() - p.getLong("update_last_check", 0) < AUTO_INTERVAL) return;
        Release r = latest(c);
        if (isNewer(c, r) && p.getInt("update_notified_build", 0) != r.build) {
            Notify.post(c, Notify.CH_UPDATES, 2001, "Accounts update available",
                    r.tag + " is ready to install. Tap to update.", Notify.openApp(c, null, 2001, true));
            p.edit().putInt("update_notified_build", r.build).apply();
        }
    }

    static boolean dueForLaunchCheck(Context c) {
        return auto(c) && System.currentTimeMillis() - prefs(c).getLong("update_last_check", 0) > AUTO_INTERVAL;
    }

    static File download(Context c, Release r, Progress progress) throws Exception {
        HttpURLConnection con = open(c, r.assetUrl, "application/octet-stream", true);
        int code = con.getResponseCode();
        // GitHub redirects to signed storage; that request must not carry the token
        for (int hops = 0; (code == 301 || code == 302 || code == 303 || code == 307) && hops < 5; hops++) {
            String loc = con.getHeaderField("Location");
            con.disconnect();
            con = open(c, loc, "application/octet-stream", false);
            code = con.getResponseCode();
        }
        if (code != 200) throw new Exception("Download failed (" + code + ")");
        long total = con.getContentLengthLong() > 0 ? con.getContentLengthLong() : r.size;
        File dir = new File(c.getCacheDir(), "update");
        dir.mkdirs();
        File apk = new File(dir, "accounts-update.apk");
        try (InputStream in = con.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
            byte[] buf = new byte[65536];
            long done = 0;
            int n, last = -1;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                done += n;
                int pct = total > 0 ? (int) (done * 100 / total) : 0;
                if (pct != last && progress != null) progress.update(pct);
                last = pct;
            }
        } finally {
            con.disconnect();
        }
        return apk;
    }

    /** Hand the APK to Android's installer; the system asks the user to confirm. */
    static void install(Context c, File apk) throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(c.getPackageName());
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (OutputStream out = s.openWrite("accounts.apk", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent i = new Intent(c, InstallReceiver.class);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent done = PendingIntent.getBroadcast(c, id, i, flags);
            s.commit(done.getIntentSender());
        }
    }
}
