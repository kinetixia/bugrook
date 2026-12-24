# Changes

## 0.1.2

- `secure` no longer scans built bundles (a `sourceMappingURL` comment or a minified line), so three.js and other library code inside them no longer raise false holes. The authored source is still read.
- `secure --online ?online=1` (and `--online /play`) now works against an http dev-server address, not only a local folder.
- `.sentinel/secure.json` no longer stores the parsed syntax trees (it was tens of MB); it keeps only the report.

## 0.1.1

- Reads `.sentinel/route.json` by itself when `--route` is not given.
- Movement that differs on fast and slow screens without the clean per-frame doubling (often an autonomous crowd) goes to NOTES, not WRONG.
- The skill now says to give the command a long timeout.

## 0.1.0

First version.

- `play`: plays a browser game as a rough player and reports bugs with the line of code: NaN, frame-rate dependence, a stuck key, a lost window, a lost graphics card, a missing file, damaged saves, and the shortest wild input that still breaks it.
- `secure`: reads the server code for holes a game has, then plays a second player against the running server to confirm them. Speaks JSON, socket.io, MessagePack and Colyseus.
- `who`: names the line of code that sets a value.
