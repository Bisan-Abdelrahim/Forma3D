import os
import time
import uuid
from typing import List, Optional

import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from transformers import AutoTokenizer, AutoModelForCausalLM, BitsAndBytesConfig
from peft import PeftModel


BASE_MODEL = os.getenv("FORMA3D_BASE_MODEL", "Qwen/Qwen3-4B-Instruct-2507")
ADAPTER_DIR = os.getenv("FORMA3D_ADAPTER_DIR", "./models/forma3d_stage3_lora")
SERVED_MODEL_ID = os.getenv("FORMA3D_MODEL_ID", "forma3d-stage3")

app = FastAPI(title="Forma3D Stage 3 Model Server")

tokenizer = None
model = None


class Message(BaseModel):
    role: str
    content: str


class ChatCompletionRequest(BaseModel):
    model: Optional[str] = None
    messages: List[Message]
    max_tokens: Optional[int] = 512
    temperature: Optional[float] = 0.2


def load_model():
    global tokenizer, model

    if tokenizer is not None and model is not None:
        return

    if not os.path.exists(ADAPTER_DIR):
        raise RuntimeError(f"Adapter directory not found: {ADAPTER_DIR}")

    tokenizer_source = ADAPTER_DIR if os.path.exists(os.path.join(ADAPTER_DIR, "tokenizer_config.json")) else BASE_MODEL
    tokenizer = AutoTokenizer.from_pretrained(tokenizer_source, trust_remote_code=True)

    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    use_cuda = torch.cuda.is_available()

    quant_config = None
    max_memory = None
    torch_dtype = torch.float16 if use_cuda else torch.float32

    if use_cuda:
        quant_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.float16,
        )
        max_memory = {
            0: "3600MiB",
            "cpu": "12GiB",
        }

    base_model = AutoModelForCausalLM.from_pretrained(
        BASE_MODEL,
        trust_remote_code=True,
        device_map="auto",
        torch_dtype=torch_dtype,
        quantization_config=quant_config,
        max_memory=max_memory,
        low_cpu_mem_usage=True,
    )

    model = PeftModel.from_pretrained(base_model, ADAPTER_DIR)
    model.eval()


@app.on_event("startup")
def startup_event():
    load_model()


@app.get("/health")
def health():
    return {
        "ok": True,
        "model_id": SERVED_MODEL_ID,
        "cuda": torch.cuda.is_available(),
    }


@app.post("/v1/chat/completions")
def chat_completions(request: ChatCompletionRequest):
    try:
        load_model()

        messages = [{"role": m.role, "content": m.content} for m in request.messages]

        prompt = tokenizer.apply_chat_template(
            messages,
            tokenize=False,
            add_generation_prompt=True
        )

        inputs = tokenizer(prompt, return_tensors="pt")
        inputs = {k: v.to(model.device) for k, v in inputs.items()}

        with torch.inference_mode():
            output = model.generate(
                **inputs,
                max_new_tokens=request.max_tokens or 512,
                do_sample=(request.temperature or 0) > 0,
                temperature=max(request.temperature or 0.2, 0.01),
                top_p=0.95,
                pad_token_id=tokenizer.pad_token_id,
                eos_token_id=tokenizer.eos_token_id,
            )

        generated_tokens = output[0][inputs["input_ids"].shape[1]:]
        text = tokenizer.decode(generated_tokens, skip_special_tokens=True).strip()

        return {
            "id": f"chatcmpl-{uuid.uuid4().hex}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": SERVED_MODEL_ID,
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": text,
                    },
                    "finish_reason": "stop",
                }
            ],
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))