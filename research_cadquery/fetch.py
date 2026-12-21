from huggingface_hub import snapshot_download
snapshot_download('ricemonster/Text-to-CadQuery-Qwen2.5-3B',revision='476f6247f2f0eb41b15deaf1dae7ace5945c6ecc',allow_patterns=['*.json','*.txt','*.safetensors','README.md'],local_dir='models/cq-476f6247',max_workers=2)
