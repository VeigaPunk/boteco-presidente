package io.github.veigapunk.botecopresidente;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.webkit.JavascriptInterface;

import java.util.Locale;

/** window.BotecoHost: the only object the app injects into the page. */
final class HostBridge {
    static final String NAME = "BotecoHost";
    private static final int MAX_SHARE_CHARS = 4000;
    private static final String PREFS = "boteco-shell";
    private static final String KEY_LANG = "lang";

    private final Activity activity;

    HostBridge(Activity activity) {
        this.activity = activity;
    }

    /** A context whose strings use the language the page chose, or the phone's language when none was stored. */
    static Context localized(Context base) {
        String lang = base.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LANG, null);
        if (!"en".equals(lang) && !"pt".equals(lang)) return base;
        Configuration cfg = new Configuration(base.getResources().getConfiguration());
        cfg.setLocale(Locale.forLanguageTag(lang));
        return base.createConfigurationContext(cfg);
    }

    /** Remembers the page's language ('en' or 'pt') for dialogs, toasts, the share sheet and the room notification. */
    @JavascriptInterface
    public void setLang(String lang) {
        if (!"en".equals(lang) && !"pt".equals(lang)) return;
        activity.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_LANG, lang).apply();
    }

    /** Opens the Android share sheet with the given text. */
    @JavascriptInterface
    public void share(String text) {
        if (text == null || text.isEmpty()) return;
        final String body = text.length() > MAX_SHARE_CHARS ? text.substring(0, MAX_SHARE_CHARS) : text;
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, body);
            try {
                activity.startActivity(Intent.createChooser(send, localized(activity).getString(R.string.share_title)));
            } catch (ActivityNotFoundException ignored) {
                // No share target at all: nothing to open.
            }
        });
    }
}
