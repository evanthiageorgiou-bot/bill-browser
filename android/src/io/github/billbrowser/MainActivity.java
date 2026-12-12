// Bill Browser for Android — privacy-first WebView browser with a liquid glass UI.
// SPDX-License-Identifier: MIT
package io.github.billbrowser;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.animation.OvershootInterpolator;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

public class MainActivity extends Activity {

    // ---------- Privacy engine ----------
    private static final Set<String> BLOCKED = new HashSet<>();
    private static volatile boolean listLoaded = false;
    private static final Pattern TRACKING = Pattern.compile(
        "^(utm_[a-z]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_eid|mc_cid|igshid|yclid|_hsenc|_hsmi|ref_src|si|spm|twclid|ttclid|li_fat_id)$",
        Pattern.CASE_INSENSITIVE);
    private static final String NEWTAB = "file:///android_asset/newtab.html";

    private SharedPreferences prefs;
    private int totalBlocked = 0;

    private boolean pref(String k, boolean def) { return prefs.getBoolean(k, def); }

    private static boolean isBlocked(String host) {
        if (host == null) return false;
        String h = host.toLowerCase();
        while (true) {
            if (BLOCKED.contains(h)) return true;
            int dot = h.indexOf('.');
            if (dot < 0 || dot == h.length() - 1) return false;
            h = h.substring(dot + 1);
            if (h.indexOf('.') < 0) return false;
        }
    }

    private String cleanUrl(String raw) {
        try {
            Uri u = Uri.parse(raw);
            Uri.Builder b = u.buildUpon();
            if (pref("stripTracking", true) && u.getQuery() != null) {
                b.clearQuery();
                for (String k : u.getQueryParameterNames()) {
                    if (TRACKING.matcher(k).matches()) continue;
                    for (String v : u.getQueryParameters(k)) b.appendQueryParameter(k, v);
                }
            }
            if (pref("httpsOnly", true) && "http".equals(u.getScheme()) && u.getHost() != null
                && !u.getHost().equals("localhost") && !u.getHost().startsWith("192.168.") && !u.getHost().startsWith("10.")) {
                b.scheme("https");
            }
            return b.build().toString();
        } catch (Exception e) { return raw; }
    }

    private String toUrl(String input) {
        String t = input.trim();
        if (t.matches("(?i)^[a-z]+://.*")) return cleanUrl(t);
        if (t.matches("(?i)^[^\\s]+\\.[a-z]{2,}(/.*)?$")) return cleanUrl("https://" + t);
        String engine = prefs.getString("search", "duckduckgo");
        String base = engine.equals("brave") ? "https://search.brave.com/search?q="
            : engine.equals("startpage") ? "https://www.startpage.com/do/search?q="
            : engine.equals("google") ? "https://www.google.com/search?q=" : "https://duckduckgo.com/?q=";
        return base + Uri.encode(t);
    }

    private Map<String, String> privacyHeaders() {
        Map<String, String> h = new HashMap<>();
        if (pref("gpc", true)) { h.put("Sec-GPC", "1"); h.put("DNT", "1"); }
        return h;
    }

    // ---------- Tabs ----------
    private static class Tab { WebView web; int blocked; String title = "New Tab"; }
    private final List<Tab> tabs = new ArrayList<>();
    private Tab current;

