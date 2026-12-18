# Signal Deck

A neon sci-fi music console for songs that aren't on Spotify. One queue plays across YouTube and SoundCloud using their official embed players (YouTube IFrame Player API, SoundCloud Widget API), driven by the page's own controls. Nothing is downloaded or ripped.

- `index.html` – layout and styles
- `player.js` – the player (queue, controls, visualizers, find-it links, playlists, keyboard shortcuts)
- `songs.json` – the song list (one record per line). Swap this file to use another list.

Links you add with "Find it", playlists and settings are saved in your browser. "Copy list with my links" copies a CSV of the whole list.
