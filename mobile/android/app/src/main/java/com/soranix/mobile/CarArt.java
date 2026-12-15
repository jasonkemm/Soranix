package com.soranix.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * A list's cover in the car, when it has none of its own: its first four songs' covers as one
 * picture, 2x2 (Android Auto takes one picture per item). content://<app>.carart/c?u=..&u=..
 * Only covers the page gave the car are fetched (CarItems asked for them), https only; each
 * collage is made once and kept in the app's cache.
 */
public class CarArt extends ContentProvider {
    static final int SIZE = 400;
    private static final Set<String> allowed = Collections.newSetFromMap(new ConcurrentHashMap<>());

    static Uri uri(String pkg, List<String> covers) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(pkg + ".carart").path("c");
        for (String c : covers) { allowed.add(c); b.appendQueryParameter("u", c); }
        return b.build();
    }

    static boolean allowed(List<String> covers) {
        if (covers.size() != 4) return false;
        for (String c : covers) if (!c.startsWith("https://") || !allowed.contains(c)) return false;
        return true;
    }

    /** Four pictures, 2x2, SIZE pixels square; a missing one leaves its quarter dark. */
    static Bitmap collage(List<Bitmap> parts) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        c.drawColor(0xFF111111);
        int h = SIZE / 2;
        for (int i = 0; i < Math.min(4, parts.size()); i++) {
            Bitmap p = parts.get(i);
            if (p == null) continue;
            int side = Math.min(p.getWidth(), p.getHeight());
            Rect src = new Rect((p.getWidth() - side) / 2, (p.getHeight() - side) / 2, (p.getWidth() + side) / 2, (p.getHeight() + side) / 2);
            c.drawBitmap(p, src, new Rect((i % 2) * h, (i / 2) * h, (i % 2) * h + h, (i / 2) * h + h), null);
        }
        return out;
    }

    /** (the tests give pictures instead of the network) */
    interface Fetch { Bitmap get(String url); }
    static Fetch fetch = url -> {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000); c.setReadTimeout(10000);
            try (InputStream in = c.getInputStream()) { return BitmapFactory.decodeStream(in); }
        } catch (Exception e) { return null; }
    };

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        List<String> covers = uri.getQueryParameters("u");
        if (!allowed(covers)) throw new FileNotFoundException("not a collage the car was given");
        File f = new File(getContext().getCacheDir(), "carart-" + hash(covers) + ".png");
        if (!f.exists()) {
            java.util.ArrayList<Bitmap> parts = new java.util.ArrayList<>();
            for (String u : covers) parts.add(fetch.get(u));
            try (FileOutputStream out = new FileOutputStream(f)) { collage(parts).compress(Bitmap.CompressFormat.PNG, 90, out); }
            catch (Exception e) { throw new FileNotFoundException("could not make the collage"); }
        }
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static String hash(List<String> covers) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(String.join("\n", covers).getBytes("UTF-8"));
            StringBuilder s = new StringBuilder(); for (int i = 0; i < 12; i++) s.append(String.format("%02x", h[i] & 0xff)); return s.toString();
        } catch (Exception e) { return Integer.toHexString(covers.hashCode()); }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "image/png"; }
    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
