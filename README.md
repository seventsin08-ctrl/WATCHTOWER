# Gather

A free, self-hosted meeting app with password-protected rooms, browser-to-browser video, room chat, shared notes, tasks, and a per-person light or dark theme.

## Deploy on Render

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint** and select the repository. Render reads [`render.yaml`](render.yaml), installs the locked dependencies, and starts the web service.
3. Open the generated `https://…onrender.com` address. Create a room and share that address and its five-digit password with guests.

The app serves the website and WebSocket signaling on the same Render web service. HTTPS and secure WebSockets are automatic on the Render URL, which also allows browsers to request camera and microphone access. Each person grants those permissions in their own browser. A free web service may take a little time to wake after inactivity. Clients retry dropped connections, and a room stays available for 45 seconds while its host reconnects.

## What persists

Rooms run on a single service instance and are held in memory. Chat, notes, and tasks update live for everyone connected to that room. The room ends and its content is cleared when its host leaves, or when Render restarts, redeploys, or suspends the free instance. A small free Render deployment does not include durable room storage; preserving rooms across restarts would require adding an external database. Do not use the five-digit password for sensitive meetings.

## Video connectivity

Video and audio use peer-to-peer WebRTC with a public STUN service. Render provides the secure page and room signaling; it does not relay media. Most networks can connect directly, but restrictive firewalls or carrier-grade NAT may require a TURN relay, which is not included. The room supports up to 12 participants.

## Run locally

With Node.js 18 or newer:

```sh
npm ci
npm start
```

Then open `http://localhost:3000`. The server uses Render’s `PORT` setting when deployed and defaults to port 3000 locally.
