# Gota Mobile

A mobile-first real-time cell arena inspired by classic browser cell games. Built with Canvas, Node.js and WebSockets.

## Features
- Shared multiplayer arena with live server state
- Mobile virtual joystick
- Dedicated Split, Max Split and Feed controls
- Large 9,000 × 9,000 world
- Up to 256 cells per player
- Responsive canvas camera and minimap

## Run locally
```bash
npm install
npm start
```
Open http://localhost:3000 in multiple browser tabs or devices on the same network.

## Deploy
This repository includes a Render Blueprint in `render.yaml`. Create a new Render web service from this GitHub repository. Once deployed, share its HTTPS URL with friends.

## Notes
This is the first playable foundation. It uses server-authoritative movement and collision updates, with room for subsequent tuning of split momentum, mass decay, cell merging, anti-cheat and scale.
