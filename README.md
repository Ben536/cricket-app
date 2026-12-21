# CricketCam

Nets practice, scored by your phone's camera. It tracks the ball off the bat,
works out speed, direction and height, plays the shot against a field you set,
and reads out the result. Everything runs on the phone; video never leaves it.

## Use it

1. Put the phone on a tripod 3-8 m behind the batter's stumps, about head
   height, looking down the pitch. Landscape is best. It must not move.
2. Open the app over **https**, tap **Camera**, then **Start camera**.
3. **Mark the pitch**: line up each corner it asks for, skipping any you can't see.
4. Check the gold lines sit on the real stumps and creases, then start.

Shots it is sure of are scored and spoken. If it is unsure it asks. Dot, wide,
no ball, out and undo are on the same screen. **Test with a saved video** runs
the same tracking on a clip without touching the score.

## Accuracy

Simulated only, so far. Geometry (`npm run accuracy`, 60 fps, realistic tapping
and ball-position error):

| Phone position | Speed error, median (90th pct) | Direction |
|---|---|---|
| 5 m behind the stumps | 2.6% (6.4%) | 0.3 (0.8) degrees |
| Bowler's end, 16 m from the batter | 2.6% (6.3%) | 1.1 (3.0) degrees |

Expect worse on real video until it has been tuned on some.

## Limits

- Needs about 60 frames a second and good light. Dim indoor nets blur the ball.
- A ball the same colour as what is behind it cannot be seen.
- Fine edges may be followed as one path with the delivery and missed.
- Blocks and shots under 15 km/h are ignored; score those by hand.
- Moving the phone or turning it means marking the pitch again.

## Develop

`npm ci`, `npm run dev`, `npm run check`. See `CLAUDE.md` for how it works.
