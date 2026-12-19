"""Supplementary analysis in a fresh Docker process, no generated code."""
import os,sys,json,base64,io
from pathlib import Path
if getattr(os,'getuid',lambda:0)()!=65534 or not Path('/.dockerenv').exists() or set(os.listdir('/sys/class/net'))-{'lo'}:
    raise SystemExit('container only')
import trimesh as tm,numpy as np
import matplotlib
matplotlib.use('Agg')
from matplotlib import pyplot as plt
from mpl_toolkits.mplot3d.art3d import Poly3DCollection
from matplotlib.colors import to_rgb
data=json.load(sys.stdin)
m=tm.load_mesh(io.BytesIO(base64.b64decode(data['input'])),file_type='stl')
res=dict(euler=int(m.euler_number),handles=int(1-m.euler_number/2) if m.is_volume and m.body_count==1 else None)
# Orthographic front faces with directional shading. Keep physical aspect ratios.
m.apply_translation(-m.bounds[0])
fig=plt.figure(figsize=(4,3))
ax=fig.add_subplot(projection='3d',proj_type='ortho')
ax.view_init(32,-62)
angle,az=np.radians([32,-62])
visible=m.face_normals@np.array([np.cos(angle)*np.cos(az),np.cos(angle)*np.sin(az),np.sin(angle)])>0
light=m.face_normals[visible]@np.array([-.32,-.34,.82])
colors=(.69+.33*light[:,None])*np.array(to_rgb('#74b4db'))
ax.add_collection3d(Poly3DCollection(m.triangles[visible],facecolors=colors,linewidths=0,antialiased=False))
ax.auto_scale_xyz(*m.vertices.T)
ax.set_box_aspect(m.extents.copy(),zoom=1.22)
ax.set_axis_off()
fig.subplots_adjust(left=0,right=1,bottom=0,top=1)
buf=io.BytesIO()
fig.savefig(buf,format='png',dpi=120)
res['png']=base64.b64encode(buf.getvalue()).decode()
print('\nRESULT='+json.dumps(res))
