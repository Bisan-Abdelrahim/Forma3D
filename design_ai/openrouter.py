"""Backend CLI. All generated Python stays data on this host."""
import argparse
import base64
import html
import json
import math
import time
import uuid
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, Field, ConfigDict, ValidationError, model_validator
from . import openrouter_provider as api
from .sandbox import ROOT, invoke, save

RUNS = ROOT/"openrouter_runs"
PROMPTS = [
    "I want a square-shaped phone holder with a long base.",
    "Design a small jewelry box with three compartments and a sliding lid.",
    "Create a minimalist headphone stand with a wide base and a cable organizer.",
    "Design a desk organizer with a pen compartment and an accessory tray.",
    "Create a rounded plant pot with a separate drainage tray.",
]
SYSTEM = """Design a manufacturable, usable product. Infer realistic dimensions and
functional constraints without asking questions. Return one JSON object with
name (string), requirements (nonempty array of strings), parameters (array of
objects with name, value, low, high, unit), source (complete CadQuery 2.8 Python
source string). Use snake_case identifiers. First parameter is a primary editable
dimension in mm with room to increase by 5%. Use parameters throughout.
Define build(p) where p maps names to numbers. cq and math already exist.
No imports, file access, exports, introspection, or show_object. Ordinary Python
functions, loops, numeric builtins and CadQuery operations allowed. Return a dict
mapping lowercase part identifiers to one valid connected solid or Workplane each.
Fuse integral features. Place moving parts separately in assembled position with
clearances and no overlap. Z up, front -Y, width X, depth Y. Use body and lid for
a sliding closure with travel along X, pot and tray for a planter assembly.
Provide genuine cavities, supports, retention, access and passages as appropriate.
Use robust boolean cuts with overtravel. Avoid cosmetic complexity."""


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Parameter(Strict):
    name: str = Field(pattern=r"^[a-z][a-z0-9_]{0,39}$")
    unit: str = Field(min_length=1,max_length=20)
    value: float
    low: float
    high: float


class Design(Strict):
    name: str = Field(min_length=1,max_length=120)
    requirements: list[Annotated[str,Field(min_length=1)]] = Field(min_length=1)
    parameters: list[Parameter] = Field(min_length=1,max_length=80)
    source: str = Field(min_length=10,max_length=40000)

    @model_validator(mode="after")
    def valid(self):
        if len({p.name for p in self.parameters})!=len(self.parameters):
            raise ValueError("Duplicate parameter")
        for p in self.parameters:
            if not p.low<=p.value<=p.high or p.low>=p.high:
                raise ValueError("Invalid bounds for "+p.name)
        return self


def render(folder, design, case):
    folder.mkdir(parents=True,exist_ok=False)
    save(folder,"design.json",design.model_dump())
    (folder/"design.py.txt").write_text(design.source,encoding="utf8")
    raw = invoke(folder,dict(mode="generate",source=design.source,
                             values={p.name:p.value for p in design.parameters}))
    if "breps" not in raw:
        result = {"issues":[str(raw.get("error","No geometry"))[:500]]}
    else:
        rel = ([dict(kind="slide_x",a="lid",b="body")]
               if case==2 and set(raw["breps"])=={"lid","body"} else [])
        result = invoke(folder,dict(mode="measure",parameters={},case=case,
                                    components=raw["breps"],relationships=rel))
        issues = result.setdefault("issues",[])
        if not (result.get("step_valid") and result.get("stl_valid")):
            issues.append("Export or independent validation failed")
        if case and not result.get("checks"):
            issues.append("No functional evidence")
        if (folder/"model.stl").exists():
            view = invoke(folder,dict(mode="topology",input=base64.b64encode(
                (folder/"model.stl").read_bytes()).decode()))
            if not (folder/"model.png").exists():
                issues.append("Preview unavailable")
            result["topology"]=view
    save(folder,"validation.json",result)
    return result


def evaluate(folder, design, case):
    first=render(folder,design,case)
    if first["issues"]:
        return first
    updated=design.model_copy(deep=True)
    p=updated.parameters[0]
    if p.unit!="mm" or p.value<=0 or p.value*1.05>p.high+1e-9:
        first["issues"].append("First dimension needs 5% headroom in mm")
    else:
        p.value=min(p.high,p.value*1.05)
        edit=render(folder/"edited",updated,case)
        first["edit"]={"parameter":p.name,"value":p.value,"issues":edit["issues"],
                       "dimensions":edit.get("dimensions"),"volume":edit.get("volume")}
        if edit["issues"]:
            first["issues"].append("Edited model failed: "+str(edit["issues"]))
        elif all(math.isclose(a,b,rel_tol=1e-5) for a,b in zip(
                first["dimensions"]+[first["volume"]],edit["dimensions"]+[edit["volume"]])):
            first["issues"].append("Edit did not change dimensions or volume")
    save(folder,"assessment.json",first)
    return first


