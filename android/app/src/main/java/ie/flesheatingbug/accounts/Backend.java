package ie.flesheatingbug.accounts;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Read-only access to the Accounts API from background code, in either mode. */
final class Backend {
    static final String PREFS = "accounts";

    private Backend() {
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String mode(Context c) {
        SharedPreferences p = prefs(c);
        String m = p.getString("mode", null);
        if (m == null && p.getString("server_url", null) != null) m = "server";
        return m;
    }

    /** The embedded Python backend, started if needed (phone-only mode). */
    static synchronized PyObject local(Context c) {
        Context app = c.getApplicationContext();
        if (!Python.isStarted()) Python.start(new AndroidPlatform(app));
        PyObject mod = Python.getInstance().getModule("android_entry");
        mod.callAttr("start", app.getFilesDir().getAbsolutePath());
        return mod;
    }

    /** GET an API path and return the body, or null if signed out / unreachable. */
    static String get(Context c, String path) throws Exception {
        String mode = mode(c);
        if ("local".equals(mode)) {
            return local(c).callAttr("get_json", path).toString();
        }
        if (!"server".equals(mode)) return null;
        String base = prefs(c).getString("server_url", "");
        if (base.isEmpty()) return null;
        HttpURLConnection con = (HttpURLConnection) new URL(base + path).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(30000);
        String cookies = CookieManager.getInstance().getCookie(base);
        if (cookies != null) con.setRequestProperty("Cookie", cookies);
        con.setRequestProperty("User-Agent", "AccountsApp/background");
        try {
            if (con.getResponseCode() != 200) return null; // 401 = not signed in
            return readAll(con.getInputStream());
        } finally {
            con.disconnect();
        }
    }

    static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        return out.toString("UTF-8");
    }
}
