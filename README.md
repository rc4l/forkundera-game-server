<h3 align="center">This is a game server example for the <a href="https://github.com/rc4l/ForkUnderA">ForkUnderA</a> Doom port.</h3>

<p align="center"><img src="docs/logo.png" width="480" alt="ForkUnderA"></p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.svg"><img src="docs/how-it-works.svg" width="880" alt="You send your files to a web host and tell your hosting machine what to host. The hosting machine runs your game server. Browser players click your link, get the game from the web host and play on your game server. Desktop players join your game server straight from the app."></picture></p>

## Prerequisites

- A Linux server with `ssh` and `sudo` (except for Local)
- [Node.js 22 or newer](https://nodejs.org/en/download) on your computer
- An [`ssh` client](https://www.openssh.com/) on your computer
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
3. **Get a domain.** It's the web address people visit to play. [Buy one from Cloudflare](https://developers.cloudflare.com/registrar/get-started/register-domain/), or [connect one you own](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/). Skip this if you don't want a web build.
4. **Get this example.** Download it, and install [Node.js](https://nodejs.org).
5. **Set up your experiences.**

   <ol type="a">
   <li>Put IWADs you own, like <code>doom2.wad</code>, in the <code>iwads</code> folder. Only free ones are given to players.</li>
   <li>Review the <code>experiences</code> folder and make adjustments as needed, with <a href="#schemas">Schemas</a> explaining each setting.</li>
   <li>WADs go in <code>experiences/*/wads</code> and have to match the <code>md5</code> in <code>addon.json</code>, and any you leave out are downloaded if a mirror has them.</li>
   </ol>

6. **Say what to host.**

   <ol type="a">
   <li>Copy <code>servers.example.yaml</code> and name the copy <code>servers.yaml</code>.</li>
   <li>Copy <code>.env.example</code> and name the copy <code>.env</code>.</li>
   <li>Open <code>servers.yaml</code> in any text editor and fill it in. <a href="#schemas">Schemas</a> explains each setting.</li>
   <li>Open <code>.env</code> in any text editor and fill it in, or leave it all blank. <a href="#schemas">Schemas</a> explains each setting.</li>
   </ol>

7. **Go live.**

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

## Server Management

| Command | What it does |
| --- | --- |
| `node publish.mjs` | Starts everything in `servers.yaml`, restarts what changed and stops what you took out. |
| `node publish.mjs stop` | Stops every game server until you run `node publish.mjs` again. |
| `node publish.mjs stop classicctf` | Stops just the ones you name. |
| `node publish.mjs restart` | Restarts every game server. |
| `node publish.mjs restart classicctf` | Restarts just the ones you name. |

## Schemas

### `servers.yaml`

The `examples` folder has ones to copy for [one server](examples/one-server.yaml), [several servers](examples/several-servers.yaml), [several hosting machines](examples/several-hosting-machines.yaml), [web play](examples/web.yaml), [variants](examples/variants.yaml), [names](examples/names.yaml) and [different releases](examples/different-releases.yaml).

| Name | What it does | Required? | Examples |
|---|---|---|---|
| `broadcast_name_prefix` | Goes before the name of every game server, like `[My Clan] Duel 40`. | No | `[My Clan]`, `US East:` |
| `broadcast_name_suffix` | Goes after the name of every game server, like `Duel 40 (US East)`. | No | `(US East)`, `- Fridays` |
| `experiences` | What to host, and each can define its own `ssh_login`, `release`, `rcon_password` or `port` if it needs one. | Yes | `classicctf`, `duel40`, `rocketjump/space` |
| `port` | The port this game server occupies. | No | `10666`, `10700` |
| `rcon_password` | Lets you control your game servers from inside the game, letters and numbers only. | No | `rocket42`, `MyPassword123` |
| `release` | The version of ForkUnderA to run from the [releases page](https://github.com/rc4l/ForkUnderA/releases). | Yes | `v0.3.4`, `v0.3.2.LINKS.0` |
| `server_registry` | The server registry that lists your game servers, instead of the engine's default. | No | `registry.cantstopscrolling.net`, `registry.example.com:15300` |
| `site` | The web address of your domain [registered on Cloudflare](https://developers.cloudflare.com/registrar/get-started/register-domain/). | No | `fua.cantstopscrolling.net`, `games.example.com` |
| `ssh_login` | The hosting machine to run on. | Yes | `root@203.0.113.5`, `ubuntu@203.0.113.5` |

### `.env`

| Name | What it does | Required? | Examples |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Signs in to Cloudflare for you, instead of in your browser. | No | `your-cloudflare-token` |
| `SSH_KEY_FILE` | Where your `ssh` key file is, if `ssh` needs to be told. | No | `~/.ssh/id_ed25519`, `C:/Users/you/.ssh/id_ed25519` |

### `experiences/*/addon.json`

| Name | What it does | Required? | Examples |
|---|---|---|---|
| `files` | The mods to load, in order, each with its `md5` if the file isn't in your `wads` folder. | No | `{ "name": "mygame.wad" }`, `{ "name": "ctfcap2d.pk3", "md5": "6d4060146f9e8b7db4b620ab5bf565c7" }` |
| `ini` | The settings and keys new players in a browser start with, from a file next to `addon.json`. | No | `"mygame.ini"` |
| `iwad` | The preferred iwad. | Yes | `"doom2.wad"`, `"freedoom2.wad"` |
| `map` | The level to start on, if you don't want `server.cfg` to pick it. | No | `"MAP01"`, `"START"`, `"AOW02"`, `"GVH11"` |
| `name` | The broadcasted name of this game server. | No | `"Capture the Flag"`, `"My Game"` |
| `variants` | Other ways to play it, each with its own `id`, `name`, `cfg` and `files`, hosted as `mygame/hard`. | No | `{ "id": "hard", "name": "Hard Mode", "cfg": "hard.cfg" }` |
| `summary`, `kind`, `gamemode` and the rest | Only used by the in-engine menu. | No | `"pvp"`, `"ctf"` |

### `experiences/*/*.cfg`

How the game server plays, using settings from the [Zandronum wiki](https://wiki.zandronum.com/Server_Variables). The `experiences` folder has examples for [capture the flag](experiences/classicctf/server.cfg), [deathmatch](experiences/classicdm/server.cfg), [duels](experiences/duel40/server.cfg) and [co-op](experiences/classicpve/server.cfg).