def generate(root,row,ledger):
    messages=[dict(role="system",content=SYSTEM),dict(role="user",content=row["prompt"])]
    for n in range(3):
        start=time.monotonic()
        before=len(ledger)
        try:
            text=api.complete(messages,ledger)
        finally:
            for event in ledger[before:]:
                event.update(case=row["case"],attempt=n+1)
        ledger[-1]["seconds"]=round(time.monotonic()-start,2)
        folder=root/f"case{row['case']}-attempt{n+1}"
        row["attempts"].append(folder.name)
        row.update(status="failed",issues=[])
        try:
            design=Design.model_validate_json(text)
        except ValidationError as exc:
            folder.mkdir()
            (folder/"response.txt").write_text(text,encoding="utf8")
            feedback={"issues":[str(e["loc"])+" "+e["msg"][:200] for e in exc.errors()[:8]]}
        else:
            check=evaluate(folder,design,row["case"])
            feedback={k:check.get(k) for k in ("issues","checks","dimensions","relations","edit")}
            feedback["parts"]={k:{a:b for a,b in v.items() if a!="levels"}
                               for k,v in check.get("parts",{}).items()}
        row["issues"]=feedback["issues"]
        if not row["issues"]:
            row["status"]="geometric checks passed; functional review required"
            return
        messages.extend([dict(role="assistant",content=text),
                         dict(role="user",content="Repair and return full JSON. Measured feedback: "
                              +json.dumps(feedback)[:5000])])


def gallery(root, report):
    save(root,"report.json",report)
    page=['<!doctype html><meta charset="utf-8"><title>Forma3D review</title>',
          '<style>body{max-width:900px;margin:auto;font:17px system-ui;color:#233147}'
          'article{border-top:1px solid #ccc;padding:1em}img{max-width:46%}</style>',
          '<h1>Forma3D · CAD review</h1><a href="report.json">Usage and results</a>',
          '<p>'+html.escape(report.get("stop",""))+'</p>']
    for row in report["cases"]:
        page.append("<article><h2>"+html.escape(row["prompt"])+"</h2>"+
                    html.escape(row["status"]+" "+" / ".join(row.get("issues",[]))))
        for attempt in row["attempts"]:
            for sub in (attempt,attempt+"/edited"):
                folder=root/sub
                if not folder.exists():
                    continue
                page.append("<p>"+sub+" ")
                for f in ("validation.json","design.json","model.step","model.stl","assessment.json"):
                    if (folder/f).exists():
                        page.append(f'<a href="{sub}/{f}">{f}</a> ')
                if (folder/"model.png").exists():
                    page.append(f'<br><img src="{sub}/model.png" alt="{sub}">')
                page.append("</p>")
        page.append("</article>")
    (root/"index.html").write_text("\n".join(page),encoding="utf8")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["catalog","demo","generate","edit"])
    parser.add_argument("argument",nargs="?")
    parser.add_argument("changes",nargs="*")
    args=parser.parse_args()
    if args.action=="catalog":
        print(api.catalog())
        return
    root=RUNS/uuid.uuid4().hex[:12]
    root.mkdir(parents=True)
    print(root,flush=True)
    if args.action=="edit":
        path=Path(args.argument).resolve()
        if not path.is_relative_to(RUNS.resolve()) or path.name!="design.json" or not args.changes:
            parser.error("Provide a run design.json and name=value edits")
        data=json.loads(path.read_text(encoding="utf8"))
        params={p["name"]:p for p in data["parameters"]}
        for item in args.changes:
            k,v=item.split("=",1)
            params[k]["value"]=float(v)
        case=next((i for i in range(1,6) if any(
            s.startswith(f"case{i}-attempt") for s in path.parts)),0)
        result=render(root/f"case{case}-attempt1",Design.model_validate(data),case)
        print("Validation issues",len(result["issues"]))
        raise SystemExit(bool(result["issues"]))
    if args.action=="generate" and not args.argument:
        parser.error("Prompt required")
    prompts=enumerate(PROMPTS,1) if args.action=="demo" else [(0,args.argument)]
    report=dict(model_order=api.MODELS,usage=[],cases=[dict(case=i,prompt=p,status="not run",attempts=[])
                                               for i,p in prompts])
    try:
        for row in report["cases"]:
            try:
                generate(root,row,report["usage"])
            except api.Unavailable as exc:
                row["status"]="blocked"
                row.setdefault("issues",[]).append(str(exc))
                gallery(root,report)
                if row is not report["cases"][-1]:
                    time.sleep(30)
                continue
            gallery(root,report)
    except api.Stop as exc:
        report["stop"]=str(exc)
    except Exception as exc:
        report["stop"]="Stopped safely: "+type(exc).__name__
    finally:
        gallery(root,report)
    print(report.get("stop","Finished geometric checks"),root/"index.html")
    if "stop" in report or any(r["status"] in ("failed","blocked") for r in report["cases"]):
        raise SystemExit(1)


if __name__=="__main__":
    main()
