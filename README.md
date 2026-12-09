# Gota Mobile

A mobile-first multiplayer cell arena built with Canvas, Node.js and WebSockets.

## Gameplay rules

- Gota-style cell movement: smaller cells move faster and every split cell steers independently toward the player's aim point.
- Split launches half-mass cells; cells merge automatically after a mass-scaled delay.
- Ejected mass is the only loose collectible mass. There are no ordinary food pellets.
- Feeding viruses with ejected mass launches additional viruses; large cells that hit viruses are split into fragments.
- Players can eat sufficiently smaller opponents.
- Up to 256 cells per player.
- Shared server-authoritative multiplayer arena, mobile joystick, Split, Max Split, Feed, zoom and live top-five leaderboard.

## Run locally

```bash
npm install
npm start
```

Open http://localhost:3000 in multiple browser tabs or devices on the same network.

## Deploy

This repository includes a Render Blueprint in `render.yaml`. Create a Render web service from this GitHub repository. Once deployed, share its HTTPS URL with friends.

## Physics note

The server uses a Gota-inspired implementation based on observable gameplay rules. Gota.io's private server constants and source code are not available here, so numeric physics values are independently tuned rather than claimed as an exact extraction.
