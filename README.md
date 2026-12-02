# Poke My Face

Your webcam portrait as a cloud of particles on the big screen, while friends scan a QR code and blast holes in it from their phones.

[![demo](https://img.shields.io/badge/demo-live-brightgreen)](https://bella.taile86535.ts.net:10000/poke-my-face/)

**[Try it live](https://bella.taile86535.ts.net:10000/poke-my-face/)** ([without a camera](https://bella.taile86535.ts.net:10000/poke-my-face/?demo)). It runs on a home server, so it is only up while that is.

![The demo face being poked by two players](assets/poked.png)

*The built-in demo face, poked by two simulated phones.*

## Tech stack

- **three.js**: particle rendering, with the physics running on the GPU (`GPUComputationRenderer`)
- **MediaPipe Image Segmenter** (selfie multiclass model): cuts the person out of the webcam frame
- **React + TypeScript + Vite**: the big screen and the phone controller
- **Node + `ws`**: a small relay between phones and the screen

## Architecture

```
phone (touch pad) ==pokes, ~30/s, direct (WebRTC)==> big screen
                  --setup, and pokes as fallback--> relay (rooms) --> big screen
                                                      webcam -> person mask
                                                      GPU: spring physics -> particles
```

- **Video never leaves the big screen.** Phones send only pad coordinates; the relay never sees a frame.
- **Pokes go straight from phone to screen when they can.** A WebRTC data channel (unordered, no resends) is set up through the relay. If no direct path opens, for example on networks that block it, pokes keep going through the relay. There is no TURN server.
- **Physics lives on the GPU.** Each particle's offset and velocity sit in a float texture that a fragment shader updates every frame. A poke is a short-lived force; a damped spring pulls particles home.
- **The relay does little on purpose.** Four-character room codes, 12 phones per room, 60 messages per second per phone, 512-byte message cap, and a token so only the original screen can reclaim its room after a reload.
- **Quality adjusts itself.** Particle count steps down after sustained slow frames and back up when there is headroom and nobody is poking.

## Features

- Scan a QR code to join; no app or account
- Each player gets a colour, shown as a ring where they are poking
- Taps burst, swipes drag particles along
- Mouse poking on the big screen, for playing alone
- A drawn demo face when there is no camera (or with `?demo`)
- Cut-out cleanup (flicker smoothing, small detached blobs removed) with a strictness slider
- Show or hide the QR code; small screens start with it hidden
- Touch devices start with the lighter cut-out model, with a button to switch

## Setup

Needs Node 24 or newer.

```bash
npm install
npm run build
npm start          # http://localhost:8787
```

Open that address on the computer with the camera. Phones on the same Wi-Fi scan the QR code. If they cannot connect, allow Node through the computer's firewall for private networks.

- `npm run dev`: development server on http://localhost:5188
- `npm test`: relay, quality-control and mask-cleanup tests
- `?n=160|240|320|400|480`: lock the particle grid width
- `?model=fast`: use the much smaller selfie model (it tends to keep chairs); the default `sharp` model on computers is about 16 MB
- `?mask=640`: cut-out resolution (default 256)
- `PUBLIC_URL=https://your.host/path npm start`: override the address put in the QR code (normally the screen's own address is right)

The camera only works on `localhost` or HTTPS. The segmentation runtime and model load from jsDelivr and Google's model storage the first time the camera starts, so the camera mode needs internet access.

## Hosting

```bash
docker compose up -d --build   # listens on 127.0.0.1:8210
```

Put an HTTPS reverse proxy or tunnel in front; the camera needs HTTPS anywhere but `localhost`. The app works at a domain root or under a path prefix that the proxy strips. [`deploy/Caddyfile.snippet`](deploy/Caddyfile.snippet) shows the Caddy route for `/poke-my-face/`.

Each visitor's own browser does the camera and particle work, so the server only relays pokes. There are no accounts: anyone who has a room code can poke that room.

**Privacy:** a direct connection lets the screen and each phone learn the other's IP address, and by default both ask Google's public STUN server to help them connect. Share room codes with people you trust. Open the screen with `?direct=off` to keep everything on the relay, or set `STUN_URL=` (empty) to limit direct connections to the local network.
