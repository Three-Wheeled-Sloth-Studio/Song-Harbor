"""Machine-local decoded audio budget, independent of browser origin."""
import json
import os
import tempfile
import threading

ALLOWED = (768,1024,2048,4096)
_lock = threading.Lock()

def read(root):
    try:
        value=json.loads((root/"config"/"audio-budget.json").read_text(encoding="utf-8"))["budget_mib"]
        if type(value) is int and value in ALLOWED:
            return {"budget_mib":value,"configured":True}
    except (OSError,ValueError,KeyError,TypeError):
        pass
    return {"budget_mib":768,"configured":False}

def save(root,value):
    if type(value) is not int or value not in ALLOWED:
        raise ValueError("Unsupported decoded audio budget")
    with _lock:
        path=root/"config"/"audio-budget.json"
        path.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=path.parent,delete=False) as f:
            json.dump({"budget_mib":value},f)
            temp=f.name
        try:
            os.replace(temp,path)
        finally:
            if os.path.exists(temp): os.unlink(temp)
    return {"budget_mib":value,"configured":True}
