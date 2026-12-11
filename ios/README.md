# Tubeyube iOS app

A native SwiftUI browser prototype, kept separate from the existing Gota game and website.

## Current prototype

- Native iOS browser shell built with WKWebView.
- Address/search bar with Google search fallback.
- Back, forward, home, reload, and stop controls.
- Opens YouTube in its normal visible website player.
- Configures the standard iOS playback audio session and declares the audio background mode.
- No hidden player, YouTube audio extraction, ad blocking, or media downloading.

## Important background-playback limitation

The audio session and background-mode declaration are necessary app capabilities, not a guarantee that every website's media will continue in the background. WKWebView and the website control their own playback behaviour. This prototype does not inject scripts to defeat page visibility checks or force YouTube to continue.

YouTube's Developer Policies prohibit API clients from enabling background playback, separating audio from video, caching audiovisual content, or modifying player/ad functionality. See:

- https://developers.google.com/youtube/terms/developer-policies/
- https://developers.google.com/youtube/terms/developer-policies-guide

Brave's implementation is a useful technical reference, but it is a full native browser with browser-engine integration and a dedicated Playlist subsystem. Its existence does not establish that the same YouTube behaviour is permitted for every third-party app.

## Build and install

Open `Tubeyube.xcodeproj` in Xcode on a Mac, select an iPhone simulator or device, then build. This project has not yet been compiled or device-tested.

A physical iPhone install requires code signing. A free Apple ID can be used for limited local development signing in Xcode. App Store and TestFlight distribution require Apple Developer Program membership.

## Next engineering steps

1. Compile with a current Xcode release and resolve any project/build issues.
2. Test ordinary, permitted web media on a physical iPhone with the screen locked.
3. Test lock-screen/Control Center controls, AirPods, calls, Siri, and audio interruptions.
4. Add a Playlist for sources that explicitly permit third-party playback and background audio.
5. Keep YouTube in its normal visible player unless YouTube grants written approval for another integration.

See [BRAVE_RESEARCH.md](./BRAVE_RESEARCH.md) for the public-source architecture review.
