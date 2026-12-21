"""Replay the original sealed model message with the current local compiler."""
import sys
from .features import lower
from .cli import read,save,digest,safe_name,render,regenerate,choose,gallery
def rebuild(name,index,version):
    d=safe_name(name)
    source=d/f'attempt-{int(index)}'/'response.json'
    prompt=read(d/'input.json')['prompt']
    original=read(source)['choices'][0]['message']['content']
    job=lower(original,prompt)
    root=safe_name(version)
    target=root/'attempt-0'
    target.mkdir(parents=True)
    save(root,'input.json',dict(prompt=prompt,source=str(source.relative_to(d.parent)),sha256=digest(source)))
    save(target,'spec.json',job)
    r,errors=render(target,job,prompt)
    if not errors:errors=regenerate(target/'replay',job,prompt,r,choose(job))
    result=dict(status='failed' if errors else 'passed',attempt=0,errors=errors)
    save(root,'result.json',result)
    save(target,'validation.json',result)
    print(result)
    gallery()
if __name__=='__main__':rebuild(*sys.argv[1:])
