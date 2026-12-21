import XCTest

final class ToqueDemoAdsUITests: XCTestCase {
    private let package = "com.implanta.toquecerto.qa"

    private func label(_ app: XCUIApplication, contains fragment: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] %@", fragment))
            .firstMatch
    }

    private func button(_ app: XCUIApplication, labels: [String]) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    }

    private func capture(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func declinedTrackingIfPresented() {
        // Simulated fresh test device only: never grant tracking and never select UMP for the user.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let deny = button(springboard, labels: [
            "Ask App Not to Track", "Pedir ao App para Não Rastrear", "Não Permitir Rastreamento"
        ])
        if deny.exists && deny.isHittable { deny.tap() }
    }

    private func tryFind(_ app: XCUIApplication, _ query: XCUIElement, seconds: TimeInterval) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if query.exists && query.isHittable { return true }
            declinedTrackingIfPresented()
            if app.state != .runningForeground { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
            else { RunLoop.current.run(until: Date().addingTimeInterval(0.5)) }
        }
        return false
    }

    func testFreshDemoBannerAndOptInReward() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: package)
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30), "FAIL: demo app did not launch")
        let daily = label(app, contains: "BÔNUS DIÁRIO")
        let scroll = app.scrollViews.firstMatch
        for _ in 0..<4 {
            if tryFind(app, daily, seconds: 3) { break }
            if scroll.exists && scroll.isHittable { scroll.swipeUp(velocity: .slow) }
        }
        guard tryFind(app, daily, seconds: 6) else {
            capture("01-menu-inconclusivo")
            XCTFail("INCONCLUSIVO: start/daily not accessible; UMP or first launch may block.")
            return
        }

        let banner = label(app, contains: "PUBLICIDADE · TESTE")
        for _ in 0..<5 {
            if tryFind(app, banner, seconds: 3) { break }
            if scroll.exists && scroll.isHittable { scroll.swipeUp(velocity: .slow) }
        }
        guard tryFind(app, banner, seconds: 35) else {
            capture("02-banner-inconclusivo")
            XCTFail("INCONCLUSIVO: native onAdLoaded banner marker not proven (consent/no-fill/network possible).")
            return
        }
        capture("02-banner-demo")
        // Only this app's own opt-in control; never click a creative, CTA, market link or generic close.
        let optIn = label(app, contains: "PEGAR EM DOBRO")
        for _ in 0..<5 {
            if tryFind(app, optIn, seconds: 2) { break }
            if scroll.exists && scroll.isHittable { scroll.swipeDown(velocity: .slow) }
        }
        guard tryFind(app, optIn, seconds: 5) else {
            XCTFail("INCONCLUSIVO: explicit rewarded opt-in not accessible.")
            return
        }
        XCTAssertFalse(label(app, contains: "+40 MOEDAS").exists, "FAIL: daily reward credited before opt-in")
        optIn.tap()

        let earnedMessage = label(app, contains: "+40 MOEDAS · SEQUÊNCIA 1")
        let stillAvailable = label(app, contains: "SEU BÔNUS AINDA ESTÁ DISPONÍVEL")
        let failAlert = app.alerts["Vídeo indisponível"]
        let complete = app.staticTexts.matching(NSPredicate(format: "label IN[c] %@", [
            "Reward granted", "Reward earned", "Recompensa concedida", "Recompensa ganha"
        ])).firstMatch
        let sdkClose = button(app, labels: ["Close ad", "Fechar anúncio"])
        let waitUntil = Date().addingTimeInterval(85)
        var didSafelyClose = false
        while Date() < waitUntil && !earnedMessage.exists {
            if failAlert.exists || stillAvailable.exists { break }
            if !didSafelyClose && complete.exists && sdkClose.exists && sdkClose.isHittable {
                capture("03-conclusao-sdk-demo")
                sdkClose.tap()
                didSafelyClose = true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.75))
        }
        guard earnedMessage.exists else {
            capture("03-premiado-inconclusivo")
            XCTFail("INCONCLUSIVO: no demonstrable demo callback or safely identifiable dismissal.")
            return
        }
        XCTAssertFalse(optIn.exists, "FAIL: daily claim remains enabled after credit")
        capture("04-bonus-demo-40")
        app.terminate()
        app.launch()
        let coins = app.descendants(matching: .any).matching(
            NSPredicate(format: "label MATCHES %@", ".*🪙\\s*40\\s*$")
        ).firstMatch
        XCTAssertTrue(tryFind(app, coins, seconds: 20), "INCONCLUSIVO: persisted exact 40 coins not visible.")
        XCTAssertFalse(optIn.exists, "FAIL: daily reward reappeared after relaunch")
        capture("05-saldo-demo-persistiu")
    }
}
