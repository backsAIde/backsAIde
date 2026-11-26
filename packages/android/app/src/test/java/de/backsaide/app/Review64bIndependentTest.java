package de.backsaide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Independent review 6.4b (Android side). Each test is an attack or data-loss scenario the code under review fails;
 * see REVIEW-6.4b.md at the repository root. Uses the fake server of {@link App64Test}.
 */
public class Review64bIndependentTest {
    static final String V = App64Test.V, N = App64Test.N, EP = App64Test.EP;

    private static BlockStore newStore() throws Exception {
        return new BlockStore(Files.createTempDirectory("bsa-r64b").toFile(), new BlockStoreTest.MemSealer());
    }

    /**
     * R64B-4 (I1 incomplete): POST /v2/reserve hands out a reserve key (it signs in without the second factor and resets
     * it). The page of the owner's app can still mint one through the bridge.
     */
    @Test
    public void R64B_4_theBridgeMustNotLetThePageMintAReserveKey() {
        assertFalse("POST /v2/reserve mints a reserve key (2FA bypass) and is open to the page", Net.allowed("POST", "/v2/reserve"));
        assertFalse(Net.allowed("POST", "/v2/reserve/"));
    }

    /**
     * R64B-9: the background prunes the offline copy of a vault on any 403 of its change feed. A 403 that says nothing
     * about the vault (the server now requires the second factor: mfa_setup_required, for every vault at once) wipes
     * the offline copies of all vaults.
     */
    @Test
    public void R64B_9_a403ThatIsNotAboutTheVaultMustNotWipeItsOfflineCopy() throws Exception {
        try (App64Test.Fake f = new App64Test.Fake()) {
            f.answer = p -> new App64Test.Answer("403 Forbidden", "{\"error\":\"mfa_setup_required\"}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.put("cursor:" + V, "3");
            store.put("vault:" + V, "{\"rev\":3,\"notes\":[{\"path\":\"A.md\",\"content\":\"offline lesbar\"}]}");
            store.put("y:" + V + ":" + N, "doc");
            sync.background(true);
            assertNotNull("offline copy wiped because the person must set up 2FA", store.get("vault:" + V));
            assertNotNull(store.get("y:" + V + ":" + N));
        }
    }

    /**
     * R64B-10 (M2 "stop background retries"): an outbox the server answers with 409 (another document) is neither parked
     * nor dropped, so the background sends the whole outbox again in every cycle, forever.
     */
    @Test
    public void R64B_10_theBackgroundMustNotResendAnOutboxThatGot409EveryCycle() throws Exception {
        try (App64Test.Fake f = new App64Test.Fake()) {
            f.answer = p -> new App64Test.Answer("409 Conflict", "{\"error\":\"epoch\",\"m\":[]}");
            BlockStore store = newStore();
            BlockSync sync = new BlockSync(f.net(), store);
            store.append("out:" + V + ":" + N, "AAEB");
            store.put("ep:" + V + ":" + N, EP);
            store.put("s1:" + V + ":" + N, "AAA=");
            for (int i = 0; i < 3; i++) sync.background(false);
            assertEquals(1, store.size("out:" + V + ":" + N));
            assertTrue("the outbox was sent " + f.count("/sync") + " times", f.count("/sync") <= 1);
        }
    }

    /**
     * R64B-11 (I2 downgrade): the AAD fallback is permanent. A config blob sealed without AAD (cfg2.bin as 6.3 wrote it,
     * e.g. from a backup of the app folder) placed as operator2.bin still opens, so the "operator" op hands the key and
     * device secret to the page, exactly the swap I2 was meant to stop.
     */
    @Test
    public void R64B_11_aBlobWithoutAadMustNotOpenAsTheOperatorFileAfterTheMigration() throws Exception {
        File dir = Files.createTempDirectory("bsa-r64b-ls").toFile();
        BlockStoreTest.MemSealer s = new BlockStoreTest.MemSealer(), d = new BlockStoreTest.MemSealer();
        String old = new JSONObject().put("server", "https://example.org").put("token", "SECRET-KEY").put("dev", "ab".repeat(16)).put("pin", "").put("secret", "DEV-SECRET").toString();
        byte[] oldCfg = s.seal(old.getBytes(StandardCharsets.UTF_8), null);
        BlockStore.writeFile(new File(dir, "cfg2.bin"), oldCfg);
        LocalStore ls = new LocalStore(dir, s, d);
        assertEquals("SECRET-KEY", ls.config().token); // migrated to AAD now
        ls.setOperator("{\"name\":\"Betreiber\"}");
        // The old (pre-migration) cfg blob is put in place of the operator file.
        BlockStore.writeFile(new File(dir, "operator2.bin"), oldCfg);
        String seenByPage = ls.operator();
        assertFalse("the page reads the key through the operator op: " + seenByPage, seenByPage.contains("SECRET-KEY"));
    }

    /** Sanity: the fake server of App64Test is reachable from this class (no finding). */
    @Test
    public void fakeServerWorks() throws Exception {
        try (App64Test.Fake f = new App64Test.Fake()) {
            BlockSync sync = new BlockSync(f.net(), newStore());
            assertEquals(200, sync.round(V, N, EP, Collections.emptyList()).code);
        }
    }
}
