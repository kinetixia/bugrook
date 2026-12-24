# Sources and licences

sentinel is its own code. It reads games built with three.js and other engines but contains no part of them; three.js announces its scenes to developer tools by itself and sentinel listens to that. It talks to Chrome, Edge, Brave or Chromium over the DevTools protocol.

Built with [esbuild](https://github.com/evanw/esbuild) (MIT). The tests use [ws](https://github.com/websockets/ws) (MIT) and [three](https://github.com/mrdoob/three.js) (MIT) to build small example games; neither ships in `dist/`. The message reader understands JSON, socket.io, MessagePack and Colyseus wire formats from their public descriptions. Chrome, Godot, Firebase, Supabase and other names belong to their owners, who have nothing to do with this project.

The letters of the banner are drawn after the font Archivo Black (SIL Open Font License 1.1). The font itself is not included.
