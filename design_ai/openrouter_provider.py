"""One verified endpoint per model, one pass per generation or repair."""
import time
from email.utils import parsedate_to_datetime
import os, json, http.client
from decimal import Decimal
from pathlib import Path
from dotenv import load_dotenv

MODELS = ["z-ai/glm-5.3:free","nvidia/nemotron-3-ultra-550b-a55b:free","nvidia/nemotron-3.5-super-vl:free","prime-intellect/intellect-4:free","google/gemma-4-31b-it:free","google/gemma-4-26b-a4b-it:free"]
MODEL = MODELS[0]
COOLDOWN = {}


class Stop(RuntimeError):
    pass


class Unavailable(Stop):
    pass


def failure(status, error, retry, entry):
    message = str(error.get("message","")).lower()
    meta = error.get("metadata") or {}
    provider = str(meta.get("provider_name") or "").lower()
    account = any(x in message for x in ("free-models", "free models", "per day",
        "daily", "account", "credits", "quota", "per minute", "per_min", "api key",
        "free requests", "user limit", "free-tier", "free tier"))
    upstream = (provider not in ("","openrouter") or "upstream" in message
                or "provider returned error" in message)
    entry["status"] = status
    if retry is not None:
        try:
            seconds = int(retry)
        except ValueError:
            seconds = parsedate_to_datetime(retry).timestamp()-time.time()
        entry["retry_after_seconds"] = max(0,seconds)
    if account or (status == 429 and not upstream):
        entry["scope"] = "account" if account else "unknown"
        raise Stop(f"HTTP {status} {entry['scope']} limit; stopped")
    if status in (404,408,429,500,502,503,504,529) or (upstream and 500<=status<600):
        entry["scope"]="provider"
        raise Unavailable(f"HTTP {status}")
    raise Stop(f"OpenRouter HTTP {status}")


def check(condition, message):
    if not condition:
        raise Stop(message)


def request(path, body=None, entry=None):
    headers = {}
    if body is not None:
        load_dotenv(Path(__file__).resolve().parents[1]/"backend"/".env",
                    interpolate=False, override=False)
        key = os.environ.get("OPENROUTER_API_KEY", "").strip()
        check(key, "Missing backend OPENROUTER_API_KEY")
        headers = {"Authorization": "Bearer "+key, "Content-Type": "application/json"}
    conn = http.client.HTTPSConnection("openrouter.ai", timeout=180)
    try:
        if entry is not None:
            entry["post_attempted"] = True
        conn.request("GET" if body is None else "POST", "/api/v1/"+path,
                     None if body is None else json.dumps(body), headers)
        response = conn.getresponse()

        raw = response.read(16000001)
        check(len(raw) <= 16000000, "Response too large")
        try:
            data = json.loads(raw, parse_float=Decimal)
        except ValueError:
            if response.status == 200:
                raise
            data = {}
        if body is not None and (response.status != 200 or "error" in data):
            error = data.get("error") or {}
            status = response.status if response.status != 200 else int(error.get("code",500))
            failure(status,error,response.getheader("Retry-After"),entry)
        check(response.status == 200, f"OpenRouter HTTP {response.status}")
        check(isinstance(data, dict) and "error" not in data, "Provider error")
        if body is not None:
            check(key not in str(data), "Rejected sensitive response")
        return data
    except Stop:
        raise
    except (TimeoutError, ConnectionResetError, http.client.IncompleteRead, http.client.RemoteDisconnected):
        if body is not None:
            raise Unavailable("Provider connection interrupted") from None
        raise Stop("Pricing check interrupted") from None
    except Exception:
        raise Stop("OpenRouter transport or response failure") from None
    finally:
        conn.close()


def zero(value):
    try:
        return Decimal(str(value)).is_zero()
    except ArithmeticError:
        return False


def free(row):
    p = row.get("pricing") or {}
    return {"prompt", "completion"} <= p.keys() and all(map(zero, p.values()))


def catalog(model=MODEL):
    check(model in MODELS and model.endswith(":free"), "Model outside allowlist")
    rows = request("models")["data"]
    if sum(r["id"]==model and free(r) for r in rows)!=1:
        raise Unavailable("Free model unavailable")
    info = request("models/"+model+"/endpoints")["data"]
    check(info["id"]==model,"Unexpected catalog model")
    endpoints = info["endpoints"]
    for e in endpoints:
        tag=e.get("tag")
        if (not tag or not free(e) or e.get("status")!=0 or
            sum(other.get("tag")==tag for other in endpoints)!=1):
            continue
        if COOLDOWN.get(tag,0)>time.time():
            continue
        return dict(model=model,endpoint=tag,provider=e["provider_name"],
                    reasoning="reasoning" in e.get("supported_parameters",[]),
                    json_mode="response_format" in e.get("supported_parameters",[]),
                    pricing={k:str(v) for k,v in e["pricing"].items()})
    raise Unavailable("Free endpoint unavailable or cooling down")


def complete(messages, ledger):
    for model in MODELS:
        entry=dict(model=model,post_attempted=False)
        ledger.append(entry)
        try:
            entry.update(catalog(model))
            body=dict(model=model,messages=messages,max_tokens=12000,stream=False,
                provider=dict(only=[entry["endpoint"]],allow_fallbacks=False,
                    require_parameters=True,max_price=dict(prompt=0,completion=0,request=0)))
            if entry["json_mode"]:
                body["response_format"]={"type":"json_object"}
            if entry.get("reasoning"):
                body["reasoning"]={"max_tokens":2048}
            reply=request("chat/completions",body,entry)
        except Unavailable as exc:
            entry["reason"]=str(exc)
            if entry["post_attempted"]:
                delay=entry.get("retry_after_seconds",0)
                COOLDOWN[entry["endpoint"]]=time.time()+delay
                if 0<delay<=10:
                    time.sleep(delay)
            continue
        usage=reply.get("usage") or {}
        check(zero(usage.get("cost")) and not usage.get("is_byok"),"Unverified cost")
        entry.update(cost=0,tokens=int(usage["total_tokens"]))
        check(reply.get("model")==model and
              reply.get("provider","").lower()==entry["provider"].lower(),
              "Unexpected provider or model")
        entry["actual_model"]=model
        choice=reply["choices"][0]
        if choice.get("finish_reason") in ("error","length"):
            entry["reason"]=choice["finish_reason"]
            continue
        check(choice["finish_reason"]=="stop","Incomplete generation")
        return choice["message"]["content"]
    raise Unavailable("No verified free route remaining")
