import SwiftUI
import AVFoundation
import MediaPlayer
import UIKit

@MainActor
final class AudioPlayerModel: ObservableObject {
    @Published var urlText = ""
    @Published var title = "Nothing playing"
    @Published var status = "Paste a direct audio stream URL you own or are licensed to play."
    @Published var isPlaying = false
    private var player: AVPlayer?

    init() {
        configureAudioSession()
        configureRemoteCommands()
    }

    func playURL() {
        guard let url = URL(string: urlText.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              url.host != nil else {
            status = "Enter a valid http or https audio-stream URL."
            return
        }
        player?.pause()
        player = AVPlayer(playerItem: AVPlayerItem(url: url))
        title = url.deletingPathExtension().lastPathComponent
        if title.isEmpty { title = url.host ?? "Tubeyube stream" }
        player?.play()
        isPlaying = true
        status = "Playing. You can lock your phone or switch apps."
        publishNowPlaying()
    }

    func togglePlayback() {
        guard let player else {
            status = "Add a supported audio URL first."
            return
        }
        if isPlaying {
            player.pause()
            isPlaying = false
            status = "Paused"
        } else {
            player.play()
            isPlaying = true
            status = "Playing in the foreground or background."
        }
        publishNowPlaying()
    }

    func stop() {
        player?.pause()
        player = nil
        isPlaying = false
        title = "Nothing playing"
        status = "Stopped"
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func configureAudioSession() {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            status = "Audio setup failed: \(error.localizedDescription)"
        }
    }

    private func configureRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        commands.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.player?.play()
                self?.isPlaying = true
                self?.publishNowPlaying()
            }
            return .success
        }
        commands.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.player?.pause()
                self?.isPlaying = false
                self?.publishNowPlaying()
            }
            return .success
        }
        commands.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.togglePlayback() }
            return .success
        }
    }

    private func publishNowPlaying() {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: "Tubeyube",
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0
        ]
    }
}

struct ContentView: View {
    @StateObject private var model = AudioPlayerModel()

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.04, green: 0.05, blue: 0.10), Color(red: 0.10, green: 0.06, blue: 0.18)], startPoint: .topLeading, endPoint: .bottomTrailing)
                .ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    HStack(spacing: 10) {
                        Image(systemName: "waveform").font(.system(size: 24, weight: .bold)).foregroundStyle(.purple)
                        Text("tubeyube").font(.system(size: 30, weight: .bold, design: .rounded))
                        Spacer()
                        Text("iOS").font(.caption.weight(.semibold)).padding(.horizontal, 10).padding(.vertical, 6).background(.white.opacity(0.10), in: Capsule())
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Listen without staying on screen").font(.system(size: 25, weight: .bold, design: .rounded))
                        Text("Native background audio and lock-screen controls for audio sources that permit it.").foregroundStyle(.white.opacity(0.68))
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        Text("AUDIO STREAM URL").font(.caption.weight(.bold)).foregroundStyle(.white.opacity(0.55))
                        TextField("https://example.com/audio.mp3", text: $model.urlText)
                            .textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
                            .padding(15).background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                        Button(action: model.playURL) {
                            Label("Play audio", systemImage: "play.fill").font(.headline)
                                .frame(maxWidth: .infinity).padding(16)
                                .background(Color.purple, in: RoundedRectangle(cornerRadius: 14))
                        }.buttonStyle(.plain)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        Text("NOW PLAYING").font(.caption.weight(.bold)).foregroundStyle(.white.opacity(0.55))
                        HStack(spacing: 14) {
                            Image(systemName: "waveform.circle.fill").font(.system(size: 46)).foregroundStyle(.purple)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(model.title).font(.headline).lineLimit(1)
                                Text("Tubeyube audio").font(.caption).foregroundStyle(.white.opacity(0.55))
                            }
                            Spacer()
                        }
                        HStack(spacing: 12) {
                            Button(action: model.togglePlayback) {
                                Label(model.isPlaying ? "Pause" : "Resume", systemImage: model.isPlaying ? "pause.fill" : "play.fill")
                                    .frame(maxWidth: .infinity).padding(14).background(.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                            }
                            Button(action: model.stop) {
                                Label("Stop", systemImage: "stop.fill").frame(maxWidth: .infinity).padding(14)
                                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                            }
                        }
                        Text(model.status).font(.footnote).foregroundStyle(.white.opacity(0.62))
                    }.padding(18).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 20))
                    VStack(alignment: .leading, spacing: 10) {
                        Text("YouTube").font(.headline)
                        Text("YouTube videos open in the official YouTube app. Tubeyube does not hide the video or bypass YouTube background-play restrictions.")
                            .font(.footnote).foregroundStyle(.white.opacity(0.65))
                        Button {
                            if let url = URL(string: "https://www.youtube.com") { UIApplication.shared.open(url) }
                        } label: {
                            Label("Open YouTube", systemImage: "arrow.up.right.square")
                                .frame(maxWidth: .infinity).padding(14).background(.white.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                        }.buttonStyle(.plain)
                    }.padding(18).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 20))
                }.padding(22)
            }
        }
    }
}
