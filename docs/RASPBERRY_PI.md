# Put the game online with a Raspberry Pi and Cloudflare Tunnel

By the end, the game lives on a Pi at home and friends open it at your own address, like `https://poker.example.com`, from anywhere.

**How it works.** The Pi runs the game server. A small program beside it, `cloudflared`, calls *out* to Cloudflare and keeps that line open. Friends visit Cloudflare's address, and Cloudflare passes them down the line to your Pi. Nothing on your router changes, no port is opened, and friends never see your home address.

| Step | What | Time | Cost |
|---|---|---|---|
| 1 | [Try it tonight, without a Pi](#1-try-it-tonight-without-a-pi) | 10 minutes | Free, no account |
| 2 | [Get the Pi ready](#2-get-the-pi-ready) | 30 minutes | The Pi |
| 3 | [Put the game on the Pi](#3-put-the-game-on-the-pi) | 15 minutes | |
| 4 | [Give it a permanent address](#4-give-it-a-permanent-address) | 20 minutes, plus waiting for the domain | A domain name, paid yearly |

**Only want to play at home?** You don't need Cloudflare, an account or a domain. See [Just your home network](#just-your-home-network).

You can stop after step 1 and still play with friends anywhere, as long as you don't mind a new address each time.

## 1. Try it tonight, without a Pi

Cloudflare gives out temporary addresses with no account. Your own computer can be the server for the evening.

**Install `cloudflared`** (once):

- **Mac**, with [Homebrew](https://brew.sh): `brew install cloudflared`
- **Windows**, in PowerShell: `winget install --id Cloudflare.cloudflared`

**Start the game** in a terminal, in this folder:

```
npm install
npm run server
```

**Start the tunnel** in a second terminal, and leave both open:

```
cloudflared tunnel --url http://localhost:8787
```

It prints an address ending in `trycloudflare.com`. Open **that** address yourself, not the `localhost` one, then **Play with Friends → Open a table**. The invite link you send will then work for everyone.

The address stops working when you press **Ctrl+C** or your computer sleeps, and the next one will be different. Cloudflare means these for trying things out and doesn't promise they stay up.

## 2. Get the Pi ready

**You need:** a Raspberry Pi 4 or 5 with 2 GB of memory or more, its power supply, and a microSD card (16 GB or bigger).

1. On your computer, install [Raspberry Pi Imager](https://www.raspberrypi.com/software/) and put the card in.
2. Choose your Pi, then **Raspberry Pi OS (64-bit)**. It has to be the 64-bit one.
3. When it offers settings, choose a computer name (`poker`), a username and a strong password, add your Wi-Fi, and turn on **SSH**. SSH lets you type commands on the Pi from your own computer.
4. Write the card, put it in the Pi and plug it in. Give it a few minutes the first time.

From a terminal on your computer, connect to it, using the username you chose:

```
ssh yourname@poker.local
```

Everything from here is typed into that window, so it runs on the Pi. Bring it up to date first:

```
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y git
```

`sudo` means "do this as the administrator". It asks for the Pi's password and shows nothing while you type.

## 3. Put the game on the Pi

```
git clone -b claude/adoring-wright-wbv4tz https://github.com/whererusteve/Poker.git poker
cd poker
bash scripts/pi-setup.sh
```

The first line downloads the game. (`-b …` picks the branch the game is on. Leave it out once that work is on the main branch.) The [script](../scripts/pi-setup.sh) installs Node.js, builds the game and sets it up to start whenever the Pi does. It finishes with **"The poker server is running on this Pi."**

For now only the Pi itself can reach it, until you choose who else can: [your home network](#just-your-home-network), friends anywhere (step 4), or both.

## 4. Give it a permanent address

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a domain name that uses Cloudflare.

**The domain.** The simplest way is to buy a new one from Cloudflare itself, under **Domain Registration** in the dashboard. If you already own a domain that runs a website or email, don't use it for this. Moving it to Cloudflare means moving all its settings, and a mistake can take the site or the email down.

**The tunnel**, in the [Cloudflare dashboard](https://dash.cloudflare.com):

1. Go to **Networking → Tunnels** and choose **Create Tunnel**. Name it `poker`.
2. Under **Setup Environment**, pick the Pi's system: **Debian**, **arm64**.
3. Copy the commands it shows under **Install and Run**, and run them on the Pi. They contain a long secret starting with `eyJ`. Treat it like a password: anyone who has it can run your tunnel. Don't paste it in a chat or save it in this folder.
4. Wait for the tunnel to show **Healthy**.
5. Open the tunnel, then **Routes → Add route → Published application**. Choose a subdomain (`poker`) and your domain, and for the **Service URL** enter:

   ```
   http://localhost:8787
   ```

Open `https://poker.yourdomain.com` on a phone with Wi-Fi turned off. If you see the title screen, you're live. Open a table and send the invite link.

Cloudflare rearranges its dashboard now and then. If a button has moved, their [setup page](https://developers.cloudflare.com/tunnel/get-started/) has the current steps.

Now that the address is secure (`https`), phones can install the game too: **Get the app** on the title screen.

## Just your home network

Nothing here goes on the internet, and it keeps working when your internet is down.

**From your own computer:** run `npm install` once, then `npm run server`. It prints an address for everyone on your Wi-Fi, like `http://192.168.1.23:8787`.

**From the Pi**, so it's always on: do steps 2 and 3, but add `--home` to the last command:

```
bash scripts/pi-setup.sh --home
```

It finishes by printing the address to open, like `http://poker.local:8787`. If a phone can't find that one, use the one made of numbers. You can add the tunnel later and use both, and the script remembers your choice when you update. To close it off again, use `--no-home`.

Good to know:

- Anyone on your Wi-Fi can open the game. They still need your code to join your table.
- Guest Wi-Fi often stops devices from seeing each other. Put everyone on the main one.
- Phones can't install the game or save it for offline play from a home address, because that needs `https`. Playing in the browser works as normal.

## Who can get in

- **Anyone with the address** can open the game, play the bots and open their own table.
- **Only people with your table's code** can join your table. Codes are random, and the server cuts off anyone who keeps guessing.
- **Nobody** gets at the Pi or your home network through the game: the tunnel leads to the game server and nothing else.

To keep strangers out completely, Cloudflare Access can ask visitors for an emailed code before they see anything. It's in the same dashboard. Try the game without it first, because it adds a step for every friend.

## Looking after it

| To | Type this on the Pi |
|---|---|
| Update the game (ends any table being played) | `cd ~/poker && git pull && bash scripts/pi-setup.sh` |
| See if the game is running | `systemctl status poker` |
| See if the tunnel is running | `systemctl status cloudflared` |
| Read the game's recent messages | `journalctl -u poker -n 30` |
| Restart the game | `sudo systemctl restart poker` |
| Take it offline | `sudo systemctl stop cloudflared` |
| Bring it back | `sudo systemctl start cloudflared` |
| Update the Pi (monthly is good) | `sudo apt update && sudo apt full-upgrade -y` |

`q` gets you out of a status screen.

## If something's wrong

- **The address shows a Cloudflare error page (502).** The tunnel works but the game isn't answering. Check `systemctl status poker`, and that the Service URL is `http://localhost:8787`, with `http` and not `https`.
- **The tunnel isn't Healthy (error 1033).** The Pi is off, offline, or `cloudflared` has stopped. Check `systemctl status cloudflared`.
- **Friends on your Wi-Fi can't open the address.** Check they're on the same network and not on mobile data or guest Wi-Fi. On your own computer, let Node.js through if the firewall asks. On the Pi, make sure you ran the script with `--home`.
- **`poker.local` isn't found.** Give the Pi a few more minutes, then look up its address in your router's list of devices and use that instead: `ssh yourname@192.168.1.50`.
- **The build stops with "Killed".** The Pi ran out of memory. Restart it with `sudo reboot` and run the script again before doing anything else.
