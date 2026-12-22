"""
Phone mount for cricket netting. Three printed parts: frame, cradle, jaw.

  python mount.py [output-folder]       (needs: pip install cadquery)

Axes, millimetres, as seen by someone standing BEHIND the net looking at the
phone's screen: +x right, +y up, +z towards them. The net lies against z = 0
and the batter is on the -z side.
"""
import sys
from pathlib import Path

import cadquery as cq

# --- what it has to fit ----------------------------------------------------
PHONE_MIN, PHONE_MAX = 62, 92     # phone's short side, including any case
PHONE_THICK = 15                  # including case, not camera bump
MESH = 48                         # netting square; works for about 45-50

# --- frame -----------------------------------------------------------------
FW, FH, FT = 204, 200, 12         # overall width, height, thickness
COL, TOP, BOT = 13, 16, 31        # side column, top bar, bottom bar
HOOK_W, STEM_H, GAP, FINGER_T = 10, 7, 9, 6
FINGER = 28                       # stem top to finger tip
# Row heights are chosen so the lens, about 57 below the top of the frame,
# looks through a square, not at a strand (a little above its middle,
# because the phone tilts down).
HOOK_ROWS = {-32: (-2 * MESH, 2 * MESH), -32 - 3 * MESH: (-2 * MESH, -MESH, MESH, 2 * MESH)}

# --- hinge (M5 bolt). Off-centre so the grip misses the phone's buttons ----
CX, PIVOT_Y, PIVOT_Z = 25, -31, 6
KNUCKLE_W, LUG_W, PLAY = 26, 10, 0.4
M5, NUT_AF = 5.5, 8.3             # clearance hole, M5 hex head across flats

# --- cradle ----------------------------------------------------------------
PLATE_W, PLATE_T = 52, 8
JAW_TOP = 12                      # pivot down to the phone's top edge
BOLT_DROP = 23                    # phone's bottom edge down to the jaw bolt
LIP = 4

# --- rubber band hooks: one band each side pulls the jaw up on to the phone.
# They sit level with the plate, in front of the phone, so no band crosses it.
BAND_Y = PIVOT_Y - 25             # upper hooks: below the hinge wing nut
BAND_DROP = 16                    # phone's bottom edge down to the lower hooks
BAND_IN, BAND_W = 4.5, 7          # plate edge to band, width for the band


def box(x0, x1, y0, y1, z0, z1):
    return cq.Workplane("XY").box(x1 - x0, y1 - y0, z1 - z0, centered=False).translate((x0, y0, z0))


def prism(points_zy, x0, x1):
    """Extrude a (z, y) outline along x."""
    return cq.Workplane("YZ").polyline([(y, z) for z, y in points_zy]).close().extrude(x1 - x0).translate((x0, 0, 0))


def hook(x, y):
    """Goes through a square and drops over the strand. y = top of the stem."""
    x0, x1 = x - HOOK_W / 2, x + HOOK_W / 2
    out = -(GAP + FINGER_T)
    h = prism([
        (1, y), (out + 3, y), (out, y - 3), (out, y - FINGER + 3), (out + 3, y - FINGER),
        (out + FINGER_T - 1, y - FINGER), (out + FINGER_T + 1.5, y - FINGER + 5), # small barb
        (out + FINGER_T, y - FINGER + 9), (out + FINGER_T, y - STEM_H - 2), (out + FINGER_T + 2, y - STEM_H),
        (-3, y - STEM_H), (0, y - STEM_H - 3), (1, y - STEM_H - 3),
    ], x0, x1)
    # Groove that keeps a cable tie from sliding off the finger
    return h.cut(box(x0 - 1, x1 + 1, y - 18, y - 13, out - 1, out + 1.2))


def band_hooks(y, start, z1):
    """A flanged peg either side, `start` mm out from the plate's edges."""
    h = None
    for side in (-1, 1):
        def out(a, b, *rest):
            p, q = (CX + side * (PLATE_W / 2 + d) for d in (a, b))
            return box(min(p, q), max(p, q), *rest)
        far = BAND_IN + BAND_W
        peg = out(start, far + 0.5, y - 4, y + 4, PIVOT_Z + 1, z1).edges("|X").fillet(1.5)
        peg = peg.union(out(far, far + 3, y - 7, y + 7, PIVOT_Z, z1).edges("|X").fillet(1.5))
        h = peg if h is None else h.union(peg)
    return h


def frame():
    w = FW / 2
    f = box(-w, w, -FH, 0, 0, FT).cut(box(-w + COL, w - COL, -FH + BOT, -TOP, -1, FT + 1))
    f = f.edges("|Z").fillet(5)
    f = f.faces("<Z or >Z").chamfer(1)
    # Hinge lugs hang from the top bar
    for side, width in ((-1, LUG_W), (1, LUG_W + 4)):   # wider: keeps the wing nut off the cradle
        a = CX + side * (KNUCKLE_W / 2 + PLAY)
        b = a + side * width
        lug = box(min(a, b), max(a, b), PIVOT_Y, -TOP + 2, 0, FT).union(
            cq.Workplane("YZ").center(PIVOT_Y, PIVOT_Z).circle(FT / 2).extrude(width).translate((min(a, b), 0, 0)))
        f = f.union(lug)
    f = f.cut(cq.Workplane("YZ").center(PIVOT_Y, PIVOT_Z).circle(M5 / 2).extrude(80).translate((CX - 40, 0, 0)))
    for y, xs in HOOK_ROWS.items():
        for x in xs:
            f = f.union(hook(x, y))
            if abs(x) < w - COL:      # side hooks are tied round the column instead
                for hx in (x - HOOK_W / 2 - 2.5, x + HOOK_W / 2 + 2.5):
                    f = f.cut(box(hx - 1.5, hx + 1.5, y - 18.5, y - 12.5, -1, FT + 1))
    f = f.cut(box(-34, 34, -192, -178, -1, FT + 1).edges("|Z").fillet(4))  # saves plastic; strap point
    for x in (-72, 72):                                 # 25mm strap to a rope or post
        f = f.cut(box(x - 13, x + 13, -9, -4, -1, FT + 1))
    return f.clean()


