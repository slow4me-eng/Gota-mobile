# Tubeyube: Brave iOS implementation research

Research date: 2026-12-11

## Executive finding

Brave is not simply placing a YouTube iframe inside a website. Its iOS browser is a native browser with browser-engine integration, JavaScript features injected into pages, native message handlers, and a separate Playlist playback system.

Tubeyube is a small standalone SwiftUI app using Apple's public WKWebView/AVFoundation APIs. It cannot reproduce Brave's Chromium/WebKit integration by copying a few Swift or JavaScript snippets.

## What the public Brave source shows

The public `brave-core/ios/browser/playlist` implementation includes:

- `playlist.ts`: injected into all frames at document start. It scans page media elements, observes media source changes, detects long-pressed media, tags media elements, and sends metadata to native code.
- `playlist_utils.ts`: defines the media item metadata (tag, title, source URL, page URL/title, MIME type, duration, and detection state) and sends it through a WebKit message handler.
- `playlist_javascript_feature.mm`: registers injected scripts and receives media-detection messages in native browser code.
- `playlist_compatibility_javascript_feature.mm`: uses a native message handler to check a page compatibility mode.
- `playlist_tab_helper.mm` and associated native classes connect detected page media to the browser's Playlist model.

Brave's own iOS issue #4031 documents why ordinary background playback is difficult: WebKit pauses HTML media when the browser backgrounds, and sites such as YouTube also react to `visibilitychange` and pause their player. Brave's browser-specific implementation has more control over this environment than an ordinary app embedding WKWebView.

Useful upstream references:
- https://github.com/brave/brave-core/tree/master/ios/browser/playlist
- https://github.com/brave/brave-core/blob/master/ios/browser/playlist/resources/playlist.ts
- https://github.com/brave/brave-core/blob/master/ios/browser/playlist/resources/playlist_utils.ts
- https://github.com/brave/brave-ios/issues/4031
- https://github.com/brave/brave-browser/issues/46831

## Two different Brave features

1. **Background Audio for webpages**: a browser-level compatibility feature. Brave's public issue describes WebKit pausing media and YouTube responding to page-visibility changes. This approach has had regressions and is not a dependable capability to promise in a standalone WKWebView app.
2. **Playlist**: a dedicated native playback feature. Brave detects page media and hands media information to native browser code. Its public product documentation says Playlist content can play in the background and offline. This is not equivalent to a generic YouTube background-audio API.

## YouTube policy boundary

The current YouTube Developer Policies say API clients must not:
- create features that play YouTube content from a background player;
- separate or promote audio independently from video;
- download/cache/store YouTube audiovisual content or make it available offline without prior written approval;
- modify or interfere with YouTube player functionality or ads.

References:
- https://developers.google.com/youtube/terms/developer-policies
- https://developers.google.com/youtube/terms/developer-policies-guide

Brave's existence is evidence of a technical implementation, not evidence that every third-party app can copy its behaviour under YouTube's terms. We should not reverse-engineer or copy proprietary mechanisms, extract YouTube media URLs, strip ads, or conceal the player.

## Recommended Tubeyube product architecture

### Safe, buildable now
- Keep YouTube playback in the official YouTube app/site or a compliant visible embedded player.
- Keep the existing native AVPlayer path for direct HTTP(S) audio streams the user owns or is licensed to play.
- Retain the native `AVAudioSession` playback category, `UIBackgroundModes=audio`, lock-screen metadata, and remote play/pause commands for those permitted audio streams.
- Add source discovery only for providers that expressly permit third-party playback and background audio.

### Not promised
- Do not promise that a YouTube video will continue after Tubeyube is backgrounded or the phone is locked.
- Do not implement hidden YouTube audio extraction, media caching, audio-only conversion, or background-player workarounds.
- Do not assume a regular WKWebView can reproduce Brave's browser-engine-level behaviour.

## Test plan before release

1. Build the Xcode project on a Mac with a current Xcode release.
2. Install on a physical iPhone and test a permitted direct audio stream with the screen locked.
3. Test lock-screen and Control Center controls, AirPods, incoming calls, Siri, and audio-route changes.
4. Test supported provider links in their normal visible player and verify that Tubeyube does not suppress player controls or ads.
5. Review the current YouTube policies again before adding any YouTube API integration.
