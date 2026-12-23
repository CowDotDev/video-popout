# Video Popout

A Chrome extension that pops any video out into a centered overlay that fills the window, without going fullscreen.

## Features

- **One-click popout:** hover a video and click the button at its top. The button hides when the mouse is idle.
- **Fills the window:** the video is centered on a dimmed backdrop, keeping its aspect ratio.
- **No reloading or duplicate playback:** the page's own `<video>` element is stretched in place rather than copied, so playback position and streaming are preserved.
- **Built-in controls:** play/pause, seek bar, time, mute and volume, with a "Live" label for live streams. They fade out during playback.
- **Embedded players:** works with videos inside iframes and shadow DOM.
- **Stays out of the way:** page shortcuts are blocked while the overlay is open, and closing it puts the page back where you were.

Videos smaller than 120×68 pixels are ignored.

## Install

Requires Chrome 125 or later.

1. Get the code (or use **Code → Download ZIP** on GitHub and extract it):

   ```sh
   git clone https://github.com/CowDotDev/video-popout.git
   ```

2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `video-popout` folder.
4. Reload any tabs that were already open.

To update, pull the latest code, click the reload icon on the extension's card, and refresh your tabs.

## Controls

| Input | Action |
| --- | --- |
| `Space` / `K` | Play / pause |
| `M` | Mute / unmute |
| `←` / `→` | Seek 5 seconds |
| `↑` / `↓` | Volume |
| `Esc` | Close |
| Click the picture | Play / pause |
| Click outside the picture | Close |

Closing the overlay pauses the video.

## Permissions

The extension runs on all sites so it can find videos, including ones inside iframes. It makes no network requests and collects no data.

## License

[MIT](LICENSE)