def cradle():
    """Drawn at zero tilt, in frame coordinates."""
    x0, x1 = CX - PLATE_W / 2, CX + PLATE_W / 2
    front, back = PIVOT_Z, PIVOT_Z + PLATE_T
    bolt_hi = PIVOT_Y - JAW_TOP - PHONE_MIN - BOLT_DROP
    bolt_lo = PIVOT_Y - JAW_TOP - PHONE_MAX - BOLT_DROP
    bottom = bolt_lo - M5 / 2 - 5
    grip = PIVOT_Y - JAW_TOP
    p = box(x0, x1, bottom, PIVOT_Y - 6.5, front, back)
    p = p.edges("|Z and <Y").fillet(6)
    k0, k1 = CX - KNUCKLE_W / 2, CX + KNUCKLE_W / 2
    p = p.union(cq.Workplane("YZ").center(PIVOT_Y, PIVOT_Z).circle(6.5).extrude(KNUCKLE_W).translate((k0, 0, 0)))
    p = p.union(prism([(PIVOT_Z, PIVOT_Y), (PIVOT_Z + 6.5, PIVOT_Y), (back, PIVOT_Y - 8), (back, PIVOT_Y - 14), (front, PIVOT_Y - 14)], k0, k1))
    # Fixed top jaw. The sloping inside pushes a phone of any thickness back
    # against the plate as the jaws close.
    end = back + PHONE_THICK
    p = p.union(prism([
        (front, grip + 5.5), (end + 4, grip + 5.5), (end + 4, grip - LIP - 3), (end + 1, grip - LIP - 3),
        (end - 1, grip - 3), (back, grip), (front, grip)], x0, x1))
    # Slot for the lower jaw; its front face captures the bolt head
    cy, length = (bolt_hi + bolt_lo) / 2, bolt_hi - bolt_lo
    p = p.cut(cq.Workplane("XY").center(CX, cy).slot2D(length + M5, M5, 90).extrude(PLATE_T + 2).translate((0, 0, front - 1)))
    p = p.cut(box(CX - M5 / 2, CX + M5 / 2, bolt_hi, bolt_hi + 18, front + 4, back + 1))  # room for the jaw's key
    ch = NUT_AF / 2
    p = p.cut(box(CX - ch, CX + ch, bolt_lo - 5, bolt_hi + 5, front - 1, front + 4))
    p = p.cut(cq.Workplane("YZ").center(PIVOT_Y, PIVOT_Z).circle(M5 / 2).extrude(80).translate((CX - 40, 0, 0)))
    p = p.union(band_hooks(BAND_Y, -2, back - 0.5))
    # Hole for a safety cord
    p = p.cut(cq.Workplane("XY").center(x1 - 8, bottom + 8).circle(2.5).extrude(40))
    return p.clean()


def jaw(phone=PHONE_MIN):
    """Placed for a phone whose short side is `phone`."""
    x0, x1 = CX - PLATE_W / 2, CX + PLATE_W / 2
    back = PIVOT_Z + PLATE_T
    top = PIVOT_Y - JAW_TOP - phone
    end = back + PHONE_THICK
    j = prism([
        (back + 0.3, top), (end - 1, top + 3), (end + 1, top + LIP + 3), (end + 4, top + LIP + 3),
        (end + 4, top - 4), (end + 1, top - 7), (back + 9, top - 7), (back + 7, top - 9),
        (back + 7, top - BOLT_DROP - 13), (back + 0.3, top - BOLT_DROP - 13)], x0, x1)
    y = top - BOLT_DROP
    j = j.union(box(CX - 2.5, CX + 2.5, y + 5, y + 17, back - 3, back + 1))  # key: stops it twisting in the slot
    # Ears reach forward past the plate's edges to carry the lower band hooks
    for a, b in ((x0 - BAND_IN, x0 - 0.5), (x1 + 0.5, x1 + BAND_IN)):
        j = j.union(box(a, b, top - BAND_DROP - 8, top - BAND_DROP + 8, PIVOT_Z + 1, back + 7))
    for a, b in ((x0 - BAND_IN, x0 + 1), (x1 - 1, x1 + BAND_IN)):
        j = j.union(box(a, b, top - BAND_DROP - 8, top - BAND_DROP + 8, back + 0.3, back + 7))
    j = j.union(band_hooks(top - BAND_DROP, BAND_IN - 1, back))
    j = j.cut(cq.Workplane("XY").center(CX, y).circle(M5 / 2).extrude(60))
    return j.clean()


def tilt(part, degrees):
    """Positive = phone looks down the pitch (bottom swings towards the user)."""
    return part.rotate((0, PIVOT_Y, PIVOT_Z), (1, PIVOT_Y, PIVOT_Z), -degrees)


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent)
    for name, part in {"1-frame": frame(), "2-cradle": cradle(), "3-jaw": jaw()}.items():
        solid = part.val()
        assert part.solids().size() == 1 and solid.isValid(), name
        b = solid.BoundingBox()
        part = part.translate((-b.center.x, -b.center.y, -b.zmin))
        cq.exporters.export(part, str(out / f"{name}.step"))
        cq.exporters.export(part, str(out / f"{name}.stl"), tolerance=0.05, angularTolerance=0.2)
        print(f"{name}: {b.xlen:.0f} x {b.ylen:.0f} x {b.zlen:.0f} mm, {solid.Volume() / 1000:.0f} cm3")
