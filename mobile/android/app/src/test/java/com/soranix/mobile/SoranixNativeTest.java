package com.soranix.mobile;

import static org.junit.Assert.*;
import static org.mockito.Mockito.*;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import com.getcapacitor.PermissionState;
import android.provider.MediaStore;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/** SoranixNative: what the page asks of the app's Java side (Capacitor plugin calls). */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class SoranixNativeTest {

    /** A call from the page: its answer kept (resolved, or the reason it was refused). */
    static final class Call extends PluginCall {
        volatile JSObject answer; volatile String refused; volatile boolean done;
        final java.util.List<JSObject> answers = new java.util.concurrent.CopyOnWriteArrayList<>();   // (a listener's: every event)
        Call(String method, JSObject data) { super(null, "SoranixNative", "cb", method, data); }
        @Override public void resolve(JSObject data) { answer = data == null ? new JSObject() : data; answers.add(answer); done = true; }
        @Override public void resolve() { resolve(null); }
        @Override public void reject(String msg, String code, Exception ex, JSObject data) { refused = msg; done = true; }
    }
    static Call call(String method, Object... kv) {
        JSObject d = new JSObject();
        for (int i = 0; i < kv.length; i += 2) d.put((String) kv[i], kv[i + 1]);
        return new Call(method, d);
    }

    AppCompatActivity activity;
    FrameLayout parent;
    WebView main;
    SoranixNative plugin;

    @Before public void setUp() {
        activity = Robolectric.buildActivity(AppCompatActivity.class).create().get();
        activity.setTheme(androidx.appcompat.R.style.Theme_AppCompat);
        parent = new FrameLayout(activity);
        main = new WebView(activity);
        parent.addView(main);
        activity.setContentView(parent);
        Bridge bridge = mock(Bridge.class);
        when(bridge.getContext()).thenReturn(activity);
        when(bridge.getActivity()).thenReturn(activity);
        when(bridge.getWebView()).thenReturn(main);
        plugin = new SoranixNative();
        plugin.setBridge(bridge);
        plugin.load();
    }
    void idle() { shadowOf(Looper.getMainLooper()).idle(); }

    // ---------------------------------------------------------------- Blowfish (Pandora)

    @Test public void blowfishBothWays() throws Exception {
        Call enc = call("blowfish", "hex", "0001020304050607", "key", "R=U!LH$O2B#", "encrypt", true);
        plugin.blowfish(enc);
        Cipher c = Cipher.getInstance("Blowfish/ECB/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec("R=U!LH$O2B#".getBytes("UTF-8"), "Blowfish"));
        StringBuilder want = new StringBuilder();
        for (byte b : c.doFinal(new byte[]{ 0, 1, 2, 3, 4, 5, 6, 7 })) want.append(String.format("%02x", b));
        assertEquals(want.toString(), enc.answer.getString("hex"));
        Call dec = call("blowfish", "hex", enc.answer.getString("hex"), "key", "R=U!LH$O2B#", "encrypt", false);
        plugin.blowfish(dec);
        assertEquals("0001020304050607", dec.answer.getString("hex"));
    }

    @Test public void blowfishOnlyWholeBlocks() {
        Call c = call("blowfish", "hex", "000102", "key", "k", "encrypt", true);
        plugin.blowfish(c);
        assertEquals("Blowfish needs whole 8-byte blocks", c.refused);
    }

    // ---------------------------------------------------------------- the relay

    @Test public void theRelaysAddressHasItsSecret() {
        Call c = call("relay");
        plugin.relay(c);
        assertTrue(c.answer.getString("base"), c.answer.getString("base").matches("http://127\\.0\\.0\\.1:\\d+/" + AudioRelay.SECRET + "/a\\?u="));
    }

    @Test public void aServerThePlayerHasLinksToMayBeRelayed() {
        plugin.relayAllow(call("relayAllow", "host", "Music.Home.Lan:4533"));
        assertTrue(AudioRelay.extraHosts.contains("music.home.lan:4533"));
        int before = AudioRelay.extraHosts.size();
        Call empty = call("relayAllow", "host", "");
        plugin.relayAllow(empty);
        assertEquals(before, AudioRelay.extraHosts.size());
        assertTrue(empty.done);
    }

    // ---------------------------------------------------------------- the phone's browser

    @Test public void aPageInThePhonesBrowser() {
        Call c = call("openUrl", "url", "https://plex.tv/link");
        plugin.openUrl(c);
        Intent i = shadowOf(activity).getNextStartedActivity();
        assertEquals(Intent.ACTION_VIEW, i.getAction());
        assertEquals("https://plex.tv/link", i.getDataString());
        assertTrue(c.done);
    }

    @Test public void onlyWebAddressesInTheBrowser() {
        for (String u : new String[]{ "javascript:alert(1)", "file:///data/data/x", "intent://x#Intent;end", "" }) {
            Call c = call("openUrl", "url", u);
            plugin.openUrl(c);
            assertEquals(u, "not a web address", c.refused);
        }
        assertNull(shadowOf(activity).getNextStartedActivity());
    }

    // ---------------------------------------------------------------- cookies (sign-ins)

    @Test public void cookiesSetReadAndAskedFor() {
        Call set = call("setCookie", "url", "https://soundcloud.com", "value", "oauth_token=abc; Path=/");
        plugin.setCookie(set);
        idle();
        Call get = call("getCookies", "url", "https://soundcloud.com");
        plugin.getCookies(get);
        assertTrue(get.answer.getString("cookie"), get.answer.getString("cookie").contains("oauth_token=abc"));
        Call has = call("hasCookie", "url", "https://soundcloud.com", "cookie", "oauth_token");
        plugin.hasCookie(has);
        assertTrue(has.answer.getBool("has"));
        Call none = call("getCookies", "url", "https://nothing.test");
        plugin.getCookies(none);
        assertEquals("", none.answer.getString("cookie"));
    }

    @Test public void signingOutOfSites() throws Exception {
        JSObject d = new JSObject();
        d.put("urls", new com.getcapacitor.JSArray(new String[]{ "https://open.spotify.com", "https://accounts.spotify.com" }));
        Call c = new Call("clearCookies", d);
        plugin.clearCookies(c);
        assertTrue(c.done);
        assertNull(c.refused);
        Call bad = call("clearCookies");
        plugin.clearCookies(bad);
        assertNotNull("no list of addresses", bad.refused);
    }

    // ---------------------------------------------------------------- what plays (the lock screen)

    @Test public void theSongToTheLockScreenAndNothingAfter() {
        PlaybackService.session = null; PlaybackService.instance = null;
        Call c = call("nowPlaying", "title", "Feeling Good", "artist", "Nina Simone", "album", "X", "art", "", "playing", true, "pos", 1000, "dur", 177000);
        plugin.nowPlaying(c);
        assertTrue(c.done);
        assertNotNull(shadowOf(activity.getApplication()).getNextStartedService());
        Call clear = call("nowPlaying", "title", "");
        plugin.nowPlaying(clear);
        assertTrue(clear.done);
    }

    @Test public void theMetersGain() {
        Call c = call("meterGain", "db", -9.5);
        plugin.meterGain(c);
        assertEquals(-9.5, OutputMeter.GAIN_DB, 0);
        OutputMeter.GAIN_DB = -15;
    }

    // ---------------------------------------------------------------- the car (Android Auto)

    @Test public void thePageSaysItsThereThenTheCarsQuestionsReachIt() {
        java.util.List<String> fired = new java.util.ArrayList<>();
        SoranixNative p = new SoranixNative() { @Override void fire(String ev, JSObject d) { fired.add(ev + " " + d.optInt("req") + " " + d.optString("what") + " " + d.optString("arg")); } };
        Call ready = call("carReady");
        p.carReady(ready);
        assertTrue(ready.done);
        assertTrue(CarBridge.ready());
        final org.json.JSONObject[] got = { null };
        CarBridge.ask("list", "tab:favs", 8000, a -> got[0] = a);
        assertEquals(1, fired.size());
        assertTrue(fired.get(0), fired.get(0).endsWith(" list tab:favs"));
        int req = Integer.parseInt(fired.get(0).split(" ")[1]);
        JSObject data = new JSObject(); data.put("style", "grid");
        Call answer = call("carAnswer", "req", req, "data", data);
        p.carAnswer(answer);
        idle();
        assertTrue(answer.done);
        assertEquals("grid", got[0].optString("style"));
        CarBridge.pageGone(); idle();
    }

    @Test public void favoritesChangedTheCarsListsAgain() {
        Call c = call("carChanged");
        plugin.carChanged(c);
        idle();
        assertTrue("answered (no car running: nothing to refresh)", c.done);
    }

    @Test public void theSongsNewsCarriesTheCarsButtonsAndUpNext() throws Exception {
        PlaybackService.session = null; PlaybackService.instance = null; PlaybackService.ensureSession(activity);
        JSObject b = new JSObject(); b.put("id", "favorite"); b.put("label", "Add to Favorites"); b.put("icon", "favorite");
        JSObject q = new JSObject(); q.put("id", 3); q.put("title", "B");
        Call c = call("nowPlaying", "title", "X", "artist", "", "album", "", "art", "", "playing", true, "pos", 0, "dur", 0,
                "buttons", new com.getcapacitor.JSArray(java.util.List.of(b)), "queue", new com.getcapacitor.JSArray(java.util.List.of(q)));
        plugin.nowPlaying(c);
        assertTrue(c.done);
        assertEquals("favorite", PlaybackService.buttons.getJSONObject(0).getString("id"));
        assertEquals("B", PlaybackService.lastQueue.get(0).getDescription().getTitle().toString());
        PlaybackService.buttons = new org.json.JSONArray();
    }

    // ---------------------------------------------------------------- a hidden page's timers (android-wake.js)

    @Test public void aHiddenPagesTimerIsRunByAndroid() {
        java.util.List<String> fired = new java.util.ArrayList<>();
        SoranixNative p = new SoranixNative() { @Override void fire(String ev, JSObject d) { fired.add(ev + ":" + d.optInt("id")); } };
        Call c = call("wake", "id", 7, "ms", 300);
        p.wake(c);
        assertTrue("answered at once", c.done);
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(299));
        assertTrue("not before its time", fired.isEmpty());
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(1));
        assertEquals(java.util.List.of("wake:7"), fired);
    }

    @Test public void aTimerLongerThanAMinuteIsCutToAMinute() {
        java.util.List<String> fired = new java.util.ArrayList<>();
        SoranixNative p = new SoranixNative() { @Override void fire(String ev, JSObject d) { fired.add(ev); } };
        p.wake(call("wake", "id", 1, "ms", 3600000));
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(60000));
        assertEquals(1, fired.size());
    }

    // ---------------------------------------------------------------- kept secrets (the keystore)

    @Test public void nothingKeptReadsAsNothing() {
        Call c = call("read", "name", "file:navidrome.json");
        plugin.read(c);
        assertFalse(c.answer.has("value"));
    }

    @Test public void somethingUnreadableReadsAsNothing() {
        activity.getSharedPreferences("soranix-secure", 0).edit().putString("file:x.json", "not:sealed").commit();
        Call c = call("read", "name", "file:x.json");
        plugin.read(c);
        assertTrue(c.done);
        assertFalse("(the key changed, or the data is damaged: as if nothing was kept)", c.answer.has("value"));
    }

    @Test public void forgotten() {
        Call c = call("forget", "name", "file:x.json");
        plugin.forget(c);
        assertTrue(c.done);
    }

    // ---------------------------------------------------------------- waiting for a thread's answer
    static void waitFor(Call c) throws Exception {
        for (int i = 0; i < 200 && !c.done; i++) Thread.sleep(25);
        assertTrue(c.getMethodName() + " answered", c.done);
    }
    SoranixNative allowed(String alias, PermissionState state) {
        SoranixNative spy = spy(plugin);
        doReturn(state).when(spy).getPermissionState(alias);
        return spy;
    }

    // ---------------------------------------------------------------- the phone's music (permission given)

    @Test public void thePhonesMusicWithTheRelaysAddress() throws Exception {
        PhoneMusicTest.Media.songs.clear();
        PhoneMusicTest.Media.songs.add(PhoneMusicTest.song(41, "Feeling Good", "Nina Simone", "X", 0, 1000, 1, 1965, "/storage/emulated/0/Music/a.mp3", "audio/mpeg", 0));
        Robolectric.setupContentProvider(PhoneMusicTest.Media.class, MediaStore.AUTHORITY);
        Call c = call("phoneMusic");
        allowed("music", PermissionState.GRANTED).phoneMusic(c);
        waitFor(c);
        assertNull(c.refused);
        assertEquals("Feeling Good", c.answer.getJSONArray("tracks").getJSONObject(0).getString("title"));
        assertEquals("the relay serves the songs (and its secret)", AudioRelay.base(), c.answer.getString("base"));
    }

    @Test public void thePhonesMusicRefusedSaysWhereToAllowIt() throws Exception {
        SoranixNative p = allowed("music", PermissionState.DENIED);
        Call c = call("phoneMusic");
        java.lang.reflect.Method m = SoranixNative.class.getDeclaredMethod("phoneMusicAllowed", PluginCall.class);
        m.setAccessible(true);
        m.invoke(p, c);
        assertTrue(c.refused, c.refused.contains("Android settings > Apps > Soranix > Permissions"));
    }

    // ---------------------------------------------------------------- Spotify Premium's meter and equalizer

    @Test public void theMeterAllowedButAndroidsVisualizerFailingSaysWhy() {
        Call c = call("meterStart");
        allowed("microphone", PermissionState.GRANTED).meterStart(c);
        assertFalse(c.answer.getBool("on"));
        assertNotNull("why, for the page's log", c.answer.getString("why"));
        Call stop = call("meterStop");
        plugin.meterStop(stop);
        assertTrue(stop.done);
    }

    @Test public void theMeterRefusedIsRememberedAsDenied() throws Exception {
        SoranixNative p = allowed("microphone", PermissionState.DENIED);
        Call c = call("meterStart");
        java.lang.reflect.Method m = SoranixNative.class.getDeclaredMethod("meterAllowed", PluginCall.class);
        m.setAccessible(true);
        m.invoke(p, c);
        assertFalse(c.answer.getBool("on"));
        assertEquals("denied", c.answer.getString("why"));
    }

    @Test public void theEqualizerOffAndOn() throws Exception {
        Call off = call("outputEq", "on", false, "pre", 0, "bands", new com.getcapacitor.JSArray(new double[]{ 1, 2, 3 }));
        plugin.outputEq(off);
        assertEquals("off", off.answer.getString("bands"));
        Call on = call("outputEq", "on", true, "pre", 2, "bands", new com.getcapacitor.JSArray(new double[]{ 1, 2 }));
        plugin.outputEq(on);
        // (Android's own equalizer isn't there in these tests: the page is told why)
        assertTrue(on.done);
        if (on.refused != null) assertTrue(on.refused, on.refused.startsWith("Equalizer: "));
    }

    // ---------------------------------------------------------------- kept secrets, the song on air

    @Test public void aSecretThatCantBeLockedSaysSo() {
        Call c = call("keep", "name", "file:navidrome.json", "value", "{}");
        plugin.keep(c);
        // (no Android keystore in these tests: on a phone it locks it)
        assertTrue(c.done);
        if (c.refused != null) assertTrue(c.refused, c.refused.startsWith("Could not lock it"));
    }

    @Test public void theSongOnAirOfAStationThatIsntThere() throws Exception {
        Call c = call("icyTitle", "url", "http://127.0.0.1:1/nothing");
        plugin.icyTitle(c);
        waitFor(c);
        assertEquals("", c.answer.getString("title"));
    }

    // ---------------------------------------------------------------- events for the page

    Call listen(String event) {
        Call l = call("addListener", "eventName", event);
        plugin.addListener(l);
        return l;
    }

    @Test public void theLockScreensButtonsReachThePage() throws Exception {
        Call l = listen("media");
        PlaybackService.listener.onAction("seekto", 61500);
        assertEquals("seekto", l.answers.get(0).getString("action"));
        assertEquals(61500, (long) l.answers.get(0).getLong("seekMs"));
    }

    @Test public void theHiddenPagesNewsReachesThePage() throws Exception {
        Call nav = listen("hiddenNav"), audio = listen("hiddenAudio");
        plugin.hiddenOpen(call("hiddenOpen", "name", "ytm", "url", "https://music.youtube.com/", "ua", "", "start", ""));
        idle();
        WebView w = hiddenView();
        shadowOf(w).getWebViewClient().onPageFinished(w, "https://music.youtube.com/");
        JSObject e = nav.answers.get(nav.answers.size() - 1);
        assertEquals("ytm", e.getString("name"));
        assertTrue(e.getBool("loaded"));
        Object bridge = shadowOf(w).getJavascriptInterface("SxHidden");
        bridge.getClass().getMethod("audio", String.class).invoke(bridge, "AAEC");
        assertEquals("AAEC", audio.answers.get(0).getString("data"));
    }

    // ---------------------------------------------------------------- the hidden pages

    WebView hiddenView() {
        for (int i = 0; i < parent.getChildCount(); i++) if (parent.getChildAt(i) != main) return (WebView) parent.getChildAt(i);
        return null;
    }

    @Test public void aHiddenPageOpenedRunAndClosed() throws Exception {
        Call open = call("hiddenOpen", "name", "ytm", "url", "https://music.youtube.com/", "ua", "", "start", "");
        plugin.hiddenOpen(open);
        idle();
        assertTrue(open.done);
        WebView w = hiddenView();
        assertNotNull(w);

        Call run = call("hiddenRun", "name", "ytm", "js", "1 + 1");
        plugin.hiddenRun(run);
        idle();
        assertFalse("waits for the page's answer", run.done);
        Matcher m = Pattern.compile("SxHidden\\.done\\(\"([^\"]+)\"").matcher(shadowOf(w).getLastEvaluatedJavascript());
        assertTrue(m.find());
        Object bridge = shadowOf(w).getJavascriptInterface("SxHidden");
        bridge.getClass().getMethod("done", String.class, String.class).invoke(bridge, m.group(1), "{\"v\":2}");
        assertEquals("{\"v\":2}", run.answer.getString("json"));

        Call exec = call("hiddenExec", "name", "ytm", "code", "window.x = 1");
        plugin.hiddenExec(exec); idle();
        assertTrue(exec.done);
        Call show = call("hiddenShow", "name", "ytm", "on", true);
        plugin.hiddenShow(show); idle();
        assertTrue(show.done);
        Call ua = call("hiddenUa", "name", "ytm", "ua", "X");
        plugin.hiddenUa(ua); idle();
        Call load = call("hiddenLoad", "name", "ytm", "url", "https://music.youtube.com/x");
        plugin.hiddenLoad(load); idle();
        Call url = call("hiddenUrl", "name", "ytm");
        plugin.hiddenUrl(url); idle();
        assertEquals("https://music.youtube.com/x", url.answer.getString("url"));
        Call close = call("hiddenClose", "name", "ytm");
        plugin.hiddenClose(close); idle();
        assertTrue(close.done);
        assertNull(hiddenView());
    }

    @Test public void aPageThatIsntOpen() {
        Call run = call("hiddenRun", "name", "nothing", "js", "1");
        plugin.hiddenRun(run); idle();
        assertEquals("that page isn't open", run.refused);
        Call exec = call("hiddenExec", "name", "nothing", "code", "1");
        plugin.hiddenExec(exec); idle();
        assertEquals("that page isn't open", exec.refused);
    }

    @Test public void thePageStartingAgainClosesTheHiddenOnes() {
        plugin.hiddenOpen(call("hiddenOpen", "name", "ytm", "url", "https://music.youtube.com/", "ua", "", "start", ""));
        idle();
        assertNotNull(hiddenView());
        SoranixNative.resetHidden();
        assertNull(hiddenView());
    }
}
