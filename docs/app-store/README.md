# Beepky · iOS distribution kit

[All 45 screenshots](overview.jpg) · [Store listing and launch copy](listing.md) · [TestFlight and App Review instructions](testing.md) · [1024px icon](icon-1024.png)

## App Store Connect

Use English (US), bundle ID `app.beepky.editor`, iOS and iPadOS 17+. Match the version and build number to the **signed archive**. The first release has no What’s New field. The icon is included through the Xcode asset catalog, not uploaded with the screenshots.

Upload the numbered PNGs from **one folder per display**, in order. Don’t upload the overview or icon as screenshots. If the Duo uploader presents one set rather than two, use the inner set and keep the outer set as an alternative.

| Display | Portrait pixels | Files |
| --- | ---: | --- |
| iPhone · Dynamic Island medium | 1206 × 2622 | [iPhone](screenshots/iphone/) |
| iPhone · Dynamic Island large | 1320 × 2868 | [Large](screenshots/iphone-large/) |
| iPhone Duo · outer | 1398 × 2034 | [Outer](screenshots/duo-outer/) |
| iPhone Duo · inner | 2007 × 2853 | [Inner](screenshots/duo-inner/) |
| iPad · 13-inch | 2064 × 2752 | [iPad](screenshots/ipad/) |

The images use the mobile editor’s iOS bundle in WKWebView on an iPad simulator, rendered at each viewport with sample Files, GitHub and assistant data. They are not captures of a signed build on five physical devices. The framing follows the [landing page](../../apps/beepky/src/pages/about.astro), using its wordmark, Geist type, yellow highlight and sunset photograph by Artem Evsikov. Mobile GitHub history and single-draft MCP review replace the desktop workflows. The iOS app has writing presets and a touch-friendly sticky sheet, not floating desktop windows or folder-wide assistant access.

## Before submission

- Compare the images to the release build. In particular, verify **both Duo layouts** with the iOS 27.1+ SDK and simulator before uploading them. The capture Mac had Xcode 27.0, without the Duo simulator. Check safe areas, sidebars and folding during an edit. Run the [release checks](testing.md#release-checks-for-the-team-not-for-pasting).
- Add the publisher, effective date and actual contact details to the [privacy](privacy.md) and [support](support.md) drafts. Review retention, provider practices, production logging and disclosures with the publisher. Publish both and verify the public pages before entering `https://beepky.app/privacy/` and `https://beepky.app/support/` (both returned 404 during preparation). Provide an accessible privacy policy link in the app as well.
- Leave the optional Marketing URL blank until the site describes mobile availability. The current [desktop page](https://beepky.app/about/) still says iOS is planned. Confirm the legal rights holder and year; the repository credits `2026 Beepky contributors`.
- Supply TestFlight feedback email, Beta App Review and App Review contact name, email and phone with country code. The local editor needs no sign-in. Verify the public repository and relay are accessible. If gated features need additional review access, arrange a dedicated test account or approved demo and provide details privately in App Store Connect, never in the repository.
- Complete App Privacy, age rating, content rights, export compliance, availability and pricing for the actual release. Consider optional GitHub, remote images and assistant data flows; the privacy manifest alone does not answer the questionnaire. No upload or publication is part of this kit.

Apple references: [Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) · [Duo layouts](https://developer.apple.com/iphone-duo/prepare/) · [Version metadata and review fields](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/) · [TestFlight](https://developer.apple.com/testflight/)
