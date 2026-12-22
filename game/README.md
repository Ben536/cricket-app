# Stick nets

A batting game that doubles as a tracker test. The scene is drawn from where the
phone hangs on the net; every frame goes through the app's real `ShotDetector`
(in a worker) and the reading is scored by the app's real fielding engine.

`npm run game:build` writes `game/dist`; serve that folder to play.

`ball.js` flight, bowling and batting physics. `score.ts` scoring through the
engine. `worker.ts` the tracker. `main.js` drawing, controls and the innings.
