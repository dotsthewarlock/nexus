import hashlib,importlib.util,json,pathlib,tempfile,unittest,urllib.parse,zipfile
from unittest.mock import patch
p=pathlib.Path(__file__).resolve().parents[1]/"export-discovery.py"
spec=importlib.util.spec_from_file_location("export_discovery",p)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
START=1797264000000
T={"id":"d"*40,"start":START,"end":START+48*3600000,"expires":START+9*86400000,"sources":["cbp","cbsa"]}
NOW=(T["end"]+1000)/1000
BODY=b"x"*m.MIB+b"final"
H=hashlib.sha256(BODY).hexdigest()
EMPTY=hashlib.sha256(b"").hexdigest()
def record(id,source="cbp",reason="complete",body=BODY,digest=H,started=START+1):
    return {"id":id,"meta":{"schema":"nexus-source-capture-v2","trial":T["id"],"source":source,"sequence":id,"attempt":1,"revision":"a"*40,"run":str(id),"started":started,"received":started+1,"bytes":len(body),"hash":digest if reason=="complete" else None,"reason":reason,"transport":"ok","normalization":"ok","parser":None,"http":200}}
class Fixture:
    def __init__(self):
        self.man=[record(1),record(2),record(3,"cbsa",body=b"",digest=EMPTY),record(4,"cbsa","capacity_omitted")]
        self.com=[{"id":i+1,"meta":dict(e["meta"])} for i,e in enumerate(self.man)]
        self.com.append(record(5,"dwt","permission_omitted"))
        self.com.append(record(6,"cbp","inactive",started=T["end"]+1))
        self.calls=[]
        self.corrupt=False
        self.cursor=False
        self.change_trial=False
    def get(self,path,cap,timeout):
        self.calls.append(path)
        u=urllib.parse.urlsplit(path);q=urllib.parse.parse_qs(u.query)
        if u.path.endswith("/chunk"):
            key=q["hash"][0];part=int(q["part"][0])
            if key==EMPTY:return b""
            assert key==H and q["source"]==["cbp"]
            b=BODY[part*m.MIB:(part+1)*m.MIB]
            return (b"z"+b[1:]) if self.corrupt and part==0 else b
        assert u.path in ("/diagnostics/source","/diagnostics/source/compact")
        compact=u.path.endswith("/compact");after=int(q["after"][0])
        es=[e for e in (self.com if compact else self.man) if e["id"]>after][:2]
        return m.json_bytes({"schema":"nexus-source-"+("compact" if compact else "manifest")+"-v2",
          "trial":{**T,"id":"e"*40} if self.change_trial and after else T,
          "entries":es,"next_after":(after if self.cursor else es[-1]["id"]) if es else None})
class Tests(unittest.TestCase):
    def run_export(self,f,p,**kw):
        return m.export_dataset(f.get,T["id"],p,clock=lambda:NOW,**kw)
    def test_frozen_archive_dedup_and_explicit_omissions(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/"trial.zip";f=Fixture();r=self.run_export(f,p)
            self.assertEqual((r["manifest_records"],r["compact_trial_records"],r["distinct_bodies"],r["raw_bytes"]),(4,5,2,len(BODY)))
            self.assertEqual(sum("/chunk?" in x for x in f.calls),3)
            with zipfile.ZipFile(p) as z:
                self.assertEqual(z.read("bodies/cbp-"+H+"-0.bin")+z.read("bodies/cbp-"+H+"-1.bin"),BODY)
                self.assertEqual(z.read("bodies/cbsa-"+EMPTY+"-0.bin"),b"")
                self.assertEqual(json.loads(z.read("index.json")),r)
                self.assertTrue(all(not n.startswith("/") and ".." not in n for n in z.namelist()))
                compact=[e for n in z.namelist() if n.startswith("compact/") for e in json.loads(z.read(n))["entries"]]
                self.assertEqual(len(compact),5)
            with self.assertRaises(m.ExportError):self.run_export(f,p)
    def test_fail_closed(self):
        for defect in ("corrupt","cursor","change_trial","missing","conflict"):
            with self.subTest(defect=defect), tempfile.TemporaryDirectory() as d:
                p=pathlib.Path(d)/"trial.zip";f=Fixture()
                if defect=="missing":f.com.pop(0)
                elif defect=="conflict":f.com[0]["meta"]["bytes"]+=1
                else:setattr(f,defect,True)
                with self.assertRaises(m.ExportError):self.run_export(f,p)
                self.assertEqual(list(pathlib.Path(d).iterdir()),[])
    def test_time_and_limits(self):
        for at in (START/1000,T["expires"]/1000):
            with tempfile.TemporaryDirectory() as d:
                p=pathlib.Path(d)/"trial.zip"
                with self.assertRaises(m.ExportError):m.export_dataset(Fixture().get,T["id"],p,clock=lambda:at)
                self.assertFalse(p.exists())
        for name,value in (("REQUEST_CAP",2),("RAW_CAP",1),("META_CAP",1)):
            with tempfile.TemporaryDirectory() as d,patch.object(m,name,value):
                p=pathlib.Path(d)/"trial.zip"
                with self.assertRaises(m.ExportError):self.run_export(Fixture(),p)
                self.assertEqual(list(pathlib.Path(d).iterdir()),[])
    def test_transport_fences(self):
        self.assertIsNone(m.NoRedirect().redirect_request(None,None,302,None,None,"https://other.invalid"))
        with self.assertRaises(m.ExportError):m.transport("invalid")
        with patch.object(m.urllib.request,"build_opener") as op:
            op.return_value.open.side_effect=OSError("synthetic failure")
            get=m.transport("a"*43)
            with self.assertRaises(m.ExportError):get("/diagnostics/source?after=0",m.MIB,15)
            self.assertEqual(op.return_value.open.call_count,1)
            req=op.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url,m.ORIGIN+"/diagnostics/source?after=0")
            self.assertEqual(req.get_header("Authorization"),"Bearer "+"a"*43)
            with self.assertRaises(m.ExportError):get("/data/live.json",m.MIB,15)
            self.assertEqual(op.return_value.open.call_count,1)
if __name__=="__main__":unittest.main()
