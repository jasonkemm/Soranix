package com.soranix.mobile;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Looper;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.media.utils.MediaConstants;
import androidx.test.core.app.ApplicationProvider;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** The car (Android Auto): its lists from the page, the page coming and going, a tap, our buttons, Up Next, collages. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class CarTest {
    static final String PKG = "com.soranix.mobile";
    Application app;
    final List<String> asked = new ArrayList<>();   // what the page was asked: "req what arg"

    @Before public void setUp() {
        app = ApplicationProvider.getApplicationContext();
        PlaybackService.session = null; PlaybackService.instance = null; PlaybackService.buttons = new JSONArray();
        PlaybackService.ensureSession(app);
        PlaybackService.clear(app);   // (nothing plays: the statics are the last test's otherwise)
        PageHost.forgetForTests();   // (no page, and none on its way, unless a test makes one)
        CarBridge.pageGone();
        idle();
    }
    @After public void tearDown() { CarBridge.pageGone(); idle(); if (PlaybackService.session != null) PlaybackService.session.release(); PlaybackService.session = null; }

    void idle() { shadowOf(Looper.getMainLooper()).idle(); }
    void later(long ms) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms)); }
    void pageHere() { CarBridge.pageReady((req, what, arg) -> asked.add(req + " " + what + " " + arg)); idle(); }
    int lastReq() { return Integer.parseInt(asked.get(asked.size() - 1).split(" ")[0]); }
    static JSONObject j(String s) { try { return new JSONObject(s); } catch (Exception e) { throw new RuntimeException(e); } }
    List<MediaItem> list(String parent) { List<MediaItem> got = new ArrayList<>(); PlaybackService.children(parent, PKG, got::addAll); return got; }

    // ---------------------------------------------------------------- the page's lists as the car's items

    @Test public void thePagesListAsItems() {
        List<MediaItem> items = CarItems.of(j("{style:'grid', items:[" +
                "{id:'item:ti:station:s9', title:'NRJ', sub:'TuneIn · station', img:'https://x/n.png'}," +
                "{id:'svc:rb', title:'Radio', sub:'Playing now', browsable:true, group:'Your services'}," +
                "{title:'no id: left out'}]}"), PKG);
        assertEquals(2, items.size());
        MediaItem a = items.get(0), b = items.get(1);
        assertEquals("item:ti:station:s9", a.getMediaId());
        assertEquals("NRJ", a.getDescription().getTitle().toString());
        assertEquals("TuneIn · station", a.getDescription().getSubtitle().toString());
        assertEquals(Uri.parse("https://x/n.png"), a.getDescription().getIconUri());
        assertTrue(a.isPlayable()); assertTrue(b.isBrowsable());
        assertEquals(MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM, a.getDescription().getExtras().getInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_SINGLE_ITEM));
        assertEquals("Your services", b.getDescription().getExtras().getString(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_GROUP_TITLE));
        assertEquals(MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                CarItems.of(j("{items:[{id:'a',title:'A'}]}"), PKG).get(0).getDescription().getExtras().getInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_SINGLE_ITEM));
        // (one item's own style: a text row among covers, e.g. A–Z, which has no picture)
        assertEquals(MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                CarItems.of(j("{style:'grid', items:[{id:'lib:az:x',title:'A–Z',browsable:true,noIcon:true,style:'list'}]}"), PKG).get(0).getDescription().getExtras().getInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_SINGLE_ITEM));
        assertTrue(CarItems.of(null, PKG).isEmpty());
        assertTrue(CarItems.of(j("{}"), PKG).isEmpty());
    }

    @Test public void coversOwnElseFourSongsAsACollageElseTheFirstElseSoranixsIcon() {
        assertEquals("https://x/own.jpg", CarItems.icon(j("{img:'https://x/own.jpg', covers:['https://a','https://b','https://c','https://d']}"), PKG).toString());
        Uri c = CarItems.icon(j("{img:'http://not-https', covers:['https://a','https://b','https://c','https://d','https://e']}"), PKG);
        assertEquals("content", c.getScheme());
        assertEquals(PKG + ".carart", c.getAuthority());
        assertEquals(Arrays.asList("https://a", "https://b", "https://c", "https://d"), c.getQueryParameters("u"));
        assertEquals("https://a", CarItems.icon(j("{covers:['https://a','http://b']}"), PKG).toString());
        assertEquals("android.resource://" + PKG + "/drawable/car_soranix", CarItems.icon(j("{}"), PKG).toString());
        Uri tile = CarItems.icon(j("{tile:{name:'Plex', color:'#E5A00D'}}"), PKG);
        assertEquals("/t", tile.getPath());
        assertEquals("Plex", tile.getQueryParameter("name"));
        assertEquals("E5A00D", tile.getQueryParameter("color"));
        assertNull("no picture at all", CarItems.of(j("{items:[{id:'tab:favs',title:'Favorites',browsable:true,noIcon:true}]}"), PKG).get(0).getDescription().getIconUri());
    }

    // ---------------------------------------------------------------- the page coming and going

    // ---------------------------------------------------------------- the app was closed: the car woke it, and its page is starting

    @Test public void aQuestionBeforeThePageIsReadyWaitsForItAndIsAnsweredThen() {
        PageHost.get(app);   // (the service made the page; it has not said carReady yet)
        final org.json.JSONObject[] got = { null }; final boolean[] done = { false };
        CarBridge.ask("list", "tab:favs", 8000, a -> { got[0] = a; done[0] = true; });
        idle();
        assertTrue("nothing to ask yet", asked.isEmpty());
        assertFalse(done[0]);
        pageHere();   // (the page loaded)
        assertEquals("asked as soon as the page is there", 1, asked.size());
        CarBridge.answer(Integer.parseInt(asked.get(0).split(" ")[0]), new org.json.JSONObject());
        idle();
        assertTrue(done[0]);
        assertNotNull(got[0]);
    }

    @Test public void aPageThatNeverComesGivesNoAnswerAfterTheWait() {
        PageHost.get(app);
        final boolean[] done = { false }; final org.json.JSONObject[] got = { new org.json.JSONObject() };
        CarBridge.ask("list", "tab:favs", 8000, a -> { got[0] = a; done[0] = true; });
        later(CarBridge.PAGE_WAIT_MS - 1);
        assertFalse("still waiting for the page", done[0]);
        later(2);
        assertTrue(done[0]);
        assertNull("no page in time: the car says to open Soranix", got[0]);
    }

    @Test public void noPageTheCarSaysToOpenSoranix() {
        List<MediaItem> root = list("root");
        assertEquals(1, root.size());
        assertTrue("the root's one tab", root.get(0).isBrowsable());
        List<MediaItem> tab = list("soranix");
        assertEquals(CarItems.OPEN, tab.get(0).getMediaId());
        assertEquals("Open Soranix on your phone", tab.get(0).getDescription().getTitle().toString());
    }

    @Test public void aListIsAskedOfThePageAndItsAnswerShown() {
        pageHere();
        List<MediaItem> got = new ArrayList<>();
        PlaybackService.children("tab:favs", PKG, got::addAll);
        assertEquals(Arrays.asList("1 list tab:favs"), asked);
        CarBridge.answer(1, j("{style:'grid', items:[{id:'item:a', title:'A'}]}"));
        idle();
        assertEquals("item:a", got.get(0).getMediaId());
    }

    @Test public void noAnswerInTimeATapToTryAgain() {
        pageHere();
        List<MediaItem> got = new ArrayList<>();
        PlaybackService.children("tab:recent", PKG, got::addAll);
        later(PlaybackService.ASK_MS - 1);
        assertTrue(got.isEmpty());
        later(1);
        assertEquals(CarItems.RETRY + "tab:recent", got.get(0).getMediaId());
        CarBridge.answer(lastReq(), j("{items:[{id:'late'}]}"));   // (a late answer: nothing more)
        idle();
        assertEquals(1, got.size());
    }

    @Test public void thePageReloadingAnswersWhatWaitedAndRefreshesTheCar() {
        pageHere();
        List<MediaItem> got = new ArrayList<>();
        PlaybackService.children("tab:favs", PKG, got::addAll);
        final int[] refreshed = { 0 };
        CarBridge.onReady = () -> refreshed[0]++;
        pageHere();   // (a service switch: the page loads again)
        assertEquals(CarItems.RETRY + "tab:favs", got.get(0).getMediaId());
        assertEquals(1, refreshed[0]);
        CarBridge.onReady = null;
    }

    @Test public void thePageGoneAnswersWhatWaited() {
        pageHere();
        final JSONObject[] got = { j("{}") };
        CarBridge.ask("list", "root", 1000, a -> got[0] = a);
        CarBridge.pageGone(); idle();
        assertNull(got[0]);
        assertFalse(CarBridge.ready());
    }

    // ---------------------------------------------------------------- a tap

    @Test public void aTapShowsLoadingAtOnceThenWhatThePageSays() {
        pageHere();
        PlaybackService.carPlay("item:ti:station:s9");
        assertEquals(PlaybackStateCompat.STATE_BUFFERING, PlaybackService.state().getState());
        assertEquals(asked.get(asked.size() - 1), lastReq() + " play item:ti:station:s9");
        CarBridge.answer(lastReq(), j("{switching:'Switching to TuneIn…'}")); idle();
        assertEquals("Switching to TuneIn…", PlaybackService.metadata().getString(android.support.v4.media.MediaMetadataCompat.METADATA_KEY_TITLE));
        // the page says what plays: "Loading" ends
        PlaybackService.update(app, "NRJ", "", "", "", true, 0, 0);
        assertEquals(PlaybackStateCompat.STATE_PLAYING, PlaybackService.state().getState());
        assertEquals("NRJ", PlaybackService.metadata().getString(android.support.v4.media.MediaMetadataCompat.METADATA_KEY_TITLE));
    }

    @Test public void aTapThatCantPlaySaysWhy() {
        pageHere();
        PlaybackService.carPlay("item:x");
        CarBridge.answer(lastReq(), j("{error:'not_set_up', message:'TuneIn is not set up here'}")); idle();
        PlaybackStateCompat st = PlaybackService.state();
        assertEquals(PlaybackStateCompat.STATE_ERROR, st.getState());
        assertEquals("TuneIn is not set up here", st.getErrorMessage().toString());
    }

    @Test public void aTapThatNeverStartsSaysToTryAgain() {
        pageHere();
        PlaybackService.carPlay("item:x");
        later(PlaybackService.START_MS);
        assertEquals("It didn't start. Try again.", PlaybackService.state().getErrorMessage().toString());
    }

    @Test public void aTapThatWasAnsweredTooLateSaysNothingIfItPlaysNow() {
        pageHere();
        PlaybackService.carPlay("item:x");                       // (the page never answers this one)
        PlaybackService.update(app, "Hello Happy", "", "", "", true, 0, 0);   // (a second tap, or the page waking up: it plays)
        later(PlaybackService.START_MS);
        assertEquals(PlaybackStateCompat.STATE_PLAYING, PlaybackService.state().getState());
        assertNull(PlaybackService.state().getErrorMessage());
        PlaybackService.update(app, "Hello Happy", "", "", "", false, 0, 0);
    }

    @Test public void aTapWithNoPageSaysToOpenSoranix() {
        PlaybackService.carPlay("item:x"); idle();
        assertEquals("Open Soranix on your phone", PlaybackService.state().getErrorMessage().toString());
    }

    @Test public void theMessagesThemselvesDoNothingOrRefresh() {
        pageHere();
        PlaybackService.carPlay(CarItems.OPEN);
        PlaybackService.carPlay(null);
        PlaybackService.carPlay(CarItems.RETRY + "tab:favs");   // (no service running: nothing to refresh)
        assertTrue(asked.isEmpty());
    }

    // ---------------------------------------------------------------- search

    @Test public void aSearchIsAskedOfThePageAndItsResultsShown() {
        pageHere();
        List<MediaItem> got = new ArrayList<>();
        PlaybackService.search("gary allan", PKG, got::addAll);
        assertEquals(lastReq() + " search gary allan", asked.get(0));
        CarBridge.answer(lastReq(), j("{style:'list', items:[{id:'song:1', title:'Smoke Rings', group:'Spotify'}, {id:'item:pd:playlist:new:R1', title:'Gary Allan', group:'Pandora'}]}"));
        idle();
        assertEquals(2, got.size());
        assertEquals("song:1", got.get(0).getMediaId());
        assertEquals("Pandora", got.get(1).getDescription().getExtras().getString(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_GROUP_TITLE));
    }

    @Test public void aSearchWithNoPageOrNoAnswerSaysSo() {
        List<MediaItem> got = new ArrayList<>();
        PlaybackService.search("x", PKG, got::addAll); idle();
        assertEquals("Open Soranix on your phone", got.get(0).getDescription().getTitle().toString());
        pageHere();
        got.clear();
        PlaybackService.search("x", PKG, got::addAll);
        later(PlaybackService.ASK_MS);
        assertEquals("Search didn't answer", got.get(0).getDescription().getTitle().toString());
    }

    @Test public void theServiceAnswersTheCarsSearch() {
        PlaybackService.session = null;
        PlaybackService s = org.robolectric.Robolectric.buildService(PlaybackService.class).create().get();
        pageHere();
        final List<MediaItem> got = new ArrayList<>();
        @SuppressWarnings("unchecked")
        androidx.media.MediaBrowserServiceCompat.Result<List<MediaItem>> r = org.mockito.Mockito.mock(androidx.media.MediaBrowserServiceCompat.Result.class);
        org.mockito.Mockito.doAnswer(i -> { got.addAll(i.getArgument(0)); return null; }).when(r).sendResult(org.mockito.ArgumentMatchers.any());
        s.onSearch("rock", null, r);
        org.mockito.Mockito.verify(r).detach();
        assertEquals(lastReq() + " search rock", asked.get(0));
        CarBridge.answer(lastReq(), j("{items:[{id:'song:9', title:'Rock'}]}")); idle();
        assertEquals("song:9", got.get(0).getMediaId());
    }

    @Test public void aSpokenSearchShowsSearchingThenWhatThePageSays() {
        pageHere();
        PlaybackService.BUTTONS.onPlayFromSearch("gary allan", null);
        assertEquals(PlaybackStateCompat.STATE_BUFFERING, PlaybackService.state().getState());
        assertEquals(lastReq() + " playSearch gary allan", asked.get(asked.size() - 1));
        CarBridge.answer(lastReq(), j("{error:'nothing_to_play', message:'Nothing found for gary allan'}")); idle();
        assertEquals("Nothing found for gary allan", PlaybackService.state().getErrorMessage().toString());
        PlaybackService.BUTTONS.onPlayFromSearch(" x ", null);
        CarBridge.answer(lastReq(), j("{switching:'Switching to Pandora…'}")); idle();
        assertEquals("Switching to Pandora…", PlaybackService.metadata().getString(android.support.v4.media.MediaMetadataCompat.METADATA_KEY_TITLE));
        PlaybackService.BUTTONS.onPlayFromSearch("y", null);
        later(PlaybackService.START_MS);
        assertEquals("It didn't start. Try again.", PlaybackService.state().getErrorMessage().toString());
    }

    @Test public void aSpokenSearchWithNoWordsJustPlaysAndWithNoPageSaysToOpenSoranix() {
        pageHere();
        PlaybackService.carPlaySearch("  ");
        PlaybackService.carPlaySearch(null);
        // (no words: the page's own play button; nothing asked)
        assertTrue(asked.toString(), asked.stream().noneMatch(a -> a.contains("playSearch")));
        CarBridge.pageGone(); idle();
        PlaybackService.carPlaySearch("gary"); idle();
        assertEquals("Open Soranix on your phone", PlaybackService.state().getErrorMessage().toString());
    }

    // ---------------------------------------------------------------- our buttons, Up Next

    @Test public void ourButtonsInOrderOnlyThoseWithAPicture() throws Exception {
        PlaybackService.buttons = new JSONArray("[{id:'thumbsUp',label:'Thumbs up',icon:'thumbsUp'},{id:'x',label:'?',icon:'nope'},{id:'favorite',label:'Add to Favorites',icon:'favorite'}]");
        List<PlaybackStateCompat.CustomAction> a = PlaybackService.state().getCustomActions();
        assertEquals(2, a.size());
        assertEquals("thumbsUp", a.get(0).getAction());
        assertEquals("Add to Favorites", a.get(1).getName().toString());
        assertEquals(R.drawable.ic_car_star, a.get(1).getIcon());
    }

    @Test public void theRadioButtonShowsStartingThenWhyItCouldntOrNothing() throws Exception {
        PlaybackService.buttons = new JSONArray("[{id:'radio',label:'Start radio',icon:'radio'}]");
        assertEquals(R.drawable.ic_car_radio, PlaybackService.state().getCustomActions().get(0).getIcon());
        pageHere();
        PlaybackService.BUTTONS.onCustomAction("radio", null);
        assertEquals(PlaybackStateCompat.STATE_BUFFERING, PlaybackService.state().getState());
        CarBridge.answer(lastReq(), j("{error:'no_radio', message:'This service has no song radio'}")); idle();
        assertEquals("This service has no song radio", PlaybackService.state().getErrorMessage().toString());
        PlaybackService.BUTTONS.onCustomAction("radio", null);
        CarBridge.answer(lastReq(), j("{}")); idle();   // (it starts: the page tells what plays; nothing to say)
        assertEquals(PlaybackStateCompat.STATE_BUFFERING, PlaybackService.state().getState());
        PlaybackService.BUTTONS.onCustomAction("radio", null);
        later(PlaybackService.START_MS);
        assertEquals("Radio didn't start. Try again.", PlaybackService.state().getErrorMessage().toString());
        CarBridge.pageGone(); idle();
        PlaybackService.BUTTONS.onCustomAction("radio", null); idle();
        assertEquals("Open Soranix on your phone", PlaybackService.state().getErrorMessage().toString());
        PlaybackService.update(app, "Song", "", "", "", true, 0, 0);   // (playing: a late timeout says nothing)
        pageHere();
        PlaybackService.BUTTONS.onCustomAction("radio", null);
        later(PlaybackService.START_MS);
        assertNull("no error over music that plays", PlaybackService.state().getErrorMessage());
        PlaybackService.update(app, "Song", "", "", "", false, 0, 0);
    }

    @Test public void aButtonAndASongInUpNextGoToThePage() {
        pageHere();
        PlaybackService.BUTTONS.onCustomAction("favorite", null);
        PlaybackService.BUTTONS.onSkipToQueueItem(7);
        idle();
        assertTrue(asked.toString(), asked.get(0).endsWith(" button favorite"));
        assertTrue(asked.toString(), asked.get(1).endsWith(" queue 7"));
    }

    @Test public void upNext() throws Exception {
        PlaybackService.queue(new JSONArray("[{id:3,title:'B',sub:'X'},{id:4,title:'C'}]"));
        List<android.support.v4.media.session.MediaSessionCompat.QueueItem> q = PlaybackService.lastQueue;
        assertEquals(2, q.size());
        assertEquals(3, q.get(0).getQueueId());
        assertEquals("B", q.get(0).getDescription().getTitle().toString());
    }

    // ---------------------------------------------------------------- the service itself

    @Test public void theServiceIsTheCarsMusicApp() {
        PlaybackService.session = null;
        PlaybackService s = org.robolectric.Robolectric.buildService(PlaybackService.class).create().get();
        assertNotNull("its session is the car's", s.getSessionToken());
        android.os.Bundle x = s.onGetRoot("com.google.android.projection.gearhead", 1, null).getExtras();
        assertEquals("root", s.onGetRoot("x", 1, null).getRootId());
        assertEquals(MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM, x.getInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_BROWSABLE));
        assertTrue("the car shows its search button", x.getBoolean(MediaConstants.BROWSER_SERVICE_EXTRAS_KEY_SEARCH_SUPPORTED));
        assertTrue((PlaybackService.state().getActions() & PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH) != 0);
        CarBridge.onReady.run();   // (the page back: the lists it had open, again; none yet)
        PlaybackService.carPlay(CarItems.RETRY + "tab:favs");   // (a retry: that list again)
    }

    // ---------------------------------------------------------------- collages

    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    @Test public void aCollageIsFourCoversTwoByTwo() {
        Bitmap red = Bitmap.createBitmap(10, 20, Bitmap.Config.ARGB_8888); red.eraseColor(Color.RED);
        Bitmap blue = Bitmap.createBitmap(30, 30, Bitmap.Config.ARGB_8888); blue.eraseColor(Color.BLUE);
        Bitmap out = CarArt.collage(Arrays.asList(red, blue, null, red));
        assertEquals(CarArt.SIZE, out.getWidth());
        assertEquals(Color.RED, out.getPixel(10, 10));
        assertEquals(Color.BLUE, out.getPixel(CarArt.SIZE - 10, 10));
        assertEquals(0xFF111111, out.getPixel(10, CarArt.SIZE - 10));   // (a cover missing: dark)
        assertEquals(Color.RED, out.getPixel(CarArt.SIZE - 10, CarArt.SIZE - 10));
    }

    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    @Test public void aServicesTileSmallIconItsNameItsColour() throws Exception {
        Bitmap icon = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888); icon.eraseColor(Color.WHITE);
        Bitmap t = CarArt.tile(icon, "Plex", CarArt.color("E5A00D"));
        assertEquals(CarArt.SIZE, t.getWidth());
        assertEquals(0xFF111111, t.getPixel(CarArt.SIZE / 2, CarArt.SIZE / 10 + 20));   // (dark above the icon)
        assertEquals(Color.WHITE, t.getPixel(CarArt.SIZE / 2, (int) (CarArt.SIZE * 0.24f) + CarArt.SIZE / 8));   // (the small icon)
        assertEquals("the icon is small (a quarter): dark beside it", 0xFF111111, t.getPixel(CarArt.SIZE / 2 - CarArt.SIZE / 4, (int) (CarArt.SIZE * 0.3f)));
        boolean named = false;
        for (int x = 0; x < CarArt.SIZE && !named; x++) for (int y = (int) (CarArt.SIZE * 0.6f); y < CarArt.SIZE * 0.74f; y++) if (t.getPixel(x, y) == CarArt.color("E5A00D")) { named = true; break; }
        assertTrue("the name, in the service's colour", named);
        assertEquals(0xFF33FF33, CarArt.color("nope"));
        CarArt p = org.robolectric.Robolectric.setupContentProvider(CarArt.class, PKG + ".carart");
        try (android.os.ParcelFileDescriptor fd = p.openFile(CarArt.tileUri(PKG, "Plex", "#E5A00D", "px"), "r")) { assertTrue(fd.getStatSize() > 0); }
        try { p.openFile(Uri.parse("content://" + PKG + ".carart/t?name=x&color=zzz"), "r"); fail("a colour only"); } catch (java.io.FileNotFoundException expected) { }
    }

    @Test public void aServicesItemsCoverGetsItsMarkInTheCorner() {
        Uri one = CarItems.icon(j("{img:'https://x/own.jpg', svc:'spotify'}"), PKG);
        assertEquals("/b", one.getPath());
        assertEquals(Arrays.asList("https://x/own.jpg"), one.getQueryParameters("u"));
        assertEquals("spotify", one.getQueryParameter("s"));
        Uri four = CarItems.icon(j("{svc:'pd', covers:['https://a','https://b','https://c','https://d']}"), PKG);
        assertEquals(4, four.getQueryParameters("u").size());
        assertEquals("a service's tile (no cover yet) is unchanged", "/t", CarItems.icon(j("{svc:'px', tile:{name:'Plex', color:'#E5A00D'}}"), PKG).getPath());
        assertEquals("no service: the cover as before", "https://x/own.jpg", CarItems.icon(j("{img:'https://x/own.jpg'}"), PKG).toString());
    }

    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    @Test public void theMarkIsDrawnOnTheCoversCornerAndOnlyGivenCoversAreFetched() throws Exception {
        Bitmap red = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888); red.eraseColor(Color.RED);
        for (String svc : new String[]{"spotify", "ytm", "pd", "sc", "px", "nd", "rb", "ti", "lf"}) {
            Bitmap out = CarArt.badged(Arrays.asList(red), svc, null);
            assertEquals(CarArt.SIZE, out.getWidth());
            assertEquals(svc + ": the cover elsewhere", Color.RED, out.getPixel(20, 20));
            assertEquals(svc + ": a white rim round the mark", Color.WHITE, out.getPixel(346, 304));
            assertNotEquals(svc + ": the mark is not the cover", Color.RED, out.getPixel(346, 338));
        }
        Bitmap sp = CarArt.badged(Arrays.asList(red), "spotify", null);
        assertEquals("Spotify's green", 0xFF1DB954, sp.getPixel(346, 316));
        Bitmap blue = Bitmap.createBitmap(10, 10, Bitmap.Config.ARGB_8888); blue.eraseColor(Color.BLUE);
        assertEquals("the service's own logo, when it has one, fills the mark", Color.BLUE, CarArt.badged(Arrays.asList(red), "pd", blue).getPixel(346, 346));
        assertFalse("not given", CarArt.allowedBadge(Arrays.asList("https://z/1"), "spotify"));
        CarArt.badgeUri(PKG, Arrays.asList("https://z/1"), "spotify");
        assertTrue(CarArt.allowedBadge(Arrays.asList("https://z/1"), "spotify"));
        assertFalse("a service key only", CarArt.allowedBadge(Arrays.asList("https://z/1"), "../x"));
        assertFalse("one or four", CarArt.allowedBadge(Arrays.asList("https://z/1", "https://z/1"), "spotify"));
        CarArt p = org.robolectric.Robolectric.setupContentProvider(CarArt.class, PKG + ".carart");
        CarArt.Fetch real = CarArt.fetch;
        CarArt.fetch = url -> red;
        try (android.os.ParcelFileDescriptor fd = p.openFile(CarArt.badgeUri(PKG, Arrays.asList("https://z/1"), "spotify"), "r")) { assertTrue(fd.getStatSize() > 0); }
        finally { CarArt.fetch = real; }
        try { p.openFile(Uri.parse("content://" + PKG + ".carart/b?u=https://evil/x&s=sp"), "r"); fail("refused"); } catch (java.io.FileNotFoundException expected) { }
    }

    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    @Test public void everyServiceWithALogoFileHasItLoadable() {
        android.content.Context cx = org.robolectric.RuntimeEnvironment.getApplication();
        for (String svc : new String[]{"pd", "ti"}) {   // (the others are drawn in their colours: the files we had were grey)
            int res = cx.getResources().getIdentifier("badge_" + svc, "drawable", cx.getPackageName());
            assertTrue(svc + ": its logo file is in the app", res != 0);
            assertNotNull(svc + ": and it reads", android.graphics.BitmapFactory.decodeResource(cx.getResources(), res));
        }
    }

    @Test public void onlyCoversTheCarWasGivenAreFetched() throws Exception {
        List<String> four = Arrays.asList("https://a/1", "https://a/2", "https://a/3", "https://a/4");
        assertFalse("not given yet", CarArt.allowed(four));
        Uri u = CarArt.uri(PKG, four);
        assertTrue(CarArt.allowed(u.getQueryParameters("u")));
        assertFalse(CarArt.allowed(Arrays.asList("https://a/1", "https://a/2", "https://a/3")));
        CarArt.uri(PKG, Arrays.asList("http://a/1", "https://a/2", "https://a/3", "https://a/4"));
        assertFalse("https only", CarArt.allowed(Arrays.asList("http://a/1", "https://a/2", "https://a/3", "https://a/4")));
        CarArt p = org.robolectric.Robolectric.setupContentProvider(CarArt.class, PKG + ".carart");
        try { p.openFile(Uri.parse("content://" + PKG + ".carart/c?u=https://evil/x"), "r"); fail("refused"); } catch (java.io.FileNotFoundException expected) { }
        CarArt.Fetch real = CarArt.fetch;
        CarArt.fetch = url -> { Bitmap b = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888); b.eraseColor(Color.GREEN); return b; };
        try (android.os.ParcelFileDescriptor fd = p.openFile(u, "r")) { assertTrue(fd.getStatSize() > 0); }
        finally { CarArt.fetch = real; }
        assertEquals("image/png", p.getType(u));
    }
}
