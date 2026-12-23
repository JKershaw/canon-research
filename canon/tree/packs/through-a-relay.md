# Through a relay

Lets a program inside a web page talk to a service that refuses web pages, without anybody in between being able to read it. Tried on 23 December 2026 in Chromium, with rustls 0.23.49, against one service with a made-up code. Nobody has used it for a day's work yet.

Many services answer programs and refuse web pages: the browser asks them first, and without the right `access-control-allow-origin` it hands nothing on. The usual way round is a server that asks in place of the page. Such a server sees every password and every answer. This one doesn't.

- **The relay** is a small server that copies bytes: a WebSocket on one side, a plain connection to port 443 of the service on the other. The encryption goes through it, from the page to the service. It can see which service somebody talks to, when, and how much, and nothing else.
- **The page's side** does the encryption that the browser would otherwise do. Browsers don't offer theirs for this, so it brings its own: [rustls](https://github.com/rustls/rustls) with `ring`, compiled to WebAssembly, 636 KB and 274 KB compressed. It checks the certificate of the service itself, against the list in `webpki-roots`. If that check is ever left out, the relay could read everything.
- Don't write the encryption yourself, and don't take a small library that nobody has examined. This carries passwords.

What we ran into:

- WebContainers has a Node with OpenSSL in it, but `tls.connect` over a stream of one's own sends nothing, and over a local port it only pretends to be encrypted. So Node's own `tls` is no use there.
- Its WebSocket hands on what has arrived out of order. Text overtook bytes, and the closing overtook the last piece, in about half of all tries. So every message begins with a number, the receiver puts them in order, and a message with only a number says that this was all. After that it is the page that hangs up. Then all 24 tries whose answers we saw were right.
- In Node, `http.request` with `createConnection` takes any stream, and so an `https.request` can be led through this without the program noticing. It works only if `agent` isn't given. With `agent: false`, Node ignores the stream and sends the request unencrypted.
- A request took 0.2 seconds in Node, against 0.15 directly, and between 0.2 and 0.35 from inside WebContainers.

Rules for whoever runs one. All of this is firm.

- It connects only to the hosts on a short list, and only to port 443. Otherwise strangers use it for their own business.
- It takes only connections from its own pages, says how many each address may have at once, and ends those that are idle for a minute.
- It writes down no more than how many there were.
- Look first whether the service allows it. Some forbid that anybody stands in between, whether they can read it or not, and a service that refuses web pages may have a reason. The owner of the software decides that, and not its builder.
- Say on the screen that it goes this way.
