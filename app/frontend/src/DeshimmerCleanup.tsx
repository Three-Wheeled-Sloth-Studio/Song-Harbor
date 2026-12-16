import {useEffect,useState} from "react";
import type {SharedClockAudition} from "./SharedClockAudition";

type Job={id:string;status:string;message:string;filename:string;source_hash:string};
type Track={track_id:string;working_filename:string;stem_alias:string;display_name:string};
type BatchItem={filename:string;name:string;job:Job|null;status:"pending"|"running"|"ready"|"failed"|"cancelled"|"accepted";error?:string};
const isRunning=(status:string)=>["queued","analyzing","optimizing","rendering"].includes(status);
export function DeshimmerCleanup({
  jobId,tracks,engine,playing,onPlay,onLocked,onJobId,onInserted,onPause,onError
}:{
  jobId:string;tracks:readonly Track[];engine:SharedClockAudition|null;
  playing:boolean;onPlay:()=>Promise<void>|void;
  onLocked:(locked:boolean)=>void;onJobId:(id:string|null)=>void;onInserted:(value:{project:unknown;job:unknown})=>void;
  onPause:()=>void;onError:(value:string)=>void;
}){
  const [selected,setSelected]=useState("");
  const [job,setJob]=useState<Job|null>(null);
  const [busy,setBusy]=useState(false);
  const [previewBusy,setPreviewBusy]=useState(false);
  const [error,setError]=useState("");
  const [loadedId,setLoadedId]=useState<string|null>(null);
  const [listen,setListen]=useState<"original"|"cleaned">("original");
  const [batch,setBatch]=useState<BatchItem[]>([]);
  const [batchRunning,setBatchRunning]=useState(false);
  const [batchIndex,setBatchIndex]=useState(-1);
  const [batchState,setBatchState]=useState("");
  type IntegrityRow={filename:string;status:string;warnings:string[];rms_delta_db?:number|null;timing_variation_samples?:number|null;sample_rate?:number;timing_windows?:{offset_samples:number}[];stereo_correlation?:[number|null,number|null]};
  const [integrity,setIntegrity]=useState<IntegrityRow[]|null>(null);
  const [scanning,setScanning]=useState(false);
  async function scanIntegrity(){
    setScanning(true);setError("");setIntegrity(null);
    try{
      const response=await fetch("/api/projects/"+encodeURIComponent(jobId)+"/cleanup/integrity",{cache:"no-store"});
      const result=await response.json() as {items?:IntegrityRow[];detail?:string};
      if(!response.ok||!result.items)throw Error(result.detail||"Integrity scan failed");
      setIntegrity(result.items);
    }catch(e){setError(String(e));}finally{setScanning(false);}
  }
  const base="/api/projects/"+encodeURIComponent(jobId)+"/cleanup/deshimmer";
  const locked=busy||previewBusy||batchRunning||scanning||Boolean(job&&isRunning(job.status));
  useEffect(()=>{onLocked(locked);},[locked,onLocked]);
  useEffect(()=>{onJobId(locked?job?.id||null:null);},[locked,job?.id,onJobId]);
  useEffect(()=>()=>{onLocked(false);onJobId(null);engine?.clearCandidatePreview();},[engine,onLocked,onJobId]);
  useEffect(()=>{
    if(!job||!isRunning(job.status))return;
    let alive=true;
    const check=async()=>{
      try{
        const response=await fetch(base+"/"+job.id,{cache:"no-store"});
        const result=await response.json() as Job&{detail?:string};
        if(!response.ok)throw Error(result.detail||"Deshimmer status unavailable");
        if(alive)setJob(result);
      }catch(e){if(alive){setError(e instanceof Error?e.message:String(e));setJob(old=>old?{...old,status:"failed"}:old);}}
    };
    const id=window.setInterval(()=>{void check();},1000);
    void check();
    return()=>{alive=false;window.clearInterval(id);};
  },[base,job?.id,job?.status]);
  async function start(){
    if(locked||!selected)return;
    engine?.clearCandidatePreview();
    setJob(null);setError("");setLoadedId(null);setListen("original");
    setBusy(true);
    try{
      const response=await fetch(base,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({filename:selected})});
      const result=await response.json() as Job&{detail?:string};
      if(!response.ok)throw Error(result.detail||"Cannot start Deshimmer");
      setJob(result);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  const batchBase=base+"-batch";
  type BatchRecord={status:string;items:Omit<BatchItem,"name">[]};
  function applyBatch(value:BatchRecord|null){
    if(!value)return;
    setBatchState(value.status);
    setBatchRunning(value.status==="running");
    setBatch(value.items.map(item=>({...item,name:tracks.find(t=>t.working_filename===item.filename)?.display_name||item.filename})));
    setBatchIndex(value.items.findIndex(item=>item.status==="running"));
  }
  useEffect(()=>{
    let alive=true;
    let inFlight=false;
    async function poll(){
      if(inFlight)return;
      inFlight=true;
      try{
        const response=await fetch(batchBase,{cache:"no-store"});
        if(!response.ok)throw Error("Batch status unavailable");
        const value=await response.json() as BatchRecord|null;
        if(alive)applyBatch(value);
      }catch(e){if(alive)setError(String(e));}
      finally{inFlight=false;}
    }
    void poll();
    const timer=window.setInterval(()=>void poll(),1500);
    return()=>{alive=false;window.clearInterval(timer);};
  },[batchBase,tracks]);
  async function startAll(resume=false){
    if(locked||!tracks.length)return;
    engine?.clearCandidatePreview();setLoadedId(null);setJob(null);setError("");
    setBusy(true);
    try{
      const response=await fetch(batchBase+(resume?"?resume=true":""),{method:"POST"});
      const result=await response.json();
      if(!response.ok)throw Error(result.detail||"Unable to start batch");
      applyBatch(result);
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  async function cancelAll(){
    try{
      const response=await fetch(batchBase+"/cancel",{method:"POST"});
      if(!response.ok)throw Error("Unable to stop batch");
    }catch(e){setError(String(e));}
  }
  function reviewCandidate(item:BatchItem){
    if(locked||!item.job||item.status!=="ready")return;
    onPause();engine?.clearCandidatePreview();setLoadedId(null);setListen("original");
    setSelected(item.filename);setJob(item.job);setError("");
  }
  /** Load only once. Keep this on the existing Song Harbor shared clock. */
  async function ensurePreview():Promise<boolean>{
    if(!job||job.status!=="ready"||!engine?.ready)return false;
    if(loadedId===job.id)return true;
    setPreviewBusy(true);setError("");
    try{
      await engine.loadCandidatePreview(base+"/"+job.id+"/audio",0);
      engine.setCandidateOriginalMix(job.filename,0);
      engine.setCandidatePreviewSolo(false);
      engine.setCandidatePreviewBlend(listen==="cleaned"?100:0);
      setLoadedId(job.id);
      return true;
    }catch(e){
      setError(e instanceof Error?e.message:String(e));
      return false;
    }finally{setPreviewBusy(false);}
  }
  async function togglePlayback(){
    if(!engine?.ready||!job||job.status!=="ready")return;
    if(playing){onPause();return;}
    if(!await ensurePreview())return;
    await onPlay();
  }
  async function switchVersion(next:"original"|"cleaned"){
    if(!engine?.ready||!job||job.status!=="ready")return;
    if(!await ensurePreview())return;
    engine.setCandidatePreviewBlend(next==="cleaned"?100:0);
    setListen(next);
  }
  async function discard(){
    if(locked)return;
    engine?.clearCandidatePreview();
    setJob(null);setLoadedId(null);
    setListen("original");
  }
  async function accept(){
    if(!job||job.status!=="ready"||locked)return;
    setBusy(true);setError("");
    try{
      onPause();
      const saved=await fetch(base+"/"+job.id+"/accept",{method:"POST"});
      const value=await saved.json() as {project?:unknown;job?:unknown;detail?:string};
      if(!saved.ok||!value.project||!value.job)
        throw Error(value.detail||"Could not accept cleaned stem");
      engine?.clearCandidatePreview();
      // Preserve the tool/window; only candidate context is cleared.
      setJob(null);setLoadedId(null);setListen("original");setSelected("");
      onInserted({project:value.project,job:value.job});
      setBatch(old=>old.filter(item=>item.job?.id!==job.id));
    }catch(e){const message=e instanceof Error?e.message:String(e);setError(message);onError(message);}
    finally{setBusy(false);}
  }
  const candidateReady=job?.status==="ready";
  return <section aria-label="Deshimmer stem cleanup" className="song-deshimmer-tool"
      style={{display:"grid",gap:"0.5rem",padding:"0.25rem 0"}}>
    {error&&<p role="alert" className="song-deshimmer-error"><strong>ERROR:</strong> {error.replace(/[.! ]+$/,"")}. Stem not updated.</p>}
    <div className="song-deshimmer-setup">
      <label htmlFor="deshimmer-source">Stem</label>
      <select id="deshimmer-source" aria-label="Stem to clean" disabled={locked}
        value={selected} onChange={e=>setSelected(e.target.value)}>
        <option value="">Select stem</option>
        {tracks.map(track=><option key={track.track_id} value={track.working_filename}>{track.display_name}</option>)}
      </select>
      <button type="button" disabled={locked||!selected}
        onClick={()=>void start()}>Optimize</button>
      <button type="button" disabled={locked||!tracks.length}
        onClick={()=>void startAll()}>Optimize all stems</button>
    </div>
    <div>
      <button type="button" disabled={locked} onClick={()=>void scanIntegrity()}>{scanning?"Comparing accepted stems...":"Compare accepted stems"}</button>
      {integrity&&<details open><summary>{integrity.filter(r=>r.status==="pass").length}/{integrity.length} passed comparison; {integrity.filter(r=>r.status!=="pass").length} require review</summary>
        <table><thead><tr><th>Stem</th><th>Result</th><th>RMS Δ dB</th><th>Max lag ms</th><th>Timing variation ms</th><th>Notes</th></tr></thead><tbody>
        {integrity.map(r=><tr key={r.filename}><td>{tracks.find(t=>t.working_filename===r.filename)?.display_name||r.filename}</td><td>{r.status}</td><td>{r.rms_delta_db??"—"}</td><td>{r.sample_rate&&r.timing_windows?.length?(1000*Math.max(...r.timing_windows.map(w=>Math.abs(w.offset_samples)))/r.sample_rate).toFixed(2):"—"}</td><td>{r.sample_rate&&r.timing_variation_samples!=null?(1000*r.timing_variation_samples/r.sample_rate).toFixed(2):"—"}</td><td>{r.warnings.join("; ")||"No threshold warnings"}</td></tr>)}
        </tbody></table><small>Screening only; listen to confirm quality. No audio modified.</small>
      </details>}
    </div>
    {(batchRunning||batch.length>0)&&<div className="song-deshimmer-batch" aria-label="All stems optimization progress">
      <div role="status" aria-live="polite">
        <strong>{batchRunning?"Optimizing all stems":"Batch: "+batchState}</strong>
        {" - "}{batch.filter(item=>["ready","failed","cancelled","accepted"].includes(item.status)).length} of {batch.length} processed
        {batchRunning&&batchIndex>=0&&"; current: "+batch[batchIndex]?.name}
      </div>
      <progress max={batch.length||1} value={batch.filter(item=>["ready","failed","cancelled","accepted"].includes(item.status)).length}
        aria-label="Stems processed" style={{width:"100%"}}/>
      {!batchRunning&&["interrupted","cancelled","failed"].includes(batchState)&&<button type="button" disabled={locked} onClick={()=>void startAll(true)}>Resume batch</button>}
      {batchRunning&&<button type="button" onClick={()=>void cancelAll()}>Stop batch</button>}
      <ul style={{margin:"0.25rem 0",paddingLeft:"1.4rem",maxHeight:"12rem",overflowY:"auto"}}>
        {batch.map(item=><li key={item.filename}>
          {item.name}: {item.status==="running"?(item.job?.message||"Starting"):item.status}
          {item.error&&<span role="alert"> - ERROR: {item.error}. Stem not updated.</span>}
          {item.status==="ready"&&<button type="button" disabled={locked} onClick={()=>reviewCandidate(item)}>Review candidate</button>}
        </li>)}
      </ul>
    </div>}
    {candidateReady&&!engine?.ready&&<p role="status">Candidate ready. Playback must be available for A/B audition.</p>}
    {candidateReady&&<div className="song-deshimmer-audition" aria-label="Cleanup audition">
      <button type="button" className="song-deshimmer-play"
        aria-label={playing?"Pause cleanup audition":"Play cleanup audition"}
        title={playing?"Pause":"Play"} disabled={locked}
        onClick={()=>void togglePlayback()}>{playing?"⏸":"▶"}</button>
      <div className="song-deshimmer-switch" role="group" aria-label="Audition version">
        <button type="button" title="Original" aria-label="Original audio"
          aria-pressed={listen==="original"} className={listen==="original"?"is-active":""}
          disabled={locked} onClick={()=>void switchVersion("original")}>◯ <span>Original</span></button>
        <button type="button" title="Cleaned" aria-label="Cleaned audio"
          aria-pressed={listen==="cleaned"} className={listen==="cleaned"?"is-active":""}
          disabled={locked} onClick={()=>void switchVersion("cleaned")}>✦ <span>Cleaned</span></button>
      </div>
      <button type="button" title="Accept cleaned replacement" disabled={locked}
        onClick={()=>void accept()}>Accept</button>
      <button type="button" title="Discard candidate" disabled={locked}
        onClick={()=>void discard()}>Discard</button>
    </div>}
    {job?.status==="failed"&&<p role="alert" className="song-deshimmer-error">
      <strong>ERROR:</strong> {job.message}. Stem not updated.
    </p>}
  </section>;
}
