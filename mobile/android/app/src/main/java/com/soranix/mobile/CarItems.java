package com.soranix.mobile;

import android.net.Uri;
import android.os.Bundle;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.MediaDescriptionCompat;

import androidx.media.utils.MediaConstants;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The car's lists (Android Auto): the page answers what's in a list (android-auto.js: titles in
 * your language, covers), this turns it into Android Auto's items. An answer:
 * { style: "grid" | "list", items: [{ id, title, sub, img, covers, browsable, group, style }] }
 * (an item's own style: a text row among covers, e.g. A–Z, which has no picture).
 * A cover is a web address (Android Auto loads https), four songs' covers a collage (CarArt),
 * none: Soranix's icon; noIcon: no picture at all (a tab, a service: text only).
 */
final class CarItems {
    static final String OPEN = "open", RETRY = "retry:";

    static List<MediaItem> of(JSONObject answer, String pkg) {
        List<MediaItem> out = new ArrayList<>();
        JSONArray items = answer == null ? null : answer.optJSONArray("items");
        if (items == null) return out;
        boolean grid = "grid".equals(answer.optString("style"));
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null || it.optString("id").isEmpty()) continue;
            Bundle x = new Bundle();
            boolean asGrid = it.has("style") ? "grid".equals(it.optString("style")) : grid;
            x.putInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_SINGLE_ITEM, asGrid
                    ? MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM : MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
            if (!it.optString("group").isEmpty()) x.putString(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_GROUP_TITLE, it.optString("group"));
            MediaDescriptionCompat.Builder d = new MediaDescriptionCompat.Builder()
                    .setMediaId(it.optString("id")).setTitle(it.optString("title")).setSubtitle(it.optString("sub")).setExtras(x);
            Uri icon = it.optBoolean("noIcon") ? null : icon(it, pkg);
            if (icon != null) d.setIconUri(icon);
            out.add(new MediaItem(d.build(), it.optBoolean("browsable") ? MediaItem.FLAG_BROWSABLE : MediaItem.FLAG_PLAYABLE));
        }
        return out;
    }

    /** The cover: its own (https), its songs' four as a collage, the first of fewer; or Soranix's icon. */
    static Uri icon(JSONObject it, String pkg) {
        String img = it.optString("img"), svc = it.optString("svc");   // (svc: the service's mark goes in the cover's corner, not its name in the text)
        if (img.startsWith("https://")) return svc.isEmpty() ? Uri.parse(img) : CarArt.badgeUri(pkg, Collections.singletonList(img), svc);
        JSONArray c = it.optJSONArray("covers");
        List<String> covers = new ArrayList<>();
        if (c != null) for (int i = 0; i < c.length(); i++) if (c.optString(i).startsWith("https://")) covers.add(c.optString(i));
        if (covers.size() >= 4) return svc.isEmpty() ? CarArt.uri(pkg, covers.subList(0, 4)) : CarArt.badgeUri(pkg, covers.subList(0, 4), svc);
        if (!covers.isEmpty()) return svc.isEmpty() ? Uri.parse(covers.get(0)) : CarArt.badgeUri(pkg, covers.subList(0, 1), svc);
        JSONObject tile = it.optJSONObject("tile");   // (none known yet: the service's name on a tile)
        if (tile != null && !tile.optString("name").isEmpty()) return CarArt.tileUri(pkg, tile.optString("name"), tile.optString("color", "33FF33"), svc);
        return Uri.parse("android.resource://" + pkg + "/drawable/car_soranix");   // (not the launcher icon: Android Auto can't draw an adaptive one)
    }

    /** A line of text where the list would be: what to do ("open Soranix on your phone"), or a retry. */
    static MediaItem message(String id, String title, String sub) {
        return new MediaItem(new MediaDescriptionCompat.Builder().setMediaId(id).setTitle(title).setSubtitle(sub).build(), MediaItem.FLAG_PLAYABLE);
    }
}
