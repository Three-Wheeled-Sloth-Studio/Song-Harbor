import { useEffect, useState } from "react";
import { Button, Dialog } from "@tws-ui/core/react";
type Stage = {id:string;capability:string;approval:string;enabled:boolean};
type Recipe = {id:string;revision:number;name:string;stages:Stage[]};
type Entry = {origin:string;recipe:Recipe};
export function ProductionRecipeLibrary({onClose}:{onClose:()=>void}) {
  const [entries,setEntries]=useState<Entry[]>([]);
  const [selected,setSelected]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const key=(e:Entry)=>e.origin+":"+e.recipe.id+":"+e.recipe.revision;
  async function refresh(){
    const response=await fetch("/api/production-recipes");
    if(!response.ok)throw Error("Recipe catalog unavailable");
    const result=await response.json() as {recipes:Entry[];errors:{file:string;message:string}[]};
    setEntries(result.recipes);
    setSelected(old=>result.recipes.some(e=>key(e)===old)?old:result.recipes.length?key(result.recipes[0]):"");
    setError(result.errors.map(e=>e.file+": "+e.message).join("; "));
  }
  useEffect(()=>{void refresh().catch(e=>setError(String(e)));},[]);
  async function load(file:File){
    setBusy(true);setError("");setNotice("");
    try{
      const data=new FormData();data.append("file",file);
      const response=await fetch("/api/production-recipes",{method:"POST",body:data});
      const result=await response.json();
      if(!response.ok)throw Error(result.detail||"Recipe import failed");
      await refresh();setSelected(key(result as Entry));
      setNotice(({existing:"Existing recipe selected.",copied:"Imported as a custom copy.",revised:"Imported as a new revision.",imported:"Recipe imported."} as Record<string,string>)[result.outcome]||"Recipe loaded.");
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  const entry=entries.find(e=>key(e)===selected);
  function download(){
    if(!entry)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify({schema_version:1,...entry.recipe},null,2)],{type:"application/json"}));
    const anchor=document.createElement("a");anchor.href=url;anchor.download=entry.recipe.id+".json";anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose();}} title="Production recipes" description="Browse or import recipe definitions. Execution is not yet available.">
    <div className="lib-picker">
      <select aria-label="Production recipe" value={selected} onChange={e=>setSelected(e.target.value)}>
        {!entries.length&&<option value="">No recipes loaded</option>}
        {entries.map(e=><option key={key(e)} value={key(e)}>{e.recipe.name} v{e.recipe.revision} ({e.origin})</option>)}
      </select>
      {entry&&<ol>{entry.recipe.stages.map(s=><li key={s.id}>{s.capability.replace(/_/g," ")} - {s.enabled?s.approval:"disabled"}</li>)}</ol>}
      <label>Import JSON recipe <input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void load(file);}}/></label>
      <Button disabled={!entry||busy} onClick={download}>Export recipe</Button>
      {busy&&<p role="status">Importing recipe...</p>}
      {notice&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </Dialog>;
}
