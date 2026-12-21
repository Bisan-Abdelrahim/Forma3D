from pathlib import Path
import hashlib
D=Path('models/cq-476f6247')
weights={'model-00001-of-00002.safetensors':'86c45359f0d63663c3baa859c5582aaf82478b923e4a1ef30bffc0eced1a10c6',
         'model-00002-of-00002.safetensors':'451bac95f980105170f94b0365f97bd7bb50fe56a325c73f386c5793a1efc147',
         'tokenizer.json':'9c5ae00e602b8860cbd784ba82a8aa14e8feecec692e7076590d014d7b7fdafa'}
def check():
    for name,h in weights.items():
        with (D/name).open('rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest()!=h:raise ValueError(name)
if __name__=='__main__':check()
