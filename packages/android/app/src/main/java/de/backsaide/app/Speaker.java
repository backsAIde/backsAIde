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
        // 9.1.10: the engine the person set on the phone (Settings, Text-to-speech). 9.1.8 forced Google's engine when
        // installed; that passed over better engines the person installed on purpose (e.g. Piper voices via VoxSherpa
        // or SherpaTTS), and on the owner's phone Google already was the default, so it gained nothing.
        tts = new TextToSpeech(c.getApplicationContext(), this);
    }

    /**
     * 9.1.11 (owner, 12.12.: "VoxSherpa is installed with a German model, the choice does not work"): engines name the
     * language in two letters ("de") or three ("deu", "ger"); both mean the same language.
     */
    static boolean sameLanguage(java.util.Locale l, String lang) {
        String have = l.getLanguage().toLowerCase(java.util.Locale.ROOT);
        if (have.equals(lang)) return true;
        try {
            String want3 = new java.util.Locale(lang).getISO3Language();
            return have.equals(want3) || have.equals("ger") && want3.equals("deu") || l.getISO3Language().equals(want3);
        } catch (java.util.MissingResourceException e) {
            return false;
        }
    }

    /** 9.1.8: a voice name the page may send: letters, digits and the separators engines use. */
    static boolean voiceNameOk(String name) {
        // 9.1.11: also spaces and round brackets ("Thorsten (medium)"), still no markup or control characters.
        return name != null && name.matches("[A-Za-z0-9_#.\\- ()]{1,100}");
    }

    /** 9.1.11: the engine's default voice when it speaks the language (and is offline, unless online is allowed). */
    private Voice defaultVoice(String lang, boolean online) {
        try {
            Voice d = tts.getDefaultVoice();
            if (d == null || d.getLocale() == null || !sameLanguage(d.getLocale(), lang)) return null;
            return online || !d.isNetworkConnectionRequired() ? d : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * 9.1.8: the usable voices for the language, best first: name, country, quality, "1" for an online voice. 9.1.9:
     * online voices only when the person allowed them (the text then goes to the engine's maker, e.g. Google).
     */
    synchronized List<String[]> voices(String lang, boolean online) {
        List<String[]> out = new ArrayList<>();
        try {
            if (!ready.await(5, TimeUnit.SECONDS) || !ok) return out;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return out;
        }
        List<Voice> list = usableVoices(lang, online);
        list.sort((a, b) -> rank(b) - rank(a));
        for (Voice v : list) {
            if (!voiceNameOk(v.getName())) continue;
            out.add(new String[] { v.getName(), v.getLocale().getCountry(), String.valueOf(v.getQuality()), v.isNetworkConnectionRequired() ? "1" : "0" });
        }
        return out;
    }

    /** 9.1.9: online voices first (they sound far better), then by the engine's quality. */
    private static int rank(Voice v) {
        return (v.isNetworkConnectionRequired() ? 10_000 : 0) + v.getQuality();
    }

    @Override public void onInit(int status) {
        ok = status == TextToSpeech.SUCCESS;
        ready.countDown();
    }

    /**
     * Called off the main thread (the bridge's queue); waits for the engine at most 5 seconds. 9.1.8: with the voice the person chose (by name); an unknown voice falls back to the best one. 9.1.9: online
     * voices only with {@code online} (the person's switch); without it the text never leaves the phone.
     */
    synchronized int speak(String text, String lang, String voice, boolean online) {
        long asked = stops;
        try {
            if (!ready.await(5, TimeUnit.SECONDS) || !ok) return UNAVAILABLE;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return UNAVAILABLE;
        }
        // Review 7.1 (finding 3): a stop while the engine was starting wins.
        if (stops != asked) return OK;
        Voice v = null;
        List<Voice> usable = usableVoices(lang, online);
        if (voiceNameOk(voice)) for (Voice c : usable) if (c.getName().equals(voice)) v = c;
        // 9.1.11 (owner, 12.12.: "I want the voice chosen now" = Google's "Stimme III"): automatic means the voice the
        // person set in the phone's speech engine; only without one the best listed voice.
        if (v == null) v = defaultVoice(lang, online);
        if (v == null) for (Voice c : usable) if (v == null || rank(c) > rank(v)) v = c;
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

    /**
     * 9.1.8: the installed voices for the language that need no network (the text stays on the phone); 9.1.9: with
     * {@code online} also the engine's network voices.
     */
    private List<Voice> usableVoices(String lang, boolean online) {
        List<Voice> out = new ArrayList<>();
        Set<Voice> all;
        try {
            all = tts.getVoices();
        } catch (RuntimeException e) {
            return out;
        }
        if (all == null) return out;
        for (Voice v : all) {
            if (v.getLocale() == null || !sameLanguage(v.getLocale(), lang)) continue;
            if (v.isNetworkConnectionRequired() && !online) continue;
            Set<String> f = v.getFeatures();
            // An offline voice must be downloaded; a network voice needs no files on the phone.
            if (!v.isNetworkConnectionRequired() && f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            out.add(v);
        }
        return out;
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
