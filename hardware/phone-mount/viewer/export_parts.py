"""Writes parts.js (the three parts, in place) for index.html. Run after changing mount.py."""
import base64, sys, tempfile
from pathlib import Path
here = Path(__file__).parent
sys.path.insert(0, str(here.parent)); sys.dont_write_bytecode = True
import cadquery as cq
import mount
out = {}
for name, part in {"frame": mount.frame(), "cradle": mount.cradle(), "jaw": mount.jaw()}.items():
    f = Path(tempfile.mkdtemp()) / "p.stl"
    part.val().exportStl(str(f), tolerance=0.08, angularTolerance=0.25, ascii=False)
    out[name] = base64.b64encode(f.read_bytes()).decode()
(here / "parts.js").write_text("window.PARTS = {\n" + ",\n".join(f'{k}: "{v}"' for k, v in out.items()) + "\n}\n")
print({k: len(v) for k, v in out.items()})
