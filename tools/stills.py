# The stills: node tools/look.mjs <work>/s.png wide,side,tall,small 0 2, then python tools/stills.py <work>
import sys,os
from PIL import Image
h=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','src','ui','hero')
for i,n in enumerate(('wide','side','tall','small')):
    f=os.path.join(h,n+'.webp');Image.open(f'{sys.argv[1]}/s-{i}.png').convert('RGB').save(f,quality=84,method=6);print(n,os.path.getsize(f))