    // ---------- Views ----------
    private FrameLayout content;
    private EditText address;
    private TextView shield, tabCount, lock;
    private ProgressBar progress;
    private LinearLayout bar;
    private FrameLayout overlay;

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private GradientDrawable glass(float radius, boolean strong) {
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            strong ? new int[]{0xE62A2050, 0xE6140E2E} : new int[]{0x40FFFFFF, 0x14FFFFFF});
        g.setCornerRadius(dp(radius));
        g.setStroke(dp(1), 0x55FFFFFF);
        return g;
    }

    private TextView pillButton(String text, float size, View.OnClickListener l) {
        TextView b = new TextView(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(size);
        b.setGravity(Gravity.CENTER);
        b.setBackground(glass(22, false));
        b.setOnClickListener(v -> { squish(v); l.onClick(v); });
        return b;
    }

    private void squish(View v) {
        v.animate().scaleX(.86f).scaleY(.86f).setDuration(80).withEndAction(() ->
            v.animate().scaleX(1f).scaleY(1f).setInterpolator(new OvershootInterpolator(3f)).setDuration(260).start()).start();
        v.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("bill", MODE_PRIVATE);
        getWindow().setStatusBarColor(0xFF0B0820);
        getWindow().setNavigationBarColor(0xFF0B0820);
        loadBlocklist();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0B0820);
        content = new FrameLayout(this);
        root.addView(content, new FrameLayout.LayoutParams(-1, -1));

        // Bottom glass toolbar (thumb friendly)
        bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setBackground(glass(28, true));
        bar.setPadding(dp(10), dp(8), dp(10), dp(10));
        bar.setElevation(dp(12));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(0xFF22E0B8));
        progress.setVisibility(View.INVISIBLE);
        bar.addView(progress, new LinearLayout.LayoutParams(-1, dp(3)));

        LinearLayout addrRow = new LinearLayout(this);
        addrRow.setGravity(Gravity.CENTER_VERTICAL);
        addrRow.setBackground(glass(22, false));
        addrRow.setPadding(dp(14), 0, dp(6), 0);
        lock = new TextView(this);
        lock.setText("🔍");
        addrRow.addView(lock);
        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("Search privately or enter address");
        address.setHintTextColor(0x99FFFFFF);
        address.setTextColor(Color.WHITE);
        address.setTextSize(15);
        address.setBackground(null);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setSelectAllOnFocus(true);
        address.setOnEditorActionListener((v, id, ev) -> {
            if (id == EditorInfo.IME_ACTION_GO || (ev != null && ev.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                String t = address.getText().toString();
                if (!t.trim().isEmpty()) load(toUrl(t));
                hideKeyboard();
                return true;
            }
            return false;
        });
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(0, dp(44), 1f);
        ap.leftMargin = dp(8);
        addrRow.addView(address, ap);
        shield = new TextView(this);
        shield.setTextColor(Color.WHITE);
        shield.setTypeface(Typeface.DEFAULT_BOLD);
        shield.setPadding(dp(10), dp(6), dp(10), dp(6));
        shield.setBackground(glass(16, false));
        shield.setOnClickListener(v -> { squish(v); showShield(); });
        addrRow.addView(shield);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-1, dp(48));
        rp.topMargin = dp(4);
        bar.addView(addrRow, rp);

        LinearLayout nav = new LinearLayout(this);
        nav.setGravity(Gravity.CENTER_VERTICAL);
        String[] icons = {"‹", "›", "⌂", "", "⋯"};
        for (int i = 0; i < icons.length; i++) {
            final int idx = i;
            TextView b;
            if (i == 3) {
                tabCount = pillButton("1", 14, v -> showTabs());
                tabCount.setTypeface(Typeface.DEFAULT_BOLD);
                b = tabCount;
            } else {
                b = pillButton(icons[i], i < 2 ? 26 : 20, v -> {
                    if (idx == 0 && current.web.canGoBack()) current.web.goBack();
                    if (idx == 1 && current.web.canGoForward()) current.web.goForward();
                    if (idx == 2) load(NEWTAB);
                    if (idx == 4) showMenu();
                });
                b.setBackground(null);
            }
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(42), 1f);
            lp.setMargins(dp(10), dp(6), dp(10), 0);
            nav.addView(b, lp);
        }
        bar.addView(nav);

        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
        bp.setMargins(dp(10), 0, dp(10), dp(10));
        root.addView(bar, bp);

        overlay = new FrameLayout(this);
        overlay.setVisibility(View.GONE);
        overlay.setBackgroundColor(0x99000000);
        overlay.setOnClickListener(v -> closeOverlay());
        root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top = insets.getSystemWindowInsetTop();
            int bottom = insets.getSystemWindowInsetBottom();
            content.setPadding(0, top, 0, 0);
            ((FrameLayout.LayoutParams) bar.getLayoutParams()).bottomMargin = dp(10) + bottom;
            bar.requestLayout();
            return insets;
        });
        setContentView(root);

        bar.setTranslationY(dp(160));
        bar.animate().translationY(0).setInterpolator(new OvershootInterpolator(1.2f)).setDuration(650).start();

        CookieManager.getInstance().setAcceptCookie(true);
        Uri data = getIntent().getData();
        newTab(data != null ? data.toString() : NEWTAB);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getData() != null) newTab(intent.getData().toString());
    }

    private void loadBlocklist() {
        if (listLoaded) return;
        new Thread(() -> {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(getAssets().open("blocklist.txt")))) {
                String line;
                Set<String> s = new HashSet<>(100000);
                while ((line = r.readLine()) != null) if (!line.isEmpty()) s.add(line.trim());
                synchronized (BLOCKED) { BLOCKED.addAll(s); }
                listLoaded = true;
            } catch (Exception ignored) { }
        }).start();
    }

    private void newTab(String url) {
        Tab t = new Tab();
        WebView w = new WebView(this);
        t.web = w;
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSaveFormData(false);
        s.setDatabaseEnabled(false);
        s.setGeolocationEnabled(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportMultipleWindows(false);
        // Generic Chrome UA: drops the "; wv" WebView token many trackers fingerprint on.
        s.setUserAgentString(s.getUserAgentString().replace("; wv", "").replaceAll("Version/[\\d.]+ ", ""));
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, !pref("blockThirdPartyCookies", true));
        w.setBackgroundColor(0xFF0B0820);
        w.setPadding(0, 0, 0, dp(130));
        w.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                if (pref("blockAds", true) && !req.isForMainFrame() && isBlocked(req.getUrl().getHost())) {
                    t.blocked++;
                    totalBlocked++;
                    runOnUiThread(() -> { if (t == current) updateBar(); });
                    return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String u = req.getUrl().toString();
                String scheme = req.getUrl().getScheme();
                if (scheme != null && !scheme.startsWith("http") && !u.startsWith("file:")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, req.getUrl())); } catch (Exception ignored) { }
                    return true;
                }
                String cleaned = cleanUrl(u);
                if (req.isForMainFrame() && (!cleaned.equals(u) || pref("gpc", true))) {
                    view.loadUrl(cleaned, privacyHeaders());
                    return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                t.blocked = 0;
                if (t == current) updateBar();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                t.title = view.getTitle() == null || url.startsWith("file:") ? "New Tab" : view.getTitle();
                if (t == current) updateBar();
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int p) {
                if (t != current) return;
                progress.setVisibility(p < 100 ? View.VISIBLE : View.INVISIBLE);
                progress.setProgress(p, true);
            }
        });
        tabs.add(t);
        switchTo(t);
        load(url);
    }

    private void load(String url) {
        if (url.startsWith("file:")) current.web.loadUrl(url);
        else current.web.loadUrl(cleanUrl(url), privacyHeaders());
    }

    private void switchTo(Tab t) {
        content.removeAllViews();
        current = t;
        content.addView(t.web, new FrameLayout.LayoutParams(-1, -1));
        t.web.setAlpha(0f);
        t.web.setScaleX(.96f);
        t.web.setScaleY(.96f);
        t.web.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(260).start();
        updateBar();
    }

    private void updateBar() {
        String url = current.web.getUrl();
        boolean local = url == null || url.startsWith("file:");
        if (!address.hasFocus()) address.setText(local ? "" : url);
        lock.setText(local ? "🔍" : url.startsWith("https:") ? "🔒" : "⚠️");
        String before = shield.getText().toString();
        String now = "🛡 " + current.blocked;
        shield.setText(now);
        if (!before.equals(now) && current.blocked > 0) {
            shield.animate().scaleX(1.2f).scaleY(1.2f).setDuration(90).withEndAction(() ->
                shield.animate().scaleX(1f).scaleY(1f).setDuration(200).start()).start();
        }
        tabCount.setText(String.valueOf(tabs.size()));
    }

    private void hideKeyboard() {
        ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE))
            .hideSoftInputFromWindow(address.getWindowToken(), 0);
        address.clearFocus();
    }

    // ---------- Glass sheets ----------
    private LinearLayout sheet(String title, String subtitle) {
        overlay.removeAllViews();
        if (Build.VERSION.SDK_INT >= 31) {
            content.setRenderEffect(RenderEffect.createBlurEffect(dp(18), dp(18), Shader.TileMode.CLAMP));
        }
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackground(glass(28, true));
        box.setPadding(dp(20), dp(20), dp(20), dp(20));
        box.setClickable(true);
        TextView h = new TextView(this);
        h.setText(title);
        h.setTextColor(Color.WHITE);
        h.setTextSize(22);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(h);
        if (subtitle != null) {
            TextView s = new TextView(this);
            s.setText(subtitle);
            s.setTextColor(0xB3FFFFFF);
            s.setPadding(0, dp(2), 0, dp(10));
            box.addView(s);
        }
        ScrollView sv = new ScrollView(this);
        sv.addView(box);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
        lp.setMargins(dp(10), dp(60), dp(10), dp(24));
        overlay.addView(sv, lp);
        overlay.setVisibility(View.VISIBLE);
        overlay.setAlpha(0f);
        overlay.animate().alpha(1f).setDuration(180).start();
        sv.setTranslationY(dp(300));
        sv.animate().translationY(0).setInterpolator(new OvershootInterpolator(.9f)).setDuration(420).start();
        return box;
    }

    private void closeOverlay() {
        if (Build.VERSION.SDK_INT >= 31) content.setRenderEffect(null);
        overlay.animate().alpha(0f).setDuration(160).withEndAction(() -> overlay.setVisibility(View.GONE)).start();
    }

    private TextView row(LinearLayout box, String label, String value) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(0, dp(12), 0, dp(12));
        TextView l = new TextView(this);
        l.setText(label);
        l.setTextColor(Color.WHITE);
        l.setTextSize(15);
        r.addView(l, new LinearLayout.LayoutParams(0, -2, 1f));
        TextView v = new TextView(this);
        v.setText(value);
        v.setTextColor(Color.WHITE);
        v.setTypeface(Typeface.DEFAULT_BOLD);
        r.addView(v);
        box.addView(r);
        return v;
    }

    private void toggle(LinearLayout box, String key, String label, String desc, boolean def) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(0, dp(8), 0, dp(8));
        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        TextView l = new TextView(this);
        l.setText(label);
        l.setTextColor(Color.WHITE);
        l.setTextSize(15);
        texts.addView(l);
        TextView d = new TextView(this);
        d.setText(desc);
        d.setTextColor(0x99FFFFFF);
        d.setTextSize(12);
        texts.addView(d);
        r.addView(texts, new LinearLayout.LayoutParams(0, -2, 1f));
        Switch sw = new Switch(this);
        sw.setChecked(pref(key, def));
        sw.setOnCheckedChangeListener((b, on) -> {
            prefs.edit().putBoolean(key, on).apply();
            if (key.equals("blockThirdPartyCookies")) {
                for (Tab t : tabs) CookieManager.getInstance().setAcceptThirdPartyCookies(t.web, !on);
            }
        });
        r.addView(sw);
        box.addView(r);
    }

    private void showShield() {
        String url = current.web.getUrl();
        String host = url == null || url.startsWith("file:") ? "New tab" : Uri.parse(url).getHost();
        LinearLayout box = sheet("🛡 Bill Shield", host);
        TextView big = new TextView(this);
        big.setText(String.valueOf(current.blocked));
        big.setTextColor(Color.WHITE);
        big.setTextSize(48);
        big.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(big);
        TextView sub = new TextView(this);
        sub.setText("ads & trackers blocked on this page");
        sub.setTextColor(0xB3FFFFFF);
        box.addView(sub);
        row(box, "Blocked this session", String.valueOf(totalBlocked));
        row(box, "Connection", url != null && url.startsWith("https:") ? "🔒 Encrypted" : url == null || url.startsWith("file:") ? "Local page" : "⚠️ Not encrypted");
        row(box, "Blocklist", BLOCKED.size() + " domains");
        // Count-up animation
        ValueAnimator a = ValueAnimator.ofInt(0, current.blocked);
        a.setDuration(600);
        a.addUpdateListener(an -> big.setText(String.valueOf(an.getAnimatedValue())));
        a.start();
    }

    private void showMenu() {
        LinearLayout box = sheet("Privacy & settings", "Bill Browser keeps no history, ever.");
        toggle(box, "blockAds", "Block ads & trackers", "87,000+ tracking domains", true);
        toggle(box, "httpsOnly", "HTTPS-Only", "Upgrade insecure connections", true);
        toggle(box, "stripTracking", "Strip tracking links", "Removes utm_, fbclid, gclid…", true);
        toggle(box, "blockThirdPartyCookies", "Block third-party cookies", "Stops cross-site tracking", true);
        toggle(box, "gpc", "Global Privacy Control", "Tell sites not to sell your data", true);
        toggle(box, "clearOnExit", "Clear data on exit", "Wipe cookies, cache & storage", true);
        String[] engines = {"duckduckgo", "brave", "startpage", "google"};
        String[] names = {"DuckDuckGo", "Brave Search", "Startpage", "Google"};
        String cur = prefs.getString("search", "duckduckgo");
        int ci = 0;
        for (int i = 0; i < engines.length; i++) if (engines[i].equals(cur)) ci = i;
        final int[] sel = {ci};
        TextView se = row(box, "Search engine", names[ci] + "  ›");
        se.setOnClickListener(v -> {
            sel[0] = (sel[0] + 1) % engines.length;
            prefs.edit().putString("search", engines[sel[0]]).apply();
            se.setText(names[sel[0]] + "  ›");
        });
        TextView clear = pillButton("🧹  Clear all data now", 15, v -> {
            clearAll();
            ((TextView) v).setText("✅  Cleared");
        });
        clear.setPadding(0, dp(12), 0, dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(12);
        box.addView(clear, lp);
        TextView credit = new TextView(this);
        credit.setText("Blocklist: StevenBlack/hosts (CC BY / CC BY-SA)");
        credit.setTextColor(0x66FFFFFF);
        credit.setTextSize(11);
        credit.setPadding(0, dp(12), 0, 0);
        box.addView(credit);
    }

    private void showTabs() {
        LinearLayout box = sheet("Tabs", tabs.size() + " open");
        for (Tab t : new ArrayList<>(tabs)) {
            LinearLayout r = new LinearLayout(this);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setBackground(glass(18, t == current));
            r.setPadding(dp(14), dp(12), dp(8), dp(12));
            TextView title = new TextView(this);
            title.setText(TextUtils.isEmpty(t.title) ? "New Tab" : t.title);
            title.setTextColor(Color.WHITE);
            title.setSingleLine(true);
            title.setEllipsize(TextUtils.TruncateAt.END);
            r.addView(title, new LinearLayout.LayoutParams(0, -2, 1f));
            TextView x = new TextView(this);
            x.setText("✕");
            x.setTextColor(0xCCFFFFFF);
            x.setPadding(dp(12), 0, dp(8), 0);
            x.setOnClickListener(v -> {
                closeTab(t);
                if (tabs.isEmpty()) { closeOverlay(); newTab(NEWTAB); } else showTabs();
            });
            r.addView(x);
            r.setOnClickListener(v -> { switchTo(t); closeOverlay(); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.topMargin = dp(8);
            box.addView(r, lp);
        }
        TextView add = pillButton("+  New tab", 15, v -> { closeOverlay(); newTab(NEWTAB); });
        add.setPadding(0, dp(12), 0, dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(14);
        box.addView(add, lp);
    }

    private void closeTab(Tab t) {
        tabs.remove(t);
        t.web.destroy();
        if (t == current && !tabs.isEmpty()) switchTo(tabs.get(tabs.size() - 1));
        else if (!tabs.isEmpty()) updateBar();
    }

    private void clearAll() {
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        WebStorage.getInstance().deleteAllData();
        for (Tab t : tabs) { t.web.clearCache(true); t.web.clearHistory(); t.web.clearFormData(); }
    }

    @Override
    public void onBackPressed() {
        if (overlay.getVisibility() == View.VISIBLE) { closeOverlay(); return; }
        if (current != null && current.web.canGoBack()) { current.web.goBack(); return; }
        if (tabs.size() > 1) { closeTab(current); return; }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (pref("clearOnExit", true) && isFinishing()) clearAll();
        for (Tab t : tabs) t.web.destroy();
        super.onDestroy();
    }
}
