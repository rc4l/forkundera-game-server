<h3 align="center">This is a game server example for the <a href="https://github.com/rc4l/ForkUnderA">ForkUnderA</a> Doom port.</h3>

<p align="center"><img src="docs/logo.png" width="700" alt="ForkUnderA"></p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.svg"><img src="docs/how-it-works.svg" width="636" alt="You send your files to a web host and start the game on a game server. Browser players click your link, get the game from the web host and play on your game server. Desktop players join your game server straight from the app."></picture></p>

## Quick Start

1. **Get a game server.** Any Linux computer that stays on, your own or rented from somewhere like [DigitalOcean](https://docs.digitalocean.com/products/droplets/getting-started/quickstart/), that you can sign in to with [`ssh`](https://www.cloudflare.com/learning/access-management/what-is-ssh/).
2. **Get a web host.** It lets people play in their browser. This example uses [Cloudflare](https://developers.cloudflare.com/r2/get-started/).
3. **Get this example.** Download it, and install [Node.js](https://nodejs.org).
4. **Say what to host.** Run `node publish.mjs`. It makes a settings file for you to fill in.
5. **Go live.** Run it again. Browser players use the link it gives you, and desktop players find you in the server list.
