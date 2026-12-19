"""Strict, bounded numerical interpreter. No dynamic Python compilation."""
import ast,re,math
NAME=re.compile(r'[A-Za-z][A-Za-z0-9_]{0,39}')
def require(ok,msg):
    if not ok: raise ValueError(msg)
def calc(expr,env):
    require(isinstance(expr,str) and 0<len(expr)<=96,'bad expression')
    node=ast.parse(expr,mode='eval').body
    require(sum(1 for n in ast.walk(node))<=45,'expression too long')
    def visit(n):
        if isinstance(n,ast.Constant) and type(n.value) in (int,float):v=n.value
        elif isinstance(n,ast.Name) and n.id in env:v=env[n.id]
        elif isinstance(n,ast.UnaryOp) and isinstance(n.op,(ast.UAdd,ast.USub)):
            v=visit(n.operand)*(-1 if isinstance(n.op,ast.USub) else 1)
        elif isinstance(n,ast.BinOp):
            a,b=visit(n.left),visit(n.right)
            if isinstance(n.op,ast.Mult):v=a*b
            elif isinstance(n.op,ast.Div):v=a/b
            elif isinstance(n.op,ast.Add):v=a+b
            elif isinstance(n.op,ast.Sub):v=a-b
            else:raise ValueError('only + - * /')
        else:raise ValueError('unknown parameter or invalid expression '+expr)
        require(abs(v)<=100000 and math.isfinite(v),'numeric limit')
        return float(v)
    return visit(node)

def resolve(params,components,overrides=None):
    overrides=overrides or {}
    env={}
    require(1<=len(params)<=20,'need 1 to 20 parameters')
    for p in params:
        k=p['name']
        require(NAME.fullmatch(k) and k not in env,'duplicate or invalid parameter '+k)
        v=overrides.get(k,p['mm'])
        require(type(v) in (int,float) and .05<=v<=3000,'positive dimension required '+k)
        env[k]=v
    require(not set(overrides)-env.keys(),'unknown override')
    require(1<=len(components)<=8,'need 1 to 8 parts')
    total=0
    plans={}
    for c in components:
        name=c['id']
        require(NAME.fullmatch(name) and name not in plans,'bad component id '+name)
        steps=plans[name]=[]
        for line in c['steps']:
            total+=1
            require(total<=75 and len(line)<=512,'plan too large')
            words=line.split()
            require(words,'empty step')
            op=words[0]
            cut=op.startswith('cut_')
            kind=op[4:] if cut else op
            require(not cut or (steps and kind in ('box','cylinder','extrude')),'invalid subtraction')
            counts=dict(box=6,cylinder=5,move=3,rotate=7,extrude=-1,fillet=2,chamfer=2,linear=4,circular=5)
            require(kind in counts,'unsupported operation '+op)
            require(steps or kind in ('box','cylinder','extrude'),'start with solid')
            args=words[1:]
            require((kind=='extrude' and 8<=len(args)<=42 and len(args)%2==0) or len(args)==counts[kind],'wrong arguments '+line)
            selector=None
            if kind in ('fillet','chamfer'):
                selector=args.pop()
                require(selector in ('X','Y','Z','all','top','bottom'),'edge selector')
            try:v=[calc(x,env) for x in args]
            except Exception as e:raise ValueError(f'{name} {line}: {e}') from e
            require(all(abs(x)<=5000 for x in v),'out of workspace')
            sizes=v[3:] if kind in ('box','cylinder') else v[1:2] if kind=='extrude' else v[:1] if selector else []
            require(all(x>=.01 for x in sizes),'nonpositive feature '+line)
            if kind=='rotate':require(any(v[i]!=v[i+3] for i in range(3)),'rotation axis')
            if kind in ('linear','circular'):
                require(v[0].is_integer() and 2<=v[0]<=24 and steps[-1][0].removeprefix('cut_') in ('box','cylinder','extrude'),'pattern repeats preceding primitive')
                total+=int(v[0])-1
                require(total<=75,'pattern budget')
            steps.append((op,v,selector))
        require(steps,'empty component')
    return plans

