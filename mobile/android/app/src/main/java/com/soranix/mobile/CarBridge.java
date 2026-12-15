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

    /** Ask the page; done(answer), or done(null) if there's no page or no answer in time. */
    static void ask(String what, String arg, long timeoutMs, Consumer<JSONObject> done) {
        Sender s; int req;
        synchronized (CarBridge.class) {
            s = sender;
            if (s == null) { main.post(() -> done.accept(null)); return; }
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
        synchronized (CarBridge.class) { sender = s; }
        flush();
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
