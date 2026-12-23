import sys,os
from PIL import Image
o=sys.argv[1];h=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','src','ui','hero')
for f,k in (('before.png',dict(quality=88)),('after.png',dict(quality=88)),('light.ppm',dict(lossless=True))):
    p=os.path.join(o,f)
    if not os.path.exists(p): continue
    n=os.path.join(h,f.split('.')[0]+'.webp');Image.open(p).convert('RGB').save(n,method=6,**k);print(f,os.path.getsize(n))
