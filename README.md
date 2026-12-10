<div align="center">

<a href="docs/README.pt-BR.md"><img src="https://img.shields.io/badge/Leia_em-portugu%C3%AAs-8250df?style=flat-square&labelColor=2a1458" alt="Leia em português"></a>

<br><br>

<img src="docs/assets/hero.svg" alt="Video-Download-Relper: download videos from websites as MP4, right in Chrome. HLS, DASH, Vimeo and MP4. Free, open source, no limits." width="100%">

<br><br>

**Hit play, click the icon, get an MP4.**<br>
A free, open-source Chrome extension that finds the video on the page and saves it to your computer,<br>
in the quality you choose. No account, no paywall, no download limits.

<br>

[![Download ZIP](https://img.shields.io/badge/Download-ZIP-8250df?style=for-the-badge&logo=googlechrome&logoColor=white&labelColor=2a1458)](https://github.com/Mattt2049/Video-Download-Relper/archive/refs/heads/main.zip)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-6639ba?style=for-the-badge&labelColor=2a1458)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest_V3-a371f7?style=for-the-badge&labelColor=2a1458)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)

[Install](#install-in-one-minute) · [Features](#why-people-use-it) · [FAQ](#faq) · [Meet Luck](#in-memory-of-luck) · [How it works inside](LEIA-ME.md)

</div>

<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/panel-dark.png">
    <img src="docs/assets/panel-light.png" alt="The extension panel listing three videos found on a page, each with its thumbnail, title, duration, quality picker and a purple Download button." width="440">
  </picture>
</p>
<p align="center"><sub>Every video on the page, with its real title, thumbnail and length. Luck keeps watch from the corner. The interface is in Portuguese.</sub></p>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
    <img src="docs/assets/how-it-works-light.svg" alt="1. Play the video. 2. The extension finds the stream (HLS, DASH, Vimeo or MP4). 3. Pick the quality. 4. The MP4 lands on your computer, with video and audio in one file." width="100%">
  </picture>
</p>

## Why people use it

<table>
<tr>
<td width="33%" valign="top">

**Free, for real**<br>
No premium plan, no subscription, no daily cap. Download as many videos as you like.

</td>
<td width="33%" valign="top">

**Works with streams**<br>
Grabs the "chunked" videos most sites use (HLS `.m3u8`, DASH `.mpd`) and Vimeo players embedded in other pages.

</td>
<td width="33%" valign="top">

**Sound included**<br>
When a site sends picture and audio separately, it joins them into a single MP4.

</td>
</tr>
<tr>
<td valign="top">

**Your quality, your way**<br>
See the file size before you download, and set a favorite quality with the ★ button.

</td>
<td valign="top">

**Never lose a download**<br>
A queue with speed and time left. If Chrome closes, it picks up where it stopped.

</td>
<td valign="top">

**Private by design**<br>
Everything runs in your browser. No servers, no tracking, no data sent anywhere. Only Luck is watching.

</td>
</tr>
</table>

Also: audio-only download (M4A), popup or side panel, light and dark themes, purple, green or blue
accent, download history and a right-click menu.

## Install in one minute

The extension is not on the Chrome Web Store yet, so you load it by hand:

1. **[Download the ZIP](https://github.com/Mattt2049/Video-Download-Relper/archive/refs/heads/main.zip)** and unzip it
2. Open `chrome://extensions` and turn on **Developer mode** (top right)
3. Click **Load unpacked** and pick the unzipped folder
4. Open a page with a video, press play and click Luck's icon (the cat with the purple button)

Built and tested on Chrome. It should also work on other Chromium browsers, such as Edge and Brave.

## FAQ

<details>
<summary><b>Is it really free?</b></summary>
<br>
Yes, and it will stay that way. The code is open source, so anyone can read exactly what it does.
</details>

<details>
<summary><b>How do I download an <code>.m3u8</code> (HLS) video as MP4?</b></summary>
<br>
Open the page, press play and click the extension icon. It finds the <code>.m3u8</code> playlist,
downloads every piece and hands you a single MP4. No links to copy, no command line.
</details>

<details>
<summary><b>Can it download Vimeo videos embedded in other websites?</b></summary>
<br>
Yes. When a Vimeo player sits inside a page (an online course or a blog, for example), the extension
shows the video with its title and thumbnail and joins the audio, which Vimeo sends separately.
</details>

<details>
<summary><b>My video has no sound. What now?</b></summary>
<br>
The extension joins picture and sound on its own. If it still comes out silent,
<a href="https://github.com/Mattt2049/Video-Download-Relper/issues">open an issue</a> and tell us
which site it happened on.
</details>

<details>
<summary><b>Do I need FFmpeg or any other program?</b></summary>
<br>
No. FFmpeg comes built in, compiled to WebAssembly, and runs inside the browser.
</details>

<details>
<summary><b>Does it download Netflix, Prime Video or Disney+?</b></summary>
<br>
No. Those services protect their videos with DRM, and the extension respects that protection.
</details>

<details>
<summary><b>Does it record live streams?</b></summary>
<br>
Not yet. It downloads videos that are already complete.
</details>

<details>
<summary><b>Why is my download slow?</b></summary>
<br>
It downloads 6 pieces at a time and usually uses your full internet speed. The panel shows the real
speed (MB/s) and the time left, so you can compare it with your connection.
</details>

<details>
<summary><b>Is there a size limit?</b></summary>
<br>
Not for downloading. Above roughly 1.5 GB, the in-browser FFmpeg can't do the final merge, so video
and audio are saved as two separate files.
</details>

## Where it came from

I was looking for an open-source extension in the style of
[Video DownloadHelper](https://www.downloadhelper.net/) and couldn't find one that handled streams,
stayed free and didn't need a separate program installed. So I built my own, from scratch. It is
inspired by how Video DownloadHelper works for the user, but the code is entirely original, and this
project has no affiliation with Video DownloadHelper or its authors.

It started as a study project, so the code is commented (in Portuguese) for anyone who wants to learn
how a Manifest V3 video downloader works. [LEIA-ME.md](LEIA-ME.md) walks through every file.

## Use it responsibly

Only download what you have the right to keep: your own videos, content the author allows you to save,
or courses that permit offline viewing. Respect copyright and each site's terms of use.

## Contributing

Found a site that doesn't work, or have an idea?
[Open an issue](https://github.com/Mattt2049/Video-Download-Relper/issues). Pull requests are welcome.

## License

[GPL-3.0](LICENSE). Bundles FFmpeg (`@ffmpeg/core`, GPL-2.0-or-later) and ffmpeg.wasm (MIT); versions
and source links are in [lib/LICENCAS.md](lib/LICENCAS.md).

## In memory of Luck

<div align="center">
<img src="imagens/mascote-luck.svg" alt="Luck, the mascot: a fluffy white cat with a chocolate mask, blue eyes and a purple collar" height="220">
&nbsp;&nbsp;&nbsp;
<img src="imagens/luck.jpg" alt="Photo of Luck, a long-haired white cat with a chocolate mask and blue eyes, looking up at the camera" height="220">

<sub>Luck lived to about 18 and was the first cat of my current generation of cats.<br>
The extension's mascot is drawn after him: the chocolate mask, the blue eyes and the dark, fluffy tail.</sub>
</div>

<div align="center">
<br>
<sub>Made in Brazil · If it saved you time, a ⭐ helps other people find it.</sub>
</div>
