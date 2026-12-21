"""Only this isolated process compiles model code. Return neutral geometry."""
import os, sys, ast, json, base64, math, re
from pathlib import Path

if (getattr(os, "getuid", lambda:0)() != 65534 or not Path("/.dockerenv").exists()
        or set(os.listdir("/sys/class/net")) - {"lo"}
        or not os.statvfs("/").f_flag & os.ST_RDONLY):
    raise SystemExit("isolated container required")

import cadquery as cq


def generate(job):
    tree = ast.parse(job["source"])
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.ClassDef, ast.Global, ast.Nonlocal)):
            raise ValueError("Use functions only, no imports")
        if isinstance(node, ast.Attribute) and node.attr.startswith(("_","export","import","save","load")):
            raise ValueError("Forbidden attribute")
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            raise ValueError("Forbidden name")
    allowed = (range, enumerate, zip, int, float, bool, len, list, dict, tuple, sum,
               min, max, abs, round, sorted, reversed, str, ValueError)
    scope = dict(cq=cq, math=math, __builtins__={f.__name__:f for f in allowed})
    exec(compile(tree, "design", "exec"), scope)
    parts = scope["build"](job["values"])
    if type(parts) is not dict or not 1 <= len(parts) <= 12:
        raise ValueError("Return a dictionary of 1-12 components")
    data = {}
    for i,(name, obj) in enumerate(parts.items()):
        if not re.fullmatch("[a-z][a-z0-9_]{0,39}", name):
            raise ValueError("Use lowercase component identifiers")
        shapes = obj.vals() if isinstance(obj,cq.Workplane) else [obj]
        if len(shapes)!=1 or not isinstance(shapes[0],cq.Shape):
            raise ValueError("Expected one shape per component")
        path = Path(str(i)+".brep")
        shapes[0].exportBrep(str(path))
        data[name] = base64.b64encode(path.read_bytes()).decode()
    return {"breps":data}


try:
    result = generate(json.load(sys.stdin))
except Exception as exc:
    result = {"error":type(exc).__name__+" "+str(exc)[:500]}
print("\nRESULT="+json.dumps(result))
