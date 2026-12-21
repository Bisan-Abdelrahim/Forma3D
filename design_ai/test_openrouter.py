"""No live generation or keys needed."""
import unittest
from unittest.mock import patch
import json
import uuid
from . import openrouter as app
from . import openrouter_provider as api

BLOCK = dict(name="Calibration coupon", requirements=["Verify millimeters"],
             parameters=[dict(name="width",unit="mm",value=20,low=10,high=50)],
             source='def build(p): return {"block":cq.Workplane("XY").box(p["width"],30,40)}')


def folder():
    path=app.RUNS/("test-"+uuid.uuid4().hex[:10])
    path.mkdir(parents=True)
    return path


class Policy(unittest.TestCase):
    def test_account_stop(self):
        for message in ("Rate limit exceeded: free-models-per-day","Too many requests"):
            with self.assertRaises(api.Stop) as e:
                api.failure(429,dict(message=message),None,{})
            self.assertNotIsInstance(e.exception,api.Unavailable)

    def test_order(self):
        def send(path,body,entry):
            entry["post_attempted"]=True
            self.assertEqual(body["provider"]["max_price"]["prompt"],0)
            self.assertFalse(body["provider"]["allow_fallbacks"])
            if body["model"]==api.MODEL:
                api.failure(429,dict(message="rate-limited upstream"),"5",entry)
            return dict(model=body["model"],provider="test",usage=dict(cost=0,total_tokens=10),
                        choices=[dict(finish_reason="stop",message=dict(content="ok"))])
        ledger=[]
        with patch.object(api,"catalog",return_value=dict(endpoint="test",provider="test",json_mode=True)), \
                patch.object(api,"request",side_effect=send), patch.object(api.time,"sleep") as wait:
            self.assertEqual(api.complete([],ledger),"ok")
            wait.assert_called_once_with(5)
            self.assertEqual([e["model"] for e in ledger],api.MODELS[:2])
            self.assertEqual(ledger[-1]["actual_model"],api.MODELS[1])

    def test_prices(self):
        good={"prompt":"0","completion":"0"}
        self.assertTrue(api.free({"pricing":good}))
        for extra in ({"request":"0.001"},{"image":-1},{"prompt":None},{"completion":"NaN"}):
            self.assertFalse(api.free({"pricing":good|extra}))
        self.assertFalse(api.free({"pricing":{"completion":"0"}}))

    def test_rate_limit(self):
        with patch.object(api,"complete",side_effect=api.Stop("HTTP 429")) as call:
            with self.assertRaises(api.Stop):
                app.generate(folder(),dict(prompt="test",case=0,attempts=[]),[])
            self.assertEqual(call.call_count,1)

    def test_repairs(self):
        def invalid(messages, ledger):
            ledger.append({})
            return "{}"
        with patch.object(api,"complete",side_effect=invalid) as call:
            row=dict(prompt="test",case=0,attempts=[])
            app.generate(folder(),row,[])
            self.assertEqual(call.call_count,3)
            self.assertEqual(row["status"],"failed")

    def test_reject_bound(self):
        with self.assertRaises(ValueError):
            app.Design.model_validate(dict(BLOCK,parameters=[dict(BLOCK["parameters"][0],value=55)]))

    def test_endpoint(self):
        model=dict(id=api.MODEL,pricing=dict(prompt=0,completion=0))
        endpoint=dict(tag="decart/fp4",status=0,pricing=dict(prompt=0,completion=1))
        with patch.object(api,"request",side_effect=[dict(data=[model]),
                dict(data=dict(id=api.MODEL,endpoints=[endpoint]))]) as call:
            with self.assertRaises(api.Stop):
                api.catalog()
            self.assertEqual(call.call_count,2)


class OfflineDocker(unittest.TestCase):
    def test_forbidden(self):
        result=app.invoke(folder(),dict(mode="generate",source="import os",values={}))
        self.assertIn("no imports",result["error"])

    def test_edit(self):
        root=folder()
        print(root,flush=True)
        result=app.evaluate(root/"coupon",app.Design.model_validate(BLOCK),0)
        self.assertEqual(result["issues"],[])
        self.assertAlmostEqual(result["volume"],24000)
        self.assertAlmostEqual(result["edit"]["volume"],25200)
        for p in (root/"coupon",root/"coupon"/"edited"):
            self.assertTrue((p/"model.png").read_bytes().startswith(b"\x89PNG"))
            checks=json.loads((p/"validation.json").read_text())
            self.assertTrue(checks["step_valid"] and checks["stl_valid"])


if __name__=="__main__":
    unittest.main()
