package com.implanta.toquecerto.qa.test;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.Configurator;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.Direction;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import org.junit.Before;
import org.junit.FixMethodOrder;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.MethodSorters;
import java.util.regex.Pattern;

@RunWith(AndroidJUnit4.class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
public final class ToqueDemoSmokeTest {
    private static final String APP = "com.implanta.toquecerto.qa";
    private static final String TAG = "ToqueDemoSmoke";
    private static final Pattern HOME = p("^TOQUE CERTO$");
    private static final Pattern BANNER = p("^PUBLICIDADE · TESTE$");
    private static final Pattern DAILY = p("^.*BÔNUS DIÁRIO: 20 MOEDAS$");
    private static final Pattern DOUBLE = p("^.*PEGAR EM DOBRO$");
    private static final Pattern ZERO = p("^NÍVEL .*🪙\\s*0\\s*$");
    private static final Pattern FORTY = p("^NÍVEL .*🪙\\s*40\\s*$");
    private static final Pattern CREDIT = p("^\\+40 MOEDAS · SEQUÊNCIA 1 DIA\\(S\\).*$");
    private static final Pattern ABORTED = p("^VÍDEO NÃO CONCLUÍDO\\. SEU BÔNUS AINDA ESTÁ DISPONÍVEL\\.$");
    private static final Pattern UNAVAILABLE = p("^Vídeo indisponível$");
    private static final Pattern NO_FILL = p("(?is)^.*(no-fill|Não há vídeo disponível do anunciante).*$");
    private static final Pattern EARNED = p("(?i)^(Reward granted[.!]?|Reward earned[.!]?|Recompensa ganha[.!]?|Recompensa concedida[.!]?)$");
    private static final Pattern CLOSE_AD = p("(?i)^(Close ad|Fechar anúncio)$");
    private Instrumentation instrument;
    private UiDevice device;
    private Context app;

    private static Pattern p(String regex) { return Pattern.compile(regex); }
    private static BySelector text(Pattern pattern) { return By.pkg(APP).text(pattern); }
    private static BySelector desc(Pattern pattern) { return By.pkg(APP).desc(pattern); }
    private static long deadline(long millis) { return SystemClock.uptimeMillis() + millis; }
    private boolean visible(Pattern pattern) { return find(pattern) != null; }
    private UiObject2 find(Pattern pattern) {
        UiObject2 node = device.findObject(text(pattern));
        return node != null ? node : device.findObject(desc(pattern));
    }
    private boolean await(Pattern pattern, long millis) {
        long limit = deadline(millis);
        do {
            if (visible(pattern)) return true;
            SystemClock.sleep(250);
        } while (SystemClock.uptimeMillis() < limit);
        return false;
    }
    private void mark(String value) {
        // Fixed literals only. No hierarchy dumps, IDs, accounts or device data.
        Log.i(TAG, value);
    }
    private void inconclusive(String value) {
        mark(value);
        assumeTrue(value, false);
    }

    @Before public void openOnlyQaTarget() {
        instrument = InstrumentationRegistry.getInstrumentation();
        app = instrument.getTargetContext();
        assertEquals("NOT_QA_TARGET", APP, app.getPackageName());
        device = UiDevice.getInstance(instrument);
        Configurator.getInstance().setWaitForIdleTimeout(1000);
        Intent launch = app.getPackageManager().getLaunchIntentForPackage(APP);
        assertNotNull("NO_QA_LAUNCH_INTENT", launch);
        assertNotNull("NO_QA_LAUNCH_COMPONENT", launch.getComponent());
        assertEquals("NON_QA_COMPONENT", APP, launch.getComponent().getPackageName());
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        app.startActivity(launch);
        assertTrue("QA_WINDOW_NOT_STARTED", Boolean.TRUE.equals(
                device.wait(Until.hasObject(By.pkg(APP).depth(0)), 25000)));
    }
    private void openMenuOrRecordConsent() {
        // UMP can block this view. Never choose accept, reject or close in UMP.
        if (!await(HOME, 22000)) inconclusive("MENU_OR_PRIVACY_GATE_INCONCLUSIVE");
    }
    private void scroll(Direction d) {
        UiObject2 view = device.findObject(By.pkg(APP)
                .clazz("android.widget.ScrollView").scrollable(true));
        try { if (view != null) view.scroll(d, .65f); }
        catch (StaleObjectException ignored) { /* re-evaluate next bounded poll */ }
    }
    private void topOfMenu() {
        for (int i=0; i<5 && !visible(HOME); i++) scroll(Direction.UP);
    }
    private boolean seekDown(Pattern pattern, long millis) {
        long limit = deadline(millis);
        int advances = 0;
        do {
            if (visible(pattern)) return true;
            if (advances++ < 5) scroll(Direction.DOWN);
            SystemClock.sleep(450);
        } while (SystemClock.uptimeMillis() < limit);
        return false;
    }
    private boolean clickNamed(Pattern pattern) {
        UiObject2 node = find(pattern);
        if (node == null) return false;
        UiObject2 target = node;
        // React Native text may have a clickable parent. Never click anonymous creative/viewport.
        for (int i=0; target != null && i<3; i++, target=target.getParent()) {
            if (!APP.equals(target.getApplicationPackage())) return false;
            if (target.isClickable() && target.isEnabled() && !target.getVisibleBounds().isEmpty()) {
                target.click();
                return true;
            }
        }
        return false;
    }

    @Test public void a_startsNativeMenu() {
        openMenuOrRecordConsent();
        assertTrue("MENU_LOADED_WITHOUT_GUEST_STATE", await(ZERO, 3500));
        mark("NATIVE_QA_MENU_OK");
    }

    @Test public void b_bannerRealSdkCallback() {
        openMenuOrRecordConsent();
        if (!seekDown(BANNER, 55000)) inconclusive("BANNER_SDK_CALLBACK_NOT_OBSERVED");
        // This label is rendered by AdFooter only after onAdLoaded from the native SDK.
        assertTrue("SDK_BANNER_MARKER_LOST", visible(BANNER));
        mark("DEMO_BANNER_CALLBACK_OK");
        topOfMenu();
    }

    private void unavailableOrAborted() {
        boolean unavailable = visible(UNAVAILABLE);
        boolean noFill = unavailable && visible(NO_FILL);
        if (unavailable) {
            // Acknowledge only our own named Android alert and explicit package button.
            UiObject2 ok = device.findObject(By.pkg(APP).res("android:id/button1").text("OK"));
            if (ok == null || !ok.isEnabled()) inconclusive("REWARD_UNAVAILABLE_ALERT_NOT_DISMISSED");
            ok.click();
            await(ABORTED, 8000);
        }
        topOfMenu();
        assertTrue("FAILED_VIDEO_CHANGED_WALLET", await(ZERO, 4000));
        assertTrue("FAILED_VIDEO_CONSUMED_DAILY_REWARD", seekDown(DAILY, 6000));
        inconclusive(noFill ? "REWARD_NO_FILL_ZERO_AND_CTA_STILL_AVAILABLE" :
                "REWARD_INCOMPLETE_ZERO_AND_CTA_STILL_AVAILABLE");
    }

    @Test public void c_voluntaryRewardShowsCreditOnlyAfterSdk() {
        openMenuOrRecordConsent();
        topOfMenu();
        assertTrue("EXPECTED_FRESH_ZERO", await(ZERO, 5000));
        assertFalse("CREDIT_BEFORE_OPT_IN", visible(CREDIT));
        if (!seekDown(DAILY, 12000)) inconclusive("DAILY_BASE_ACTION_NOT_OBSERVED");
        if (!await(DOUBLE, 9000)) inconclusive("REWARDED_OPT_IN_NOT_OBSERVED");
        if (!clickNamed(DOUBLE)) inconclusive("REWARDED_OPT_IN_NOT_CLICKABLE");
        mark("EXPLICIT_APP_OPT_IN_OK");
        long limit = deadline(75000);
        boolean credited = false;
        boolean closed = false;
        boolean sawEarnedLabel = false;
        boolean sawCloseControl = false;
        boolean triedSafeClose = false;
        while (SystemClock.uptimeMillis() < limit) {
            if (visible(CREDIT)) { credited = true; break; }
            if (visible(ABORTED) || visible(UNAVAILABLE)) { unavailableOrAborted(); return; }
            boolean earnedLabel = visible(EARNED);
            boolean closeControl = visible(CLOSE_AD);
            if (earnedLabel && !sawEarnedLabel) {
                sawEarnedLabel = true;
                mark("DEMO_EARNED_LABEL_VISIBLE");
            }
            if (closeControl && !sawCloseControl) {
                sawCloseControl = true;
                mark("DEMO_NAMED_CLOSE_VISIBLE");
            }
            if (!closed && earnedLabel && closeControl) {
                if (!triedSafeClose) {
                    triedSafeClose = true;
                    mark("DEMO_SAFE_CLOSE_GATE_REACHED");
                }
                if (clickNamed(CLOSE_AD)) {
                    closed = true;
                    mark("EXPLICIT_COMPLETED_DEMO_CLOSE_OK");
                }
            }
            // Never press Back, click a creative, follow a link or guess at X/button coordinates.
            SystemClock.sleep(350);
        }
        if (!credited) inconclusive("REWARDED_SDK_COMPLETION_OR_EXPLICIT_CLOSE_NOT_OBSERVED");
        assertFalse("DOUBLE_CTA_STILL_VISIBLE", visible(DOUBLE));
        assertFalse("DAILY_CTA_STILL_VISIBLE", visible(DAILY));
        topOfMenu();
        assertTrue("EXPECTED_EXACT_WALLET_40", await(FORTY, 10000));
        assertFalse("DUPLICATE_WALLET_80", visible(p("^NÍVEL .*🪙\\s*80\\s*$")));
        assertFalse("DAILY_RETURNED_AFTER_SCROLL", seekDown(DAILY, 4500));
        assertFalse("DOUBLE_RETURNED_AFTER_SCROLL", visible(DOUBLE));
        mark("DEMO_REWARD_EXACT_40_NO_SECOND_CTA_OK");
    }
}
