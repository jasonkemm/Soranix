package com.soranix.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PermissionState;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Soranix's own Android pieces that the page can't do itself:
 * - blowfish: Blowfish ECB over whole 8-byte blocks (Pandora's requests and its clock);
 * - keep / read / forget: a small secret (your Pandora login), locked with a key that lives in
 *   Android's keystore (it never leaves the phone's secure hardware), kept in this app's
 *   private settings.
 */
@CapacitorPlugin(name = "SoranixNative", permissions = {
        @Permission(alias = "microphone", strings = { android.Manifest.permission.RECORD_AUDIO }),
        // the phone's own music (Local player): Android 13 and later ask for music only
        @Permission(alias = "music", strings = { android.Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { android.Manifest.permission.READ_EXTERNAL_STORAGE })
})
public class SoranixNative extends Plugin {
    // ---- hidden web pages (HiddenWebs): Spotify's web player and YouTube Music
    private HiddenWebs hidden;
    private static SoranixNative instance;
    /** The page is starting again (its process was stopped): the hidden pages go too. */
    static void resetHidden() {
        SoranixNative me = instance;
        if (me != null && me.hidden != null) { me.hidden.closeAll(); me.hidden = null; }
    }
    private final java.util.Map<String, PluginCall> waiting = new java.util.concurrent.ConcurrentHashMap<>();

    private HiddenWebs hidden() {
        if (hidden == null) hidden = new HiddenWebs(getActivity(), getBridge().getWebView(), new HiddenWebs.Events() {
            @Override public void nav(String name, String url, boolean loaded) {
                JSObject e = new JSObject(); e.put("name", name); e.put("url", url); e.put("loaded", loaded);
                notifyListeners("hiddenNav", e);
            }
            @Override public void audio(String name, String data) {
                JSObject e = new JSObject(); e.put("name", name); e.put("data", data);
                notifyListeners("hiddenAudio", e);
            }
            @Override public void answer(String id, String json) {
                PluginCall c = waiting.remove(id);
                if (c == null) return;
                JSObject r = new JSObject(); r.put("json", json); c.resolve(r);
            }
        });
        return hidden;
    }
    private void onUi(PluginCall call, Runnable r) {
        getActivity().runOnUiThread(() -> { try { r.run(); } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); } });
    }

    @PluginMethod
    public void hiddenOpen(PluginCall call) {
        onUi(call, () -> {
            hidden().open(call.getString("name", ""), call.getString("url", ""), call.getString("ua", ""), call.getString("start", ""));
            call.resolve();
        });
    }
    @PluginMethod
    public void hiddenUa(PluginCall call) { onUi(call, () -> { hidden().userAgent(call.getString("name", ""), call.getString("ua", "")); call.resolve(); }); }
    @PluginMethod
    public void hiddenLoad(PluginCall call) { onUi(call, () -> { hidden().load(call.getString("name", ""), call.getString("url", "")); call.resolve(); }); }
    @PluginMethod
    public void hiddenShow(PluginCall call) {
        onUi(call, () -> { hidden().show(call.getString("name", ""), Boolean.TRUE.equals(call.getBoolean("on", true))); call.resolve(); });
    }
    @PluginMethod
    public void hiddenClose(PluginCall call) { onUi(call, () -> { hidden().close(call.getString("name", "")); call.resolve(); }); }
    @PluginMethod
    public void hiddenUrl(PluginCall call) {
        onUi(call, () -> { JSObject r = new JSObject(); r.put("url", hidden().url(call.getString("name", ""))); call.resolve(r); });
    }
    /** Runs an expression in a hidden page; resolves with { json } when it answers ({ v } or { e }). */
    @PluginMethod
    public void hiddenRun(PluginCall call) {
        onUi(call, () -> {
            String id = hidden().run(call.getString("name", ""), call.getString("js", "undefined"));
            if (id == null) { call.reject("that page isn't open"); return; }
            waiting.put(id, call);
        });
    }
    /** Runs a script (the YouTube Music bridge) in a hidden page as it is. */
    @PluginMethod
    public void hiddenExec(PluginCall call) {
        onUi(call, () -> {
            if (!hidden().exec(call.getString("name", ""), call.getString("code", ""))) { call.reject("that page isn't open"); return; }
            call.resolve();
        });
    }
    @PluginMethod
    public void hasCookie(PluginCall call) {
        JSObject r = new JSObject(); r.put("has", HiddenWebs.hasCookie(call.getString("url", ""), call.getString("cookie", ""))); call.resolve(r);
    }
    /** The cookies the phone keeps for an address, as "a=1; b=2" (the SoundCloud login among them). */
    @PluginMethod
    public void getCookies(PluginCall call) {
        String c = android.webkit.CookieManager.getInstance().getCookie(call.getString("url", ""));
        JSObject r = new JSObject(); r.put("cookie", c == null ? "" : c); call.resolve(r);
    }
    /** Sets one cookie ("name=value; Domain=...; Path=/; Secure; ...") for an address. */
    @PluginMethod
    public void setCookie(PluginCall call) {
        android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
        cm.setCookie(call.getString("url", ""), call.getString("value", ""), ok -> { cm.flush(); call.resolve(); });
    }
    @PluginMethod
    public void clearCookies(PluginCall call) {
        try {
            com.getcapacitor.JSArray a = call.getArray("urls");
            String[] urls = new String[a.length()];
            for (int i = 0; i < urls.length; i++) urls[i] = a.getString(i);
            HiddenWebs.clearCookies(urls);
            call.resolve();
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    // ---- the phone's sound output, measured (OutputMeter): Spotify Premium's visualizers
    private final OutputMeter meter = new OutputMeter();

    /** Starts measuring (asks for the microphone permission first, once); resolves { on }. */
    @PluginMethod
    public void meterStart(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) { requestPermissionForAlias("microphone", call, "meterAllowed"); return; }
        meterGo(call);
    }
    @PermissionCallback
    private void meterAllowed(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) { JSObject r = new JSObject(); r.put("on", false); r.put("why", "denied"); call.resolve(r); return; }
        meterGo(call);
    }
    private void meterGo(PluginCall call) {
        try {
            meter.start(data -> { JSObject e = new JSObject(); e.put("name", "device"); e.put("data", data); notifyListeners("hiddenAudio", e); });
            JSObject r = new JSObject(); r.put("on", true); call.resolve(r);
        } catch (Exception e) { JSObject r = new JSObject(); r.put("on", false); r.put("why", String.valueOf(e.getMessage())); call.resolve(r); }
    }
    @PluginMethod
    public void meterStop(PluginCall call) { meter.stop(); call.resolve(); }

    // ---- Android's equalizer on the phone's output (OutputEq): Spotify Premium's equalizer
    private final OutputEq outEq = new OutputEq();
    @PluginMethod
    public void outputEq(PluginCall call) {
        try {
            double[] g = new double[10];
            com.getcapacitor.JSArray a = call.getArray("bands");
            for (int i = 0; i < 10; i++) g[i] = a != null && i < a.length() ? a.getDouble(i) : 0;
            String r = outEq.set(Boolean.TRUE.equals(call.getBoolean("on", false)), call.getDouble("pre", 0.0), g);
            JSObject o = new JSObject(); o.put("bands", r); call.resolve(o);
        } catch (Exception e) { call.reject("Equalizer: " + e.getMessage()); }
    }
    @PluginMethod
    public void meterGain(PluginCall call) { OutputMeter.GAIN_DB = call.getDouble("db", 0.0); call.resolve(); }

    // ---- the phone's own music (PhoneMusic), for the Local player
    private String musicAlias() { return Build.VERSION.SDK_INT >= 33 ? "music" : "storage"; }
    /** The phone's music library (asks for the music permission first, once). */
    @PluginMethod
    public void phoneMusic(PluginCall call) {
        if (getPermissionState(musicAlias()) != PermissionState.GRANTED) { requestPermissionForAlias(musicAlias(), call, "phoneMusicAllowed"); return; }
        phoneMusicGo(call);
    }
    @PermissionCallback
    private void phoneMusicAllowed(PluginCall call) {
        if (getPermissionState(musicAlias()) != PermissionState.GRANTED) { call.reject("Soranix may not read the phone's music (Android settings > Apps > Soranix > Permissions)."); return; }
        phoneMusicGo(call);
    }
    private void phoneMusicGo(PluginCall call) {
        new Thread(() -> {
            try {
                AudioRelay.ctx = getContext().getApplicationContext();
                JSObject r = JSObject.fromJSONObject(PhoneMusic.list(getContext()));
                r.put("base", AudioRelay.base());
                call.resolve(r);
            } catch (Exception e) { call.reject("Could not read the phone's music: " + e.getMessage()); }
        }, "phone-music").start();
    }

    @Override
    public void load() {
        instance = this;
        AudioRelay.ctx = getContext().getApplicationContext();
        // the lock screen's, the notification's, headphone and Bluetooth buttons: to the page
        PlaybackService.listener = (action, ms) -> {
            JSObject e = new JSObject();
            e.put("action", action);
            e.put("seekMs", ms);
            notifyListeners("media", e);
        };
    }

    /** A hidden page's timer, run by Android (android-wake.js): with the page hidden and nothing
     *  playing, Chromium holds its timers back for up to a minute; Android's aren't. Calls back
     *  with the "wake" event and the timer's id after ms (at most a minute). */
    @PluginMethod
    public void wake(PluginCall call) {
        int id = call.getInt("id", 0);
        long ms = Math.max(0, Math.min(60000, (long) (double) call.getDouble("ms", 0.0)));
        later.postDelayed(() -> { JSObject e = new JSObject(); e.put("id", id); fire("wake", e); }, ms);
        call.resolve();
    }
    private final Handler later = new Handler(Looper.getMainLooper());
    /** (an event to the page; the tests listen here) */
    void fire(String event, JSObject data) { notifyListeners(event, data); }

    /** The car (Android Auto): the page is there to answer its questions (again after a reload). */
    @PluginMethod
    public void carReady(PluginCall call) {
        CarBridge.pageReady((req, what, arg) -> { JSObject e = new JSObject(); e.put("req", req); e.put("what", what); e.put("arg", arg); fire("carAsk", e); });
        call.resolve();
    }

    /** The car: the page's answer to one of its questions. */
    @PluginMethod
    public void carAnswer(PluginCall call) {
        CarBridge.answer(call.getInt("req", 0), call.getObject("data", new JSObject()));
        call.resolve();
    }

    /** The car: Favorites changed; its open lists again. */
    @PluginMethod
    public void carChanged(PluginCall call) {
        later.post(() -> { PlaybackService me = PlaybackService.instance; if (me != null) me.refreshCar(); });
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() { CarBridge.pageGone(); super.handleOnDestroy(); }

    /** The song playing now (or paused), for the lock screen and the notification; for the car
     *  also our buttons for it and Up Next. */
    @PluginMethod
    public void nowPlaying(PluginCall call) {
        try {
            if (call.getArray("buttons") != null) PlaybackService.buttons = new org.json.JSONArray(call.getArray("buttons").toString());
            if (call.getArray("queue") != null) PlaybackService.queue(new org.json.JSONArray(call.getArray("queue").toString()));
        } catch (Exception ignored) { }
        if (call.getString("title", "").isEmpty()) { PlaybackService.clear(getContext()); call.resolve(); return; }
        PlaybackService.update(getContext(), call.getString("title", ""), call.getString("artist", ""), call.getString("album", ""),
                call.getString("art", ""), Boolean.TRUE.equals(call.getBoolean("playing", false)),
                (long) (double) call.getDouble("pos", 0.0), (long) (double) call.getDouble("dur", 0.0));
        call.resolve();
    }

    private static final String KEY_ALIAS = "soranix-secrets";
    private static final String PREFS = "soranix-secrets";

    private static byte[] fromHex(String h) {
        byte[] b = new byte[h.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return b;
    }

    private static String toHex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(String.format("%02x", x & 0xff));
        return s.toString();
    }

    @PluginMethod
    public void blowfish(PluginCall call) {
        try {
            byte[] data = fromHex(call.getString("hex", ""));
            byte[] key = call.getString("key", "").getBytes(StandardCharsets.UTF_8);
            if (data.length % 8 != 0) { call.reject("Blowfish needs whole 8-byte blocks"); return; }
            Cipher c = Cipher.getInstance("Blowfish/ECB/NoPadding");
            c.init(Boolean.TRUE.equals(call.getBoolean("encrypt", true)) ? Cipher.ENCRYPT_MODE : Cipher.DECRYPT_MODE, new SecretKeySpec(key, "Blowfish"));
            JSObject r = new JSObject();
            r.put("hex", toHex(c.doFinal(data)));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Blowfish failed: " + e.getMessage());
        }
    }

    private SecretKey secretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return g.generateKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void keep(PluginCall call) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] sealed = c.doFinal(call.getString("value", "").getBytes(StandardCharsets.UTF_8));
            String v = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP);
            prefs().edit().putString(call.getString("name", ""), v).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not lock it: " + e.getMessage());
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        JSObject r = new JSObject();
        try {
            String v = prefs().getString(call.getString("name", ""), null);
            if (v != null) {
                String[] p = v.split(":", 2);
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
                r.put("value", new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            // (the key changed or the data is damaged: as if nothing was kept)
        }
        call.resolve(r);
    }

    /** The audio relay's address on this phone (it starts on first use). */
    @PluginMethod
    public void relay(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("base", AudioRelay.base() + "/a?u=");
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Audio relay failed: " + e.getMessage());
        }
    }

    /** The song on air on a radio station, from its stream (IcyTitle): { title }, "" if none. On a
     *  thread of its own: reading the stream takes up to a few seconds. */
    @PluginMethod
    public void icyTitle(PluginCall call) {
        String u = call.getString("url", "");
        new Thread(() -> {
            JSObject r = new JSObject();
            try { r.put("title", IcyTitle.read(u, 8000)); }
            catch (Exception e) { r.put("title", ""); }
            call.resolve(r);
        }, "icy-title").start();
    }

    /** A server the player has links to (your Navidrome or Plex server): the relay may fetch from it. */
    @PluginMethod
    public void relayAllow(PluginCall call) {
        String h = call.getString("host", "").toLowerCase(java.util.Locale.ROOT);
        if (!h.isEmpty()) AudioRelay.extraHosts.add(h);
        call.resolve();
    }

    /** A page in the phone's browser (Plex's sign-in, help pages). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String u = call.getString("url", "");
        if (!u.startsWith("https://") && !u.startsWith("http://")) { call.reject("not a web address"); return; }
        android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(u));
        i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void forget(PluginCall call) {
        prefs().edit().remove(call.getString("name", "")).apply();
        call.resolve();
    }
}
