package com.soranix.mobile;

import static org.junit.Assert.*;
import static org.mockito.Mockito.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.net.Uri;
import android.os.Looper;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import com.getcapacitor.Bridge;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** PlayerPageClient: the player page's own rules on its web view. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class PlayerPageClientTest {
    WebView view;
    final List<String> loads = new ArrayList<>();   // (every page the web view was asked to load)
    Bridge bridge;
    PlayerPageClient client;
    int startedAgain;

    @Before public void setUp() {
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        view = new WebView(a) { @Override public void loadUrl(String u) { loads.add(u); } };
        a.setContentView(view);   // (on screen, as the player's page is: a view's posts wait until then)
        bridge = mock(Bridge.class);
        client = new PlayerPageClient(bridge, new PageRetry(), () -> startedAgain++);
    }
    void idle(long ms) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms)); }

    static WebResourceRequest request(String url, boolean mainFrame, boolean redirect) {
        return new WebResourceRequest() {
            @Override public Uri getUrl() { return Uri.parse(url); }
            @Override public boolean isForMainFrame() { return mainFrame; }
            @Override public boolean isRedirect() { return redirect; }
            @Override public boolean hasGesture() { return false; }
            @Override public String getMethod() { return "GET"; }
            @Override public Map<String, String> getRequestHeaders() { return Map.of(); }
        };
    }
    static WebResourceError refused() {
        WebResourceError e = mock(WebResourceError.class);
        when(e.getDescription()).thenReturn("net::ERR_CONNECTION_REFUSED");
        return e;
    }

    // ---------------------------------------------------------------- Spotify's sign-in coming back

    @Test public void spotifysSignInComingBackIsOpenedByTheApp() {
        assertTrue(client.shouldOverrideUrlLoading(view, request("https://127.0.0.1/?code=AQB&state=x", true, true)));
        idle(10);
        assertEquals("the app's own page, with the code", List.of("https://127.0.0.1/?code=AQB&state=x"), loads);
    }

    @Test public void otherNavigationIsCapacitorsAsBefore() {
        when(bridge.launchIntent(any())).thenReturn(false);
        assertFalse("a link, not a redirect", client.shouldOverrideUrlLoading(view, request("https://127.0.0.1/?code=x", true, false)));
        assertFalse("another site's redirect", client.shouldOverrideUrlLoading(view, request("https://accounts.spotify.com/x", true, true)));
        assertFalse("not the page itself", client.shouldOverrideUrlLoading(view, request("https://127.0.0.1/x", false, true)));
        idle(10);
        assertEquals(List.of(), loads);
    }

    // ---------------------------------------------------------------- a page that failed to load

    void failed() {
        client.onPageStarted(view, "https://127.0.0.1/", null);
        client.onReceivedError(view, request("https://127.0.0.1/", true, false), refused());
        client.onPageFinished(view, "https://127.0.0.1/");   // (the web view's own error page)
    }

    @Test public void aFailedPageIsLoadedAgainAfterPausesThreeTimesAtMost() {
        failed(); idle(250);  assertEquals("not at once", 0, loads.size());
        idle(60);             assertEquals("after 0.3 s", 1, loads.size());
        failed(); idle(950);  assertEquals(1, loads.size());
        idle(60);             assertEquals("after 1 s", 2, loads.size());
        failed(); idle(2950); assertEquals(2, loads.size());
        idle(60);             assertEquals("after 3 s", 3, loads.size());
        failed(); idle(10000); assertEquals("then left: not reloaded forever", 3, loads.size());
        assertTrue(loads.stream().allMatch("https://127.0.0.1/"::equals));
    }

    @Test public void aPageThatLoadedStartsTheCountAgain() {
        for (int i = 0; i < 3; i++) { failed(); idle(3100); }
        client.onPageStarted(view, "https://127.0.0.1/", null);
        client.onPageFinished(view, "https://127.0.0.1/");   // (loaded, no error)
        client.onReceivedError(view, request("https://127.0.0.1/", true, false), refused());
        idle(400);
        assertEquals("the first, short pause again", 4, loads.size());
    }

    @Test public void otherPagesFailuresArentRetried() {
        client.onReceivedError(view, request("https://cdn.test/a.js", false, false), refused());
        client.onReceivedError(view, request("https://accounts.spotify.com/", true, false), refused());
        client.onPageStarted(view, "https://accounts.spotify.com/", null);
        client.onPageFinished(view, "https://accounts.spotify.com/");
        idle(5000);
        assertEquals(List.of(), loads);
    }

    // ---------------------------------------------------------------- Android stopping the page

    @Test public void thePageStoppedByAndroidStartsAgainNotTheApp() {
        assertTrue("handled: the app isn't taken down", client.onRenderProcessGone(view, null));
        assertEquals(1, startedAgain);
    }

    // ---------------------------------------------------------------- protected audio

    static final class Asked extends PermissionRequest {
        final String[] wants; String[] granted;
        Asked(String... wants) { this.wants = wants; }
        @Override public Uri getOrigin() { return Uri.parse("https://open.spotify.com"); }
        @Override public String[] getResources() { return wants; }
        @Override public void grant(String[] r) { granted = r; }
        @Override public void deny() { }
    }

    @Test public void spotifysProtectedAudioIsAllowed() {
        Asked a = new Asked(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID);
        assertTrue(PlayerPageClient.grantsProtectedMedia(a));
        assertArrayEquals(new String[]{ PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }, a.granted);
    }

    @Test public void theCameraOrMicrophoneIsntGrantedHere() {
        Asked a = new Asked(PermissionRequest.RESOURCE_VIDEO_CAPTURE, PermissionRequest.RESOURCE_AUDIO_CAPTURE);
        assertFalse(PlayerPageClient.grantsProtectedMedia(a));
        assertNull(a.granted);
    }

    @Test public void theHiddenPageKeepsItsImportance() {
        android.webkit.WebView w = org.mockito.Mockito.mock(android.webkit.WebView.class);
        PlayerPageClient.keepPageImportant(w);
        org.mockito.Mockito.verify(w).setRendererPriorityPolicy(android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, false);   // (not held back when nobody sees it)
    }
}
