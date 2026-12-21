package com.soranix.mobile;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The car's questions to the page (android-auto.js) and its answers: the page says it's there
 * (carReady, again after every reload), each question goes as the "carAsk" event with a number,
 * the page answers with that number (carAnswer). No answer in time, the page reloading (a
 * service switch) or gone: the question is answered with null, and the car shows why.
 */
final class CarBridge {
    interface Sender { void send(int req, String what, String arg); }

    private static Sender sender;
    private static final Map<Integer, Consumer<JSONObject>> waiting = new HashMap<>();
    private static int next = 1;
    private static final Handler main = new Handler(Looper.getMainLooper());
    /** (the playback service: refresh the car's lists when the page is back) */
    static Runnable onReady;

    static synchronized boolean ready() { return sender != null; }

    /** How long the car's question waits for a page that is still starting (the app was closed, and the car woke it). */
    static final long PAGE_WAIT_MS = 25_000;
    private static final java.util.List<Runnable> pending = new java.util.ArrayList<>();

    /** The page is there, or on its way: the playback service made it, and it says carReady when it has loaded. */
    static boolean usable() {
        if (ready()) return true;
        PageHost h = PageHost.peek();
        return h != null && h.page() != null;
    }

    /** Ask the page; done(answer), or done(null) if there's no page or no answer in time. */
    static void ask(String what, String arg, long timeoutMs, Consumer<JSONObject> done) {
        Sender s; int req;
        synchronized (CarBridge.class) {
            s = sender;
            if (s == null) {
                if (!usable()) { main.post(() -> done.accept(null)); return; }
                // (a page that is still starting: the question is asked when it is there; no page in time: no answer)
                final boolean[] over = { false };
                Runnable later = () -> { if (!over[0]) { over[0] = true; ask(what, arg, timeoutMs, done); } };
                synchronized (CarBridge.class) { pending.add(later); }
                main.postDelayed(() -> { synchronized (CarBridge.class) { pending.remove(later); } if (!over[0]) { over[0] = true; done.accept(null); } }, PAGE_WAIT_MS);
                return;
            }
            req = next++;
            waiting.put(req, done);
        }
        main.postDelayed(() -> finish(req, null), timeoutMs);
        s.send(req, what, arg == null ? "" : arg);
    }

    static void answer(int req, JSONObject data) { main.post(() -> finish(req, data)); }

    private static void finish(int req, JSONObject data) {
        Consumer<JSONObject> done;
        synchronized (CarBridge.class) { done = waiting.remove(req); }
        if (done != null) done.accept(data);
    }

    /** The page is there (it loaded, or loaded again): what waited on the old one gets null. */
    static void pageReady(Sender s) {
        java.util.List<Runnable> now;
        synchronized (CarBridge.class) { sender = s; now = new java.util.ArrayList<>(pending); pending.clear(); }
        flush();
        for (Runnable r : now) main.post(r);
        Runnable r = onReady;
        if (r != null) main.post(r);
    }

    static void pageGone() {
        synchronized (CarBridge.class) { sender = null; }
        flush();
    }

    private static void flush() {
        Map<Integer, Consumer<JSONObject>> all;
        synchronized (CarBridge.class) { all = new HashMap<>(waiting); waiting.clear(); }
        for (Consumer<JSONObject> d : all.values()) main.post(() -> d.accept(null));
    }
}
