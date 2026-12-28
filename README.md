<h3 align="center">This is a game server example for the <a href="https://github.com/rc4l/ForkUnderA">ForkUnderA</a> Doom port.</h3>

<p align="center"><img src="docs/logo.png" width="480" alt="ForkUnderA"></p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.svg"><img src="docs/how-it-works.svg" width="880" alt="You send your files to a web host and start the game on a game server. Browser players click your link, get the game from the web host and play on your game server. Desktop players join your game server straight from the app."></picture></p>

## Prerequisites

- A Linux server with `ssh` and `sudo` (except for Local)
- Node.js 22 or newer on your computer (Desktop and Web)
- [Docker](https://docs.docker.com/get-started/get-docker/) on your computer (Local)
- [Forward these ports](https://www.howtogeek.com/66214/how-to-forward-ports-on-your-router/) on your hosting machine:

  | | Desktop players | Browser players | LAN players (firewall only) |
  |---|---|---|---|
  | First game server | `10666` (UDP and TCP) | `20666` (UDP) | `10666` (UDP and TCP) |
  | Second game server | `10667` (UDP and TCP) | `20667` (UDP) | `10667` (UDP and TCP) |
  | Nth game server | `10665 + N` (UDP and TCP) | `20665 + N` (UDP) | `10665 + N` (UDP and TCP) |

## Quick Start

### Desktop and Web

1. **Get a game server.** Any Linux computer that stays on, your own or rented from somewhere like [DigitalOcean](https://docs.digitalocean.com/products/droplets/getting-started/quickstart/), that you can sign in to with [`ssh`](https://www.cloudflare.com/learning/access-management/what-is-ssh/).
2. **Get a web host.** It lets people play in their browser. This example uses [Cloudflare](https://developers.cloudflare.com/r2/get-started/).
3. **Get this example.** Download it, and install [Node.js](https://nodejs.org).
4. **Say what to host.**

   <ol type="a">
   <li>Copy <code>servers.example.yaml</code> and name the copy <code>servers.yaml</code>.</li>
   <li>Open <code>servers.yaml</code> in any text editor.</li>
   <li>Next to <code>server</code>, put what you type after <code>ssh</code> to sign in, like <code>you@203.0.113.5</code>.</li>
   <li>Next to <code>site</code>, put a web address you own, or leave it blank and Cloudflare gives you a free one, like <code>yourname.workers.dev</code>.</li>
   <li>Next to <code>release</code>, put a version from the <a href="https://github.com/rc4l/ForkUnderA/releases">releases page</a>.</li>
   <li>Under <code>experiences</code>, list what to host. <code>classicctf</code> is already there to try.</li>
   <li>Copy <code>.env.example</code> and name the copy <code>.env</code>. It holds your passwords and keys, and you can leave them all blank.</li>
   </ol>

5. **Go live.**

   <ol type="a">
   <li>On your own computer, open a terminal in the example's folder and run <code>node publish.mjs</code>.</li>
   <li>Type <code>y</code> when it asks, and sign in to Cloudflare if your browser opens.</li>
   <li>It then signs in to your hosting machine with <code>ssh</code> and starts the game servers there. You don't run anything on that machine yourself.</li>
   <li>Browser players use the link it gives you, and desktop players find you in the server list.</li>
   </ol>

### Local

1. **Start the game.** Run this. Remember to adjust the port numbers if you want more game servers.

   ```
   docker run -p 10666:10666/udp -p 10666:10666 -e FUA_PORT=10666 ghcr.io/rc4l/forkundera-game-server rocketjump
   ```
2. **Play.** Open ForkUnderA and type `connect localhost:10666` in its console, or look for it in the in-engine server browser.
