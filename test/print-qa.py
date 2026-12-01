import threading, os, subprocess, re, json, base64, sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
APP="/workspace/flyer-app"; OUT="/workspace/flyer-work/out"; os.chdir(APP)
class Q(SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
h=ThreadingHTTPServer(("127.0.0.1",8796),Q); threading.Thread(target=h.serve_forever,daemon=True).start()
fbn=open(APP+"/samples/fbn-batesville.txt").read().split("IMAGE:")[1].split("\n",1)[1].strip()
paras=[x for x in fbn.split("\n\n") if x.strip()]
img="data:image/jpeg;base64,"+base64.b64encode(open(APP+"/samples/fbn-batesville.jpg","rb").read()).decode()
def words(n):
    t=" ".join(fbn.split()); w=t.split(" "); return " ".join(w[:n])
CASES=[
 ("short", dict(title="Rally Saturday at the courthouse",bodyText="Join us this Saturday at 2pm on the courthouse steps. Bring a friend and a sign.\n\nWe will march together.",kicker="Fight Back! News",brand="fbn")),
 ("medium", dict(title="Workers win after a week on strike",bodyText="\n\n".join(paras[:5]),kicker="Fight Back! News",brand="fbn")),
 ("medium-photo", dict(title="Workers win after a week on strike",bodyText="\n\n".join(paras[:5]),brand="fbn",images=[{"id":"upload","src":img,"alt":"","kind":"upload","show":True}])),
 ("long-sample", dict(title="Batesville workers fight back against layoffs",bodyText=fbn,brand="fbn")),
 ("long-sample-photo", dict(title="Batesville workers fight back against layoffs",bodyText=fbn,brand="fbn",images=[{"id":"upload","src":img,"alt":"","kind":"upload","show":True}])),
 ("rotated", dict(title="Workers win after a week on strike",bodyText="\n\n".join(paras[:5]),brand="fbn",rotateBack=True)),
 ("poster", dict(title="Batesville workers fight back",bodyText=fbn,brand="fbn",pageSize="poster")),
 ("too-long", dict(title="Way too long",bodyText=(fbn+"\n\n")*3,brand="fbn")),
]
def info(f):
    o=subprocess.run(["pdfinfo","-f","1","-l","99",f],capture_output=True,text=True).stdout
    pages=int(re.search(r"Pages:\s+(\d+)",o).group(1))
    sizes=re.findall(r"Page\s+\d+ size:\s+([\d.]+) x ([\d.]+)",o)
    return pages,sizes
only=sys.argv[1:] 
reqs=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":1280,"height":800})
    pg=ctx.new_page()
    pg.on("request",lambda r: reqs.append(r.url))
    pg.goto("http://127.0.0.1:8796/",wait_until="networkidle")
    for name,data in CASES:
        if only and name not in only: continue
        if name=="rotated": pass
        pg.evaluate("d=>window.FlyerApp.loadManual(d)",{**{"rotateBack":False,"pageSize":"half","images":[],"bodySize":14},**data})
        pg.wait_for_timeout(300)
        lay=pg.evaluate("window.FlyerApp.getLayout()")
        f=f"{OUT}/{name}.pdf"
        pg.pdf(path=f,prefer_css_page_size=True,print_background=True)
        n,sz=info(f)
        print(name,"layout",lay,"PDF pages",n,sz)
        subprocess.run(["pdftoppm","-png","-r","100",f,f"{OUT}/{name}"])
    ext=[u for u in reqs if not u.startswith("http://127.0.0.1") and not u.startswith("data:")]
    print("external requests:",ext)
    b.close()
