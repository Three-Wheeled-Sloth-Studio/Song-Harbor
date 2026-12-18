import {useEffect,useRef,useState} from "react";
import {Button,Status} from "@tws-ui/core/react";

import type {AceRuntime,AceModelName} from "./AceGenerationContext";
type AceInstallState={phase:string;model:string;checkpoint_root:string;installed:boolean;running:boolean;error?:string|null};
type AceServiceState={state:string;installed:boolean;owned:boolean;pid:number|null;installation:string;can_start:boolean;can_stop:boolean;runtime:AceRuntime};

function label(state:string):string{
  switch(state){
    case "running_ready":return "Model ready";
    case "running_uninitialized":return "Connected, model not loaded";
    case "installed_stopped":return "Installed, stopped";
    case "starting":return "Starting";
    case "not_installed":return "Not installed";
    default:return "Unavailable";
  }
}

export function AceServiceControls({open,contextual=false,requiredModel,onActionBusy}:{open:boolean;contextual?:boolean;requiredModel?:AceModelName;onActionBusy?:(busy:boolean)=>void}){
  const [status,setStatus]=useState<AceServiceState|null>(null);
  const [busy,setBusy]=useState(false);
  const [actionLabel,setActionLabel]=useState("");
  const [refreshError,setRefreshError]=useState("");
  const [install,setInstall]=useState<AceInstallState|null>(null);
  const [error,setError]=useState("");
  const requestVersion=useRef(0);
  const actionInFlight=useRef(false);
  const startPending=useRef(false);
  function applyStatus(next:AceServiceState){
    setStatus(next);
    if(startPending.current&&next.state!=="starting"){
      startPending.current=false;
      if(next.state==="installed_stopped"||next.state==="not_installed")setError("ACE exited before connecting. See the ACE installation logs (song-harbor-ace.log) and retry");
    }
  }
  async function refresh(){
    if(actionInFlight.current)return;
    const version=++requestVersion.current;
    try{
      const result=await fetch("/api/ace/service",{cache:"no-store"});
      if(!result.ok)throw Error("ACE status unavailable");
      const next=await result.json() as AceServiceState;
      if(version!==requestVersion.current)return;
      applyStatus(next);
      const modelResponse=await fetch("/api/ace/models/install",{cache:"no-store"});
      if(!modelResponse.ok)throw Error("ACE checkpoint status unavailable");
      const installed=await modelResponse.json() as AceInstallState;
      if(version!==requestVersion.current)return;
      setInstall(installed);
      setRefreshError("");
    }catch(e){if(version===requestVersion.current)setRefreshError(e instanceof Error?e.message:String(e));}
  }
  useEffect(()=>{
    if(!open)return;
    void refresh();
    const id=window.setInterval(()=>{void refresh();},3000);
    return()=>window.clearInterval(id);
  },[open]);
  async function change(action:"start"|"stop"|"initialize",model="acestep-v15-turbo"){
    if(actionInFlight.current)return;
    actionInFlight.current=true;++requestVersion.current;onActionBusy?.(true);
    setBusy(true);setError("");setRefreshError("");
    setActionLabel(action==="start"?"Starting ACE...":action==="initialize"?"Loading "+(model==="acestep-v15-base"?"Base":"Turbo")+"...":"Stopping ACE...");
    try{
      const response=await fetch("/api/ace/service/"+action,{method:"POST",headers:action==="initialize"?{"Content-Type":"application/json"}:undefined,body:action==="initialize"?JSON.stringify({model}):undefined});
      const data=await response.json() as AceServiceState&{detail?:string};
      if(!response.ok)throw Error(data.detail||"ACE "+action+" failed");
      if(action==="start")startPending.current=true;
      applyStatus(data);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{actionInFlight.current=false;setBusy(false);onActionBusy?.(false);void refresh();}
  }
  async function installBase(){
    if(!install||install.installed||install.running||busy)return;
    if(!window.confirm("Download ACE-Step Base into ACE's existing checkpoints folder?\n"+install.checkpoint_root+"\n\nThis downloads several GB from the official ACE-Step Hugging Face repository. Existing Turbo files will not be changed."))return;
    if(actionInFlight.current)return;
    actionInFlight.current=true;++requestVersion.current;onActionBusy?.(true);
    setBusy(true);setError("");setRefreshError("");setActionLabel("Starting Base download...");
    try{
      const response=await fetch("/api/ace/models/install/base",{method:"POST"});
      const result=await response.json() as AceInstallState&{detail?:string};
      if(!response.ok)throw Error(result.detail||"Base installation could not start");
      setInstall(result);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{actionInFlight.current=false;setBusy(false);onActionBusy?.(false);void refresh();}
  }
  const state=status?.state||"unknown";
  const waiting=busy||state==="starting";
  const activeModel=status?.runtime?.ready?status.runtime.loaded_model:null;
  const activeLabel=activeModel==="acestep-v15-base"?"Base":activeModel==="acestep-v15-turbo"?"Turbo":activeModel||null;
  const needsBase=contextual&&requiredModel==="acestep-v15-base";
  const needsTurbo=contextual&&requiredModel==="acestep-v15-turbo";
  const wrongModel=!!requiredModel&&activeModel!==requiredModel;
  return <div className="setting-tool-row" aria-busy={waiting} style={{alignItems:"center",gap:"0.65rem",flexWrap:"wrap"}}>
    <strong>ACE-Step</strong>
    <Status tone={state==="running_ready"&&!wrongModel?"success":state==="not_installed"||wrongModel?"warning":"neutral"}>{activeLabel?activeLabel+" active":label(state)}</Status>
    <div className="setting-controls" style={{marginLeft:"auto",flexWrap:"wrap"}}>
      {status?.can_start&&<Button size="compact" variant="primary" disabled={waiting} onClick={()=>void change("start")}>{contextual?"Start ACE":"Enable"}</Button>}
      {(!contextual||needsTurbo)&&(state==="running_uninitialized"||(contextual&&state==="running_ready"&&activeModel!=="acestep-v15-turbo"))&&status?.runtime?.models?.some(m=>m.name==="acestep-v15-turbo")&&<Button size="compact" variant="primary" disabled={waiting} onClick={()=>void change("initialize")}>{activeModel?"Switch to Turbo":"Load Turbo"}</Button>}
      {(!contextual||needsBase)&&install?.installed&&status?.runtime?.status==="connected"&&status.runtime.loaded_model!=="acestep-v15-base"&&<Button size="compact" variant={needsBase?"primary":"secondary"} disabled={waiting} onClick={()=>void change("initialize","acestep-v15-base")}>{activeModel?"Switch to Base":"Load Base"}</Button>}
      {needsBase&&install&&!install.installed&&status?.installed&&<Button size="compact" variant="primary" disabled={waiting||install.running} onClick={()=>void installBase()}>{install.running?"Downloading Base...":"Install Base model"}</Button>}
      {!contextual&&status?.can_stop&&<Button size="compact" variant="secondary" disabled={busy} onClick={()=>void change("stop")}>Stop</Button>}
      <details>
        <summary style={{cursor:"pointer",fontSize:"0.82rem"}}>Details</summary>
        <div style={{padding:"0.4rem 0",maxWidth:"26rem"}}>
          <small style={{display:"block",overflowWrap:"anywhere"}}>Installation: {status?.installed?status.installation:"Not found"}</small>
          <small style={{display:"block"}}>Service: {status?.owned?"Managed by Song Harbor":status?.runtime?.status==="connected"?"External connection":"Not running"}{status?.pid?" (PID "+status.pid+")":""}</small>
          <small style={{display:"block"}}>Models: {status?.runtime?.models?.map(m=>m.name+(m.name===activeModel?" (active)":"")).join(", ")||"None reported"}</small>
          {status?.runtime?.error&&<small style={{display:"block",overflowWrap:"anywhere"}}>{status.runtime.error}</small>}
          <small style={{display:"block",overflowWrap:"anywhere"}}>ACE checkpoints: {install?.checkpoint_root||"Checking..."}</small>
          {install?.installed?<small style={{display:"block"}}>Base checkpoint installed</small>
            :!needsBase&&<Button size="compact" variant="secondary" disabled={busy||install?.running||!status?.installed}
                 onClick={()=>void installBase()}>{install?.running?"Downloading Base...":"Install Base model"}</Button>}
          {install?.phase==="failed"&&<small role="alert" style={{display:"block"}}>{install.error||"Model download failed"}</small>}
          <Button size="compact" variant="secondary" disabled={busy} onClick={()=>void refresh()}>Refresh</Button>
        </div>
      </details>
    </div>
    {needsTurbo&&status?.runtime?.status==="connected"&&!status.runtime.models?.some(m=>m.name==="acestep-v15-turbo")&&<small role="alert">ERROR: Turbo checkpoint not reported by ACE. Check the installed models in Details.</small>}
    {waiting&&<div role="status" aria-live="polite" style={{display:"flex",alignItems:"center",gap:8,width:"100%"}}><span className="song-ace-spinner" aria-hidden="true"/>{busy?actionLabel:"Waiting for ACE to connect..."}</div>}
    {contextual&&state==="not_installed"&&<small role="alert">ERROR: ACE installation not found. Configure ACE-Step in Settings before starting it. Project unchanged.</small>}
    {(error||refreshError)&&<small role="alert" className="error-message">ERROR: {error||refreshError}. Project unchanged. {contextual?"Retry the action or use Details > Refresh.":""}</small>}
  </div>;
}
