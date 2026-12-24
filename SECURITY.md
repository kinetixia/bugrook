# Security

Report a problem privately with GitHub's "Report a vulnerability" button in the Security tab.

sentinel is a tool for testing your own game. Use it only on a game and a server you own or have permission to test. It runs the game you point it at, so point it only at games you trust: a browser game stays inside the browser's own protection, and the local web server answers this computer only and never leaves the game's folder.

The "secure" check connects to the server your game uses and sends altered copies of your game's own messages to see what the server accepts. Run it against your own development server, not against a live server with real players, and never against a server that is not yours.

sentinel never prints the value of a secret it finds, and the `.sentinel/` folder it writes (which git ignores) can contain what your server sent, so do not share it.
