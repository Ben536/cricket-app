# Net phone mount

Hangs a phone on the outside of the netting behind the batter, looking down the
pitch through one square. Fits phones 62-88 mm across the short side and up to
15 mm thick, case included. Netting squares about 45-50 mm.

## Print

One each of `1-frame`, `2-cradle`, `3-jaw` (STEP or STL, millimetres).
Largest part 204 x 204 x 27 mm.

- Material: PETG or ASA (outdoor), or nylon (SLS/MJF). Not PLA: it softens in a hot car.
- FDM: 0.2 mm layers, 4 walls, 40% infill. Frame flat on its back with supports under
  the hooks; cradle and jaw on their sides with supports, so the layers run along the grips.

## Also needed

- Hinge: M5 x 60 bolt, 2 washers, wing nut
- Jaw: M5 x 25 hex-head bolt, washer, wing nut
- 2 rubber bands about 50 mm long and 6 mm wide (size 61)
- 6 cable ties up to 4.8 mm wide, a 25 mm strap or bungee, a cord for the safety hole
- Thin self-adhesive rubber or foam for the jaws and plate

## Fit

1. Cradle between the frame's lugs, long bolt in from the wide side, wing nut on the short side.
2. Short bolt through the cradle slot from the net side, then jaw, washer, wing nut.
   Loop a rubber band over the upper and lower hooks on each side.
3. From OUTSIDE the net, push all six hooks through and let them drop over the strands.
4. Cable-tie each hook shut. Strap the top slots to the net's top rope or a post.
5. Phone sideways, screen towards you, camera end to your LEFT, lenses in the upper corner.
   Pull the jaw down, put the phone in and let the bands close it. Slide the phone until
   the lens is mid-square, tighten the jaw's wing nut, tie on the safety cord.
   The bands hold the phone while you adjust it; the wing nut is the lock.
6. Tilt down 10-20 degrees until both sets of stumps are in shot; tighten.

Never hang it where a missed ball can hit it: go above head height or well to one
side of the stumps. The netting stops a ball but moves when it does.

`mount.py` is the parametric source; change `MESH` for other netting, then run
`viewer/export_parts.py` to update the 3D viewer in `viewer/`.

## Lighter versions

`mount_light.py` makes two cheaper sets, in `light/`. They use the same hinge, jaw, bolts
and bands. Neither has been printed or load-tested.

- **Compact**: hooks two squares apart, 107 mm wide. Fits a standard resin printer. May
  twist more on the net than the wide ones.
- **Wide**: the original hook spacing with slimmer bars.

The PETG/ASA settings above are for filament printers. For resin, use a tough resin.
