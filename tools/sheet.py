import sys
from PIL import Image
out,cols,w=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]);im=[]
for p in sys.argv[4:]:
    i=Image.open(p).convert('RGB');im.append(i.resize((w,round(i.height*w/i.width)),Image.LANCZOS))
rows=[im[k:k+cols] for k in range(0,len(im),cols)];S=Image.new('RGB',(cols*(w+6),sum(max(i.height for i in r)+6 for r in rows)),(255,0,160));y=0
for r in rows:
    for k,i in enumerate(r): S.paste(i,(k*(w+6),y))
    y+=max(i.height for i in r)+6
S.save(out)
