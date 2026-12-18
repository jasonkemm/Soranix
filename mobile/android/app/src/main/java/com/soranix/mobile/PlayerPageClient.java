package com.soranix.mobile;

import android.graphics.Bitmap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * The player page's own rules, on top of Capacitor's (MainActivity puts it on the page's web
 * view): Spotify's sign-in coming back, a page that failed to load, and Android stopping the
 * page's process.
 */
class PlayerPageClient extends BridgeWebViewClient {
    static final String PAGE = "https://127.0.0.1/";
    private final PageRetry retry;
    private final Runnable startAgain;

    /** startAgain: the player page made again (MainActivity: recreate). */
    PlayerPageClient(Bridge bridge, PageRetry retry, Runnable startAgain) {
        super(bridge);
        this.retry = retry;
        this.startAgain = startAgain;
    }

    // Android can stop the page's process to free memory (on small devices, while the hidden
    // pages play). Left alone, the whole app goes down with it, and a few of those in a row get
    // the app blocked from starting (a white screen until the device restarts). Instead the
    // player page starts again (the music too, from Soranix's saved state), and the hidden
    // pages are rebuilt when they're next asked for.
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        android.util.Log.w("Soranix", "page process gone (crashed: " + (detail != null && detail.didCrash()) + "): starting again");
        SoranixNative.resetHidden();
        startAgain.run();
        return true;
    }

    // Spotify's sign-in sends the page back to https://127.0.0.1/?code=... with a redirect, and
    // the app never gets to serve a redirect's address (shouldInterceptRequest isn't asked): the
    // web view looks for a real server there, "connection refused". The retry below races the
    // error page and doesn't always win (it lost on a Galaxy Tab S6 Lite, web view 158). Caught
    // here instead, before it leaves, and opened by the app itself: the app's page every time,
    // and the sign-in ends.
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        String u = request.getUrl().toString();
        if (request.isForMainFrame() && request.isRedirect() && u.startsWith(PAGE)) {
            android.util.Log.i("Soranix", "sent back to the player page: opening it");
            view.post(() -> view.loadUrl(u));
            return true;
        }
        return super.shouldOverrideUrlLoading(view, request);
    }

    // The player page failing to load: loaded again after a pause, three times at most
    // (PageRetry), not forever
    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        if (url.startsWith(PAGE)) retry.started();
        super.onPageStarted(view, url, favicon);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        if (url.startsWith(PAGE)) retry.finished();
        super.onPageFinished(view, url);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        String u = request.getUrl().toString();
        if (request.isForMainFrame() && u.startsWith(PAGE)) {
            retry.failed();
            long wait = retry.next();
            android.util.Log.w("Soranix", "the player page didn't load (" + (error == null ? "" : error.getDescription()) + ")" + (wait < 0 ? ": no more tries" : ": again in " + wait + " ms"));
            if (wait >= 0) { view.postDelayed(() -> view.loadUrl(u), wait); return; }
        }
        super.onReceivedError(view, request, error);
    }

    /** Spotify's player plays protected (DRM) audio, and the web view asks the app first: that is
     *  allowed (true: granted); anything else asked (camera, microphone...) is left to Capacitor. */
    static boolean grantsProtectedMedia(PermissionRequest request) {
        for (String r : request.getResources()) {
            if (PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID.equals(r)) {
                request.grant(new String[]{PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID});
                return true;
            }
        }
        return false;
    }

    /** The page is the player: while it's hidden (the phone locked, the car driving it) Android
     *  must not freeze its process or hold back its work, as it does for a page nobody sees. */
    static void keepPageImportant(android.webkit.WebView w) {
        w.setRendererPriorityPolicy(android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, false);
    }
}
