# Tubeyube iOS app

This native iOS scaffold is separate from the existing Gota game and website.

## Included

- SwiftUI iPhone interface.
- AVPlayer for direct HTTP(S) audio stream URLs.
- Playback audio session and iOS background audio capability.
- Lock-screen / Control Center play and pause commands with Now Playing metadata.
- Button to open YouTube in its official app/site.

## YouTube limitation

This app intentionally does not play YouTube videos in a hidden/background player, extract YouTube audio, cache YouTube media, or remove video/ad/player functionality. YouTube's Developer Policies prohibit API clients from enabling background playback and from separating audio from video. See:

- https://developers.google.com/youtube/terms/developer-policies/
- https://developers.google.com/youtube/terms/developer-policies-guide

Background playback in this build is for direct audio streams that the user owns or is licensed to play, not YouTube URLs. YouTube links open in the official YouTube app/site.

## Build and install

Open Tubeyube.xcodeproj in Xcode on a Mac, select an iPhone simulator or device, then build. This project has not yet been compiled or device-tested here.

A physical iPhone install requires code signing. A free Apple ID can be used for limited local development signing in Xcode. App Store and TestFlight distribution require Apple Developer Program membership.

## Next steps

1. Compile and fix any Xcode or signing issues.
2. Test background playback, lock-screen controls, interruptions, and AirPods on a real iPhone.
3. Add discovery for audio sources that explicitly permit third-party playback.
4. Keep YouTube playback inside the official YouTube experience unless YouTube grants written approval for a different integration.
