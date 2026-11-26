package de.backsaide.app;

import android.content.Context;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 7.1: reads a note aloud with Android's text-to-speech, only with a voice that is installed and needs no network:
 * the text stays on the phone. The web view of the app has no working speech output of its own.
 */
final class Speaker implements TextToSpeech.OnInitListener {
    static final int OK = 200, NO_VOICE = 404, UNAVAILABLE = 503;
    private static final int PIECE = 3000;

    private final TextToSpeech tts;
    private final CountDownLatch ready = new CountDownLatch(1);
    private volatile boolean ok;

    Speaker(Context c) {
        tts = new TextToSpeech(c.getApplicationContext(), this);
    }

    @Override public void onInit(int status) {
        ok = status == TextToSpeech.SUCCESS;
        ready.countDown();
    }

    /** Called off the main thread (the bridge's queue); waits for the engine at most 5 seconds. */
    synchronized int speak(String text, String lang) {
        long asked = stops;
        try {
            if (!ready.await(5, TimeUnit.SECONDS) || !ok) return UNAVAILABLE;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return UNAVAILABLE;
        }
        // Review 7.1 (finding 3): a stop while the engine was starting wins.
        if (stops != asked) return OK;
        Voice v = offlineVoice(lang);
        if (v == null) return NO_VOICE;
        tts.stop();
        if (tts.setVoice(v) != TextToSpeech.SUCCESS) return NO_VOICE;
        List<String> parts = pieces(text);
        for (int i = 0; i < parts.size(); i++) {
            tts.speak(parts.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "bsa-" + i);
        }
        return OK;
    }

    /** Counts stops; never waits for the lock that {@link #speak} holds while the engine starts. */
    private volatile long stops;

    void stop() {
        stops++;
        if (ok) tts.stop();
    }

    void shutdown() {
        tts.shutdown();
    }

    /** An installed voice for the language that needs no network, the best quality first. */
    private Voice offlineVoice(String lang) {
        Set<Voice> all;
        try {
            all = tts.getVoices();
        } catch (RuntimeException e) {
            return null;
        }
        if (all == null) return null;
        Voice best = null;
        for (Voice v : all) {
            if (v.getLocale() == null || !lang.equals(v.getLocale().getLanguage())) continue;
            if (v.isNetworkConnectionRequired()) continue;
            Set<String> f = v.getFeatures();
            if (f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            if (best == null || v.getQuality() > best.getQuality()) best = v;
        }
        return best;
    }

    /** Pieces the engine accepts, cut after a sentence or a space where possible. */
    static List<String> pieces(String text) {
        List<String> out = new ArrayList<>();
        String rest = text.trim();
        while (rest.length() > PIECE) {
            String part = rest.substring(0, PIECE);
            int cut = Math.max(Math.max(part.lastIndexOf(". "), part.lastIndexOf("\n")), Math.max(part.lastIndexOf("! "), part.lastIndexOf("? ")));
            if (cut <= 0) cut = part.lastIndexOf(' ');
            if (cut <= 0) cut = PIECE - 1;
            if (Character.isHighSurrogate(rest.charAt(cut))) cut--;
            out.add(rest.substring(0, cut + 1).trim());
            rest = rest.substring(cut + 1).trim();
        }
        if (!rest.isEmpty()) out.add(rest);
        return out;
    }
}
