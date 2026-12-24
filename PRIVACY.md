# Privacy

sentinel has no telemetry, account or key.

- It opens your game in a browser on your computer, in an empty temporary profile that is deleted afterwards. Your own browser, sign-ins and history are not touched.
- The "secure" check plays a second player against the server your game connects to on this route. Point it only at a server you own or may test. It sends the same kinds of message your own game sends, with one value changed, and never a flood.
- It never prints the value of a secret it finds, only its kind and where it is.
- To work it keeps files the game loaded, and what the server sent, in `.sentinel/` in your project. git ignores that folder. Delete it whenever you like.
- In Claude Code, your messages and the command output are handled under your Claude Code settings.
