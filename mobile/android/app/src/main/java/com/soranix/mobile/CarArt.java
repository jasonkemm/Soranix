package com.soranix.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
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
 * None known yet: a dark tile, a small Soranix icon and the service's name in its colour
 * (content://<app>.carart/t?name=Plex&color=E5A00D; drawn here, nothing fetched).
 * Only covers the page gave the car are fetched (CarItems asked for them), https only; each
 * collage is made once and kept in the app's cache.
 */
public class CarArt extends ContentProvider {
    static final int SIZE = 400;
    /** Change when the marks are drawn differently: the kept pictures are then made again. */
    static final String BADGE_LOOK = "6-tiles";
    private static final Set<String> allowed = Collections.newSetFromMap(new ConcurrentHashMap<>());

    static Uri uri(String pkg, List<String> covers) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(pkg + ".carart").path("c");
        for (String c : covers) { allowed.add(c); b.appendQueryParameter("u", c); }
        return b.build();
    }

    static Uri tileUri(String pkg, String name, String color, String svc) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(pkg + ".carart").path("t")
                .appendQueryParameter("name", name).appendQueryParameter("color", color.replace("#", "")).appendQueryParameter("v", BADGE_LOOK);
        if (svc != null && !svc.isEmpty()) b.appendQueryParameter("s", svc);
        return b.build();
    }

    /** A cover with its service's mark in the corner (one cover, or four as a collage): content://<app>.carart/b?u=..&s=sp */
    static Uri badgeUri(String pkg, List<String> covers, String svc) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(pkg + ".carart").path("b").appendQueryParameter("s", svc).appendQueryParameter("v", BADGE_LOOK);   // (v: a new look is a new address: the car keeps pictures by address)
        for (String c : covers) { allowed.add(c); b.appendQueryParameter("u", c); }
        return b.build();
    }

    static boolean allowedBadge(List<String> covers, String svc) {
        if ((covers.size() != 1 && covers.size() != 4) || svc == null || !svc.matches("[a-z]{2,10}")) return false;
        for (String c : covers) if (!c.startsWith("https://") || !allowed.contains(c)) return false;
        return true;
    }

    /** The cover(s) at SIZE, one or four, with the service's mark in the bottom right corner. */
    static Bitmap badged(List<Bitmap> parts, String svc, Bitmap logo) {
        Bitmap out;
        if (parts.size() == 1 && parts.get(0) != null) {
            Bitmap p = parts.get(0);
            out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
            int side = Math.min(p.getWidth(), p.getHeight());
            new Canvas(out).drawBitmap(p, new Rect((p.getWidth() - side) / 2, (p.getHeight() - side) / 2, (p.getWidth() + side) / 2, (p.getHeight() + side) / 2), new Rect(0, 0, SIZE, SIZE), null);
        } else out = collage(parts);
        drawBadge(new Canvas(out), svc, logo);
        return out;
    }

    // (the services' own colours; a simple drawing of each one's mark, white or dark on its colour)
    private static int serviceColor(String svc) {
        switch (svc) {
            case "spotify": case "sp": return 0xFF1DB954;
            case "ytm": return 0xFFFF0033;
            case "pd": return 0xFF3668FF;
            case "sc": return 0xFFFF5500;
            case "px": return 0xFFE5A00D;
            case "nd": return 0xFFB07CFF;
            case "rb": return 0xFF2EE6A8;
            case "ti": return 0xFF14D8CC;
            default: return 0xFF4CC9F0;
        }
    }

    /** The service's own logo (a picture of the app's, if it has one) round in the corner; else a simple drawing of its mark. */
    static void drawBadge(Canvas c, String svc, Bitmap logo) {
        float d = SIZE * 0.2f, m = SIZE * 0.035f;
        drawMark(c, svc, logo, SIZE - m - d / 2, SIZE - m - d / 2, d);   // (bottom right: where Android Auto puts its own mark on a cover)
    }

    /** The mark, d across, its centre at cx, cy. */
    static void drawMark(Canvas c, String svc, Bitmap logo, float cx, float cy, float d) {
        float u = d;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(0xFFFFFFFF); c.drawCircle(cx, cy, d / 2 + d * 0.06f, p);   // (a white rim: seen on any cover)
        p.setColor(serviceColor(svc)); c.drawCircle(cx, cy, d / 2, p);
        if (logo != null) {
            c.save();
            Path round = new Path(); round.addCircle(cx, cy, d / 2, Path.Direction.CW); c.clipPath(round);
            c.drawBitmap(logo, null, new RectF(cx - d / 2, cy - d / 2, cx + d / 2, cy + d / 2), new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG));
            c.restore();
            return;
        }
        float x0 = cx - d / 2, y0 = cy - d / 2;
        Paint w = new Paint(Paint.ANTI_ALIAS_FLAG); w.setColor(0xFFFFFFFF);
        Paint k = new Paint(Paint.ANTI_ALIAS_FLAG); k.setColor(0xFF111111);
        w.setStyle(Paint.Style.STROKE); k.setStyle(Paint.Style.STROKE); w.setStrokeCap(Paint.Cap.ROUND); k.setStrokeCap(Paint.Cap.ROUND);
        switch (svc) {
            case "spotify": case "sp": {   // three arcs
                float[] y = {0.34f, 0.50f, 0.65f}, wd = {0.085f, 0.07f, 0.055f}, half = {0.30f, 0.25f, 0.20f};
                for (int i = 0; i < 3; i++) {
                    k.setStrokeWidth(wd[i] * u);
                    Path a = new Path(); a.moveTo(x0 + (0.5f - half[i]) * u, y0 + (y[i] + 0.03f) * u);
                    a.quadTo(x0 + 0.5f * u, y0 + (y[i] - 0.07f) * u, x0 + (0.5f + half[i]) * u, y0 + (y[i] + 0.03f) * u);
                    c.drawPath(a, k);
                }
                break;
            }
            case "ytm": {   // a ring with a triangle
                w.setStrokeWidth(0.07f * u); c.drawCircle(cx, cy, 0.30f * u, w);
                w.setStyle(Paint.Style.FILL);
                Path t = new Path(); t.moveTo(x0 + 0.42f * u, y0 + 0.36f * u); t.lineTo(x0 + 0.42f * u, y0 + 0.64f * u); t.lineTo(x0 + 0.66f * u, y0 + 0.5f * u); t.close();
                c.drawPath(t, w);
                break;
            }
            case "sc": {   // a cloud
                w.setStyle(Paint.Style.FILL);
                c.drawCircle(x0 + 0.36f * u, y0 + 0.60f * u, 0.12f * u, w); c.drawCircle(x0 + 0.54f * u, y0 + 0.50f * u, 0.16f * u, w); c.drawCircle(x0 + 0.68f * u, y0 + 0.60f * u, 0.11f * u, w);
                c.drawRect(x0 + 0.30f * u, y0 + 0.58f * u, x0 + 0.72f * u, y0 + 0.71f * u, w);
                break;
            }
            case "px": {   // Plex's chevron
                k.setStyle(Paint.Style.FILL);
                Path a = new Path(); a.moveTo(x0 + 0.34f * u, y0 + 0.24f * u); a.lineTo(x0 + 0.50f * u, y0 + 0.24f * u); a.lineTo(x0 + 0.70f * u, y0 + 0.5f * u); a.lineTo(x0 + 0.50f * u, y0 + 0.76f * u); a.lineTo(x0 + 0.34f * u, y0 + 0.76f * u); a.lineTo(x0 + 0.54f * u, y0 + 0.5f * u); a.close();
                c.drawPath(a, k);
                break;
            }
            case "rb": {   // a dot with two waves each side
                k.setStrokeWidth(0.06f * u);
                k.setStyle(Paint.Style.FILL); c.drawCircle(cx, cy, 0.07f * u, k); k.setStyle(Paint.Style.STROKE);
                for (float r : new float[]{0.17f, 0.29f}) {
                    c.drawArc(new RectF(cx - r * u, cy - r * u, cx + r * u, cy + r * u), -40, 80, false, k);
                    c.drawArc(new RectF(cx - r * u, cy - r * u, cx + r * u, cy + r * u), 140, 80, false, k);
                }
                break;
            }
            default: {   // Pandora's P, Navidrome's N, TuneIn's T, the rest: their first letter
                String letter = svc.equals("pd") ? "P" : svc.equals("nd") ? "N" : svc.equals("ti") ? "T" : "♪";
                Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
                t.setColor(svc.equals("ti") ? 0xFF111111 : 0xFFFFFFFF); t.setTextAlign(Paint.Align.CENTER);
                t.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.SANS_SERIF, android.graphics.Typeface.BOLD));
                t.setTextSize(0.66f * u);
                c.drawText(letter, cx, cy - (t.ascent() + t.descent()) / 2, t);
            }
        }
    }

    /** The tile: dark, a small Soranix icon above the service's name, both in the service's colour. */
    static Bitmap tile(Bitmap icon, String name, int color) { return tile(icon, name, color, null, null); }

    /** With a service: its own mark, large, instead of the small Soranix icon. */
    static Bitmap tile(Bitmap icon, String name, int color, String svc, Bitmap logo) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        c.drawColor(0xFF111111);
        android.graphics.Paint frame = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        frame.setStyle(android.graphics.Paint.Style.STROKE); frame.setStrokeWidth(SIZE / 50f); frame.setColor(color);
        c.drawRoundRect(SIZE * 0.04f, SIZE * 0.04f, SIZE * 0.96f, SIZE * 0.96f, SIZE * 0.06f, SIZE * 0.06f, frame);
        int s = SIZE / 4;   // (small: a quarter of the tile)
        if (svc != null) drawMark(c, svc, logo, SIZE / 2f, SIZE * 0.36f, SIZE * 0.34f);
        else if (icon != null) c.drawBitmap(icon, null, new Rect((SIZE - s) / 2, (int) (SIZE * 0.24f), (SIZE + s) / 2, (int) (SIZE * 0.24f) + s), null);
        android.graphics.Paint text = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        text.setColor(color); text.setTextAlign(android.graphics.Paint.Align.CENTER);
        text.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.SANS_SERIF, android.graphics.Typeface.BOLD));
        text.setTextSize(SIZE / 9f);
        while (text.measureText(name) > SIZE * 0.84f && text.getTextSize() > 10) text.setTextSize(text.getTextSize() - 2);
        c.drawText(name, SIZE / 2f, SIZE * 0.72f, text);
        return out;
    }

    static int color(String hex) {
        try { return 0xFF000000 | Integer.parseInt(hex.replace("#", ""), 16); } catch (Exception e) { return 0xFF33FF33; }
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
        if ("/t".equals(uri.getPath())) {
            String name = String.valueOf(uri.getQueryParameter("name")), color = String.valueOf(uri.getQueryParameter("color"));
            if (name.length() > 40 || !color.matches("[0-9A-Fa-f]{6}")) throw new FileNotFoundException("not a tile");
            String svc = uri.getQueryParameter("s");
            if (svc != null && !svc.matches("[a-z]{2,10}")) svc = null;
            File f = new File(getContext().getCacheDir(), "cartile-" + hash(java.util.Arrays.asList(name, color, String.valueOf(svc), BADGE_LOOK)) + ".png");
            if (!f.exists()) {
                Bitmap icon = BitmapFactory.decodeResource(getContext().getResources(), R.drawable.car_soranix);
                int res = svc == null ? 0 : getContext().getResources().getIdentifier("badge_" + svc, "drawable", getContext().getPackageName());
                Bitmap logo = res == 0 ? null : BitmapFactory.decodeResource(getContext().getResources(), res);
                try (FileOutputStream out = new FileOutputStream(f)) { tile(icon, name, color(color), svc, logo).compress(Bitmap.CompressFormat.PNG, 90, out); }
                catch (Exception e) { throw new FileNotFoundException("could not draw the tile"); }
            }
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        if ("/b".equals(uri.getPath())) {
            List<String> covers = uri.getQueryParameters("u"); String svc = uri.getQueryParameter("s");
            if (!allowedBadge(covers, svc)) throw new FileNotFoundException("not a cover the car was given");
            File f = new File(getContext().getCacheDir(), "carbadge-" + hash(java.util.Arrays.asList(String.join("\n", covers), svc, BADGE_LOOK)) + ".png");   // (a new look: a new file)
            if (!f.exists()) {
                java.util.ArrayList<Bitmap> parts = new java.util.ArrayList<>();
                for (String u : covers) parts.add(fetch.get(u));
                int res = getContext().getResources().getIdentifier("badge_" + svc, "drawable", getContext().getPackageName());
                Bitmap logo = res == 0 ? null : BitmapFactory.decodeResource(getContext().getResources(), res);
                try (FileOutputStream out = new FileOutputStream(f)) { badged(parts, svc, logo).compress(Bitmap.CompressFormat.PNG, 90, out); }
                catch (Exception e) { throw new FileNotFoundException("could not draw the cover"); }
            }
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }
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
