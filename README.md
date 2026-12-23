# ClipForge — Browser Video Maker

A zero-dependency, browser-native video maker studio built with HTML5 Canvas, Web Audio API, and `MediaRecorder`.

## Features

- **Scene-Based Timeline:** Add, duplicate, reorder, and delete scenes with custom durations.
- **Aspect Ratios:** Switch between `9:16` (Reels/Shorts), `16:9` (YouTube/HD), and `1:1` (Square).
- **Custom Backgrounds:** Solid colors, two-stop gradients, uploaded images, or uploaded video clips.
- **Animated Text Overlays:** Headline & subtitle with configurable font size, color, position, and animations (`Slide Up`, `Fade In`, `Zoom In`, `None`).
- **Transitions:** Smooth crossfade or hard cut between scenes.
- **Audio Track:** Upload background music/voiceover with live volume control.
- **Video Export:** Render and download `.webm` (or `.mp4` where supported) directly in the browser.
- **Save / Load Projects:** Auto-saves to `localStorage` and supports JSON export/import.

## Running Locally

Start any static HTTP server in this folder, for example:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.
