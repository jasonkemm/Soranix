package com.soranix.mobile;

import android.os.Bundle;
import android.webkit.PermissionRequest;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    private final PageRetry retry = new PageRetry();
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SoranixNative.class);
        super.onCreate(savedInstanceState);
        // the player page's own rules: Spotify's sign-in coming back, a page that failed to load,
        // Android stopping the page's process (PlayerPageClient)
        bridge.setWebViewClient(new PlayerPageClient(bridge, retry, this::recreate));
        PlayerPageClient.keepPageImportant(bridge.getWebView());
        // Spotify's player plays protected (DRM) audio: the web view asks the app first
        bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!PlayerPageClient.grantsProtectedMedia(request)) super.onPermissionRequest(request);
            }
        });
    }
}
