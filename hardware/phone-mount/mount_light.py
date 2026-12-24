"""
Lighter, cheaper versions of the mount: same hinge, hooks and jaw as mount.py.

  python mount_light.py [output-folder]

'compact' hooks on two squares apart instead of four; 'wide' keeps the original
spacing. Both use the light cradle. Neither has been printed or load-tested.
"""
import sys
from pathlib import Path

import cadquery as cq

import mount as m
from mount import *
_cradle=m.cradle
def slimframe(xs_top,xs_bot,col,straps,wall=3,floor=3.5):
    """Same hooks and hinge as mount.frame(); slimmer bars, channelled columns and bottom bar."""
    x0,x1=min(xs_top)-col/2,max(xs_top)+col/2; base,bot=-186,18
    f=box(x0,x1,base,0,0,FT).cut(box(x0+col,x1-col,base+bot,-TOP,-1,FT+1))
    f=f.edges("|Z").fillet(4).faces("<Z or >Z").chamfer(0.8)
    pk=[box(a+wall,a+col-wall,base+bot+4,-TOP-22,floor,FT+1) for a in (x0,x1-col)]
    # pockets in the bottom bar, solid behind each hook
    edges=sorted(xs_bot)
    for a,b in zip(edges,edges[1:]):
        if b-a>30: pk.append(box(a+10,b-10,base+wall,base+bot-wall,floor,FT+1))
    for p in pk: f=f.cut(p.edges("|Z").fillet(1.5))
    for side,width in ((-1,LUG_W),(1,LUG_W+4)):
        a=CX+side*(KNUCKLE_W/2+PLAY); b=a+side*width
        f=f.union(box(min(a,b),max(a,b),PIVOT_Y,-TOP+2,0,FT).union(cq.Workplane("YZ").center(PIVOT_Y,PIVOT_Z).circle(FT/2).extrude(width).translate((min(a,b),0,0))))
    f=f.cut(cq.Workplane("YZ").center(PIVOT_Y,PIVOT_Z).circle(M5/2).extrude(80).translate((CX-40,0,0)))
    for y,xs in ((-32,xs_top),(-176,xs_bot)):
        for x in xs: f=f.union(hook(x,y))
    for x in straps: f=f.cut(box(x-13,x+13,-9,-4,-1,FT+1))
    return f.clean()
wide=lambda: slimframe((-96,96),(-96,-48,48,96),13,(-72,72))
compact=lambda: slimframe((CX-48,CX+48),(CX-48,CX,CX+48),11,(CX-29,CX+29))
def cradle():
    p=_cradle()
    for s in (-1,1):
        a,b=sorted((CX+s*8,CX+s*20)); p=p.cut(box(a,b,-150,-66,0,30).edges("|Z").fillet(3))
    return p.clean()


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "light")
    out.mkdir(exist_ok=True)
    # Stood up, the way they quote cheapest: less base material under each part
    for name, part, axis in (("1-frame-compact", compact(), (1, 0, 0)), ("1-frame-wide", wide(), (1, 0, 0)),
                             ("2-cradle-light", cradle(), (0, 1, 0)), ("3-jaw", m.jaw(), (0, 1, 0))):
        assert part.solids().size() == 1 and part.val().isValid(), name
        part = part.rotate((0, 0, 0), axis, 90)
        b = part.val().BoundingBox()
        part = part.translate((-b.center.x, -b.center.y, -b.zmin))
        cq.exporters.export(part, str(out / f"{name}.step"))
        cq.exporters.export(part, str(out / f"{name}.stl"), tolerance=0.05, angularTolerance=0.2)
        print(f"{name}: {b.xlen:.0f} x {b.ylen:.0f} x {b.zlen:.0f} mm, {part.val().Volume() / 1000:.0f} cm3")
