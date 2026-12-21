package com.soranix.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.Handler;
import android.os.Bundle;
import android.os.Looper;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.media.MediaBrowserServiceCompat;
import androidx.media.utils.MediaConstants;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.MediaDescriptionCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;
import androidx.media.app.NotificationCompat.MediaStyle;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * (Also the car's music app, Android Auto: its lists come from the page, CarItems / CarBridge.)
 * Soranix keeps playing with the screen off or another app open: while something plays, this
 * service holds Android's "media playback" place (so Android doesn't stop the app), and shows
 * the song on the lock screen and in the notifications, with back / play-pause / next. Those
 * buttons, and headphone and Bluetooth (car) buttons, go to the player in the page
 * (SoranixNative's "media" event). Paused: the notification stays, and can be swiped away.
 */
public class PlaybackService extends MediaBrowserServiceCompat {
    static final String CHANNEL = "playback";
    static final int NOTE_ID = 1;
    static MediaSessionCompat session;
    static Listener listener;

    interface Listener { void onAction(String action, long seekMs); }

    // what the page last told (PlaybackService.update)
    private static String title = "", artist = "", album = "", artUrl = "";
    private static boolean playing = false;
    private static long posMs = 0, durMs = 0;
    private static Bitmap art;
    private static String artFor = "";

    /** The lock screen's, the notification's, headphone and Bluetooth buttons: to the page. */
    static final MediaSessionCompat.Callback BUTTONS = new MediaSessionCompat.Callback() {
        @Override public void onPlay() { send("play", 0); }
        @Override public void onPause() { send("pause", 0); }
        @Override public void onStop() { send("stop", 0); }
        @Override public void onSkipToNext() { send("nexttrack", 0); }
        @Override public void onSkipToPrevious() { send("previoustrack", 0); }
        @Override public void onSeekTo(long pos) { send("seekto", pos); }
        // the car: a tap on a list's item, one of our own buttons, a song in Up Next
        @Override public void onPlayFromMediaId(String id, Bundle extras) { carPlay(id); }
        // "play <words> on Soranix" (voice): the page's first result; no words: play
        @Override public void onPlayFromSearch(String query, Bundle extras) { carPlaySearch(query); }
        @Override public void onCustomAction(String action, Bundle extras) {
            boolean radio = "radio".equals(action);   // (it takes a moment: Loading, or why it can't)
            if (radio) show("loading", "Starting radio…");
            CarBridge.ask("button", action, radio ? START_MS : ASK_MS, a -> {
                if (!radio) return;
                if (a == null) { if (!playing) show("error", CarBridge.ready() ? "Radio didn't start. Try again." : "Open Soranix on your phone"); }
                else if (!a.optString("error").isEmpty()) show("error", a.optString("message", a.optString("error")));
            });
        }
        @Override public void onSkipToQueueItem(long qid) { CarBridge.ask("queue", String.valueOf(qid), ASK_MS, a -> { }); }
    };

    // ---- the car (Android Auto)
    static final long ASK_MS = 8000, START_MS = 20000;
    /** our own now-playing buttons ({id, label, icon}), most important first; Up Next */
    static JSONArray buttons = new JSONArray();
    private static String status = "";     // "loading: <text>" / "error: <text>", until the page says what plays

    /** A tap in the car: "Loading" at once (or Android Auto gives up), then the page plays it. */
    static void carPlay(String id) {
        if (id == null || id.equals(CarItems.OPEN)) return;
        PlaybackService me = instance;
        if (id.startsWith(CarItems.RETRY)) { if (me != null) me.notifyChildrenChanged(id.substring(CarItems.RETRY.length())); return; }
        show("loading", "Loading…");
        CarBridge.ask("play", id, START_MS, a -> {
            // (no answer: but if it plays by now, from a second tap or a late page, nothing to say)
            if (a == null) { if (!playing) show("error", CarBridge.ready() ? "It didn't start. Try again." : "Open Soranix on your phone"); return; }
            if (!a.optString("error").isEmpty()) show("error", a.optString("message", a.optString("error")));
            else if (!a.optString("switching").isEmpty()) show("loading", a.optString("switching"));
        });
    }
    /** "Play <words>" by voice: "Loading" at once, then the page plays the first thing it finds. */
    static void carPlaySearch(String query) {
        if (query == null || query.trim().isEmpty()) { send("play", 0); return; }
        show("loading", "Searching for " + query.trim() + "…");
        CarBridge.ask("playSearch", query.trim(), START_MS, a -> {
            if (a == null) { show("error", CarBridge.ready() ? "It didn't start. Try again." : "Open Soranix on your phone"); return; }
            if (!a.optString("error").isEmpty()) show("error", a.optString("message", a.optString("error")));
            else if (!a.optString("switching").isEmpty()) show("loading", a.optString("switching"));
        });
    }
    /** "Loading" / an error in the car until the page says what plays (update clears it). */
    static void show(String kind, String text) {
        if (session == null) return;
        status = kind + ":" + text;
        session.setMetadata(metadata());
        session.setPlaybackState(state());
    }

    static void ensureSession(Context ctx) {
        if (session != null) return;
        session = new MediaSessionCompat(ctx.getApplicationContext(), "Soranix");
        session.setCallback(BUTTONS);
        // (the buttons the session answers are the ones its state offers: with none set, Android's
        //  own handling drops every press, a "play" from the car after the app had been closed among them)
        session.setPlaybackState(state());
        session.setActive(true);
    }

    /** What the lock screen shows: the song (a radio station has no length: -1). */
    static MediaMetadataCompat metadata() {
        // (the car: "Loading…" / "Switching to TuneIn…" until it plays)
        if (status.startsWith("loading:")) return new MediaMetadataCompat.Builder().putString(MediaMetadataCompat.METADATA_KEY_TITLE, status.substring(8)).build();
        return new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durMs > 0 ? durMs : -1)
                .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artFor.equals(artUrl) ? art : null)
                .build();
    }

    /** Playing or paused, where, and the buttons it offers. */
    static PlaybackStateCompat state() {
        PlaybackStateCompat.Builder b = new PlaybackStateCompat.Builder()
                .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE | PlaybackStateCompat.ACTION_PLAY_PAUSE
                        | PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                        | PlaybackStateCompat.ACTION_STOP | PlaybackStateCompat.ACTION_SEEK_TO
                        | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH | PlaybackStateCompat.ACTION_SKIP_TO_QUEUE_ITEM);
        if (status.startsWith("loading:")) b.setState(PlaybackStateCompat.STATE_BUFFERING, 0, 0f);
        else if (status.startsWith("error:")) b.setState(PlaybackStateCompat.STATE_ERROR, posMs, 0f)
                .setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR, status.substring(6));
        else b.setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED, posMs, playing ? 1f : 0f);
        for (int i = 0; i < buttons.length(); i++) {
            JSONObject x = buttons.optJSONObject(i);
            int icon = x == null ? 0 : ICONS.getOrDefault(x.optString("icon"), 0);
            if (icon != 0) b.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(x.optString("id"), x.optString("label"), icon).build());
        }
        return b.build();
    }
    /** our buttons' pictures (vector drawables, as Android Auto wants) */
    static final java.util.Map<String, Integer> ICONS = java.util.Map.of(
            "favorite", R.drawable.ic_car_star, "shuffle", R.drawable.ic_car_shuffle,
            "thumbsUp", R.drawable.ic_car_thumb_up, "thumbsDown", R.drawable.ic_car_thumb_down,
            "back15", R.drawable.ic_car_back15, "forward30", R.drawable.ic_car_forward30,
            "radio", R.drawable.ic_car_radio);

    /** From the page: Up Next ({id, title, sub}), for the car. */
    static void queue(JSONArray items) {
        if (session == null) return;
        List<MediaSessionCompat.QueueItem> q = new ArrayList<>();
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject x = items.optJSONObject(i); if (x == null) continue;
            q.add(new MediaSessionCompat.QueueItem(new MediaDescriptionCompat.Builder().setMediaId(x.optString("id"))
                    .setTitle(x.optString("title")).setSubtitle(x.optString("sub")).build(), x.optLong("id", i)));
        }
        lastQueue = q;
        session.setQueue(q);
    }
    static List<MediaSessionCompat.QueueItem> lastQueue = new ArrayList<>();

    private static void send(String action, long ms) {
        Listener l = listener;
        if (l != null) new Handler(Looper.getMainLooper()).post(() -> l.onAction(action, ms));
    }

    /** From the page: the song and whether it plays. Starts the service when something plays. */
    static void update(Context ctx, String t, String a, String al, String artUrl0, boolean isPlaying, long pos, long dur) {
        ensureSession(ctx);
        title = t; artist = a; album = al; playing = isPlaying; posMs = pos; durMs = dur;
        if (isPlaying || !status.startsWith("loading:")) status = "";   // (the car's "Loading" until it plays)
        if (!artUrl0.equals(artUrl)) { artUrl = artUrl0; fetchArt(ctx); }
        session.setMetadata(metadata());
        session.setPlaybackState(state());
        PlaybackService me = instance;
        // (running, e.g. Android Auto connected to it: its notification, and the foreground once it plays)
        if (me != null) { me.refresh(); if (playing) me.foreground(); return; }
        if (!playing) return;                        // (nothing running and nothing playing: nothing to show)
        start(ctx, new Intent(ctx, PlaybackService.class));
    }

    /** Started for the music. Android 12+ refuses an app in the background a foreground service
     *  (ForegroundServiceStartNotAllowedException): that refusal used to kill the app when music
     *  started with Soranix in the background (the car, the lock screen after a long pause). Now
     *  the music goes on; only the notification waits. */
    static void start(Context ctx, Intent i) {
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
        } catch (Exception e) {   // (ForegroundServiceStartNotAllowedException, IllegalStateException)
            android.util.Log.w("Soranix", "playback service not started in the background: " + e);
        }
    }

    private boolean inFront = false;
    /** Into the foreground with its notification, if Android allows it now (it may refuse in the background). */
    void foreground() {
        if (inFront) return;
        try {
            Notification n = build();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTE_ID, n);
            inFront = true;
        } catch (Exception e) {
            android.util.Log.w("Soranix", "playback service not in the foreground: " + e);
        }
    }

    /** From the page: nothing to play any more (signed out, list cleared). */
    static void clear(Context ctx) {
        playing = false; title = "";
        PlaybackService me = instance;
        if (me != null) me.finish();
    }

    private static void fetchArt(Context ctx) {
        final String want = artUrl;
        if (want.isEmpty() || !want.startsWith("https://")) { art = null; artFor = want; return; }
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(want).openConnection();
                c.setConnectTimeout(10000); c.setReadTimeout(15000);
                try (InputStream in = c.getInputStream()) {
                    Bitmap b = BitmapFactory.decodeStream(in);
                    if (b != null && b.getWidth() > 512) b = Bitmap.createScaledBitmap(b, 512, 512 * b.getHeight() / b.getWidth(), true);
                    if (want.equals(artUrl)) {
                        art = b; artFor = want;
                        new Handler(Looper.getMainLooper()).post(() -> update(ctx, title, artist, album, artUrl, playing, posMs, durMs));
                    }
                }
            } catch (Exception ignored) { }
        }, "art").start();
    }

    static PlaybackService instance;
    // paused this long: Soranix lets go of Android's playback place (the notification can then
    // be swiped away, and Android may close the app when it needs the memory)
    private static final long LET_GO_MS = 10 * 60 * 1000;
    // started by a button with nothing to show yet: the page is loading, and has this long to say
    // what plays (the service lets go at once if there is nothing, as a notification for nothing)
    private static final long STARTUP_MS = 30 * 1000;
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Runnable letGo = this::finish;

    // A media button (headphones, the car, the lock screen) can start this service in a process that
    // has just begun, with no screen and no page: the page is made here, so the button and the car
    // have someone to be told (a button waits for the page to listen: PageBridge.emitOrKeep; the car's
    // questions wait for it to say it is ready: CarBridge)
    @Override public void onCreate() {
        super.onCreate(); instance = this;
        PageHost.get(this);
        ensureSession(this);
        setSessionToken(session.getSessionToken());
        CarBridge.onReady = this::refreshCar;
    }

    // ---- Android Auto's lists: asked of the page; without it, what to do
    private final Set<String> shown = new CopyOnWriteArraySet<>();   // (the lists the car has open: refreshed when the page is back)

    @Override
    public BrowserRoot onGetRoot(@NonNull String client, int uid, Bundle hints) {
        Bundle x = new Bundle();
        x.putInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM);
        x.putInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        x.putBoolean(MediaConstants.BROWSER_SERVICE_EXTRAS_KEY_SEARCH_SUPPORTED, true);   // (the car's search button)
        return new BrowserRoot("root", x);
    }

    @Override
    public void onLoadChildren(@NonNull String parent, @NonNull Result<List<MediaItem>> result) {
        shown.add(parent);
        if (CarBridge.usable()) result.detach();   // (the page answers later)
        children(parent, getPackageName(), result::sendResult);
    }

    /** The car's search: the page asks every service it can (songs, albums, playlists, stations by service). */
    @Override
    public void onSearch(@NonNull String query, Bundle extras, @NonNull Result<List<MediaItem>> result) {
        if (CarBridge.usable()) result.detach();
        search(query, getPackageName(), result::sendResult);
    }

    static void search(String query, String pkg, java.util.function.Consumer<List<MediaItem>> send) {
        List<MediaItem> none = new ArrayList<>();
        if (!CarBridge.usable()) { none.add(CarItems.message(CarItems.OPEN, "Open Soranix on your phone", "Then search works")); send.accept(none); return; }
        CarBridge.ask("search", query, ASK_MS, a -> {
            if (a == null) { none.add(CarItems.message(CarItems.OPEN, "Search didn't answer", "Try again")); send.accept(none); return; }
            send.accept(CarItems.of(a, pkg));
        });
    }

    /** A list for the car: the page's answer; no page: the one thing to do; no answer: a retry. */
    static void children(String parent, String pkg, java.util.function.Consumer<List<MediaItem>> send) {
        List<MediaItem> none = new ArrayList<>();
        if (!CarBridge.usable()) {
            // (the root's children must be lists: a tab with the one thing to do)
            none.add(parent.equals("root") ? new MediaItem(new MediaDescriptionCompat.Builder().setMediaId("soranix").setTitle("Soranix").build(), MediaItem.FLAG_BROWSABLE)
                    : CarItems.message(CarItems.OPEN, "Open Soranix on your phone", "Then its lists show here"));
            send.accept(none);
            return;
        }
        CarBridge.ask("list", parent, ASK_MS, a -> {
            if (a == null) { none.add(CarItems.message(CarItems.RETRY + parent, "Couldn't load", "Tap to try again")); send.accept(none); return; }
            send.accept(CarItems.of(a, pkg));
        });
    }

    /** The page is back (it loaded, or reloaded after a switch): every open list asked again. */
    void refreshCar() { for (String p : shown) notifyChildrenChanged(p); }

    @Override public void onDestroy() { later.removeCallbacks(letGo); if (instance == this) instance = null; super.onDestroy(); }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureSession(this);
        // a headphone / Bluetooth / notification button: to the session's callback above
        if (intent != null && Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction()))
            androidx.media.session.MediaButtonReceiver.handleIntent(session, intent);
        // (every start, playing or not, has to show its notification right away)
        foreground();
        refresh();
        return START_NOT_STICKY;
    }

    /** The notification shows what plays now; paused, the service lets go after a while. */
    void refresh() {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE_ID, build());
        later.removeCallbacks(letGo);
        if (!playing) later.postDelayed(letGo, title.isEmpty() ? STARTUP_MS : LET_GO_MS);
    }

    void finish() {
        later.removeCallbacks(letGo);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(title.isEmpty() ? STOP_FOREGROUND_REMOVE : STOP_FOREGROUND_DETACH);
        else stopForeground(title.isEmpty());
        inFront = false;
        if (!title.isEmpty()) {   // (the paused song stays in the notifications, swipeable)
            Notification n = build();
            n.flags &= ~(Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR);
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE_ID, n);
        }
        stopSelf();
    }

    private Notification build() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Playing now", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        int pf = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, open, pf);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_soranix)
                .setContentTitle(title)
                .setContentText(artist)
                .setSubText(album)
                .setLargeIcon(artFor.equals(artUrl) ? art : null)
                .setContentIntent(openPi)
                .setDeleteIntent(androidx.media.session.MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_STOP))
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_media_previous, "Back",
                        androidx.media.session.MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
                .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Pause" : "Play",
                        androidx.media.session.MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_PLAY_PAUSE))
                .addAction(android.R.drawable.ic_media_next, "Next",
                        androidx.media.session.MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
                .setStyle(new MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }
}
