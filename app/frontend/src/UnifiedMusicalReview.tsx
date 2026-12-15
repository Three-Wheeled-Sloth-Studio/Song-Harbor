import {useState,useEffect} from "react";
import {Button} from "@tws-ui/core/react";
import type {SectionInsight} from "./SectionInsights";

type Section={id:string;kind:string;number:number|null;start_seconds:number;end_seconds:number};
type TempoObservation={id:string;start_sample:number;end_sample:number;bpm:number|null;alternatives:number[];status:string;source_sha256?:string;method:string};
type Stem={sectionId:string;filename:string;rmsDbfs:number;coverage:number};
type Split={sectionId:string;filename:string;leftRmsDbfs:number;rightRmsDbfs:number;coverage:number};
type Evidence={lyrics:Record<string,string>;context:Record<string,{tone:string;note:string;origin:string}>;
  tempo:{asset_id:string;revision:number;anchors:{sample:number;bpm:number;meter:number[]}[];sample_rate:number;observations:TempoObservation[]}|null;
  midi:{asset_id:string;revision:number;source:{track_id:string;method:string};note_count:number}[];
  moss:{available:boolean;section_id?:string;review?:string;run_id?:string};errors:string[];
  metrics:readonly SectionInsight[];stems:readonly Stem[];splits:readonly Split[]};
async function read(url:string){
  const response=await fetch(url,{cache:"no-store"});
  if(!response.ok){const body=await response.json().catch(()=>null);throw Error("HTTP "+response.status+(body?.detail?": "+String(body.detail):""));}
  return response.json();
}
export function UnifiedMusicalReview({projectId,sections,analyze,sectionStems,splitSections,revision,renderMix,durationSeconds}:{
  projectId:string;sections:readonly Section[];analyze:()=>Promise<readonly SectionInsight[]>;
  sectionStems:()=>readonly Stem[];splitSections:()=>readonly Split[];revision:()=>number;renderMix:()=>Promise<Blob>;durationSeconds:number;
}){
  const [data,setData]=useState<Evidence|null>(null);
  const [busy,setBusy]=useState(false);
  const [phase,setPhase]=useState("");
  const [error,setError]=useState("");
  const [stamp,setStamp]=useState<number|null>(null);
  const [stale,setStale]=useState(false);
  useEffect(()=>{const timer=window.setInterval(()=>setStale(stamp!==null&&stamp!==revision()),500);
    return()=>window.clearInterval(timer);},[stamp,revision]);
  async function run(){
    setBusy(true);setError("");setData(null);setStamp(null);setStale(false);
    const start=revision();
    try{
      setPhase("Measuring mix and stems");
      const metrics=await analyze();
      const raw=sectionStems(),splits=splitSections();
      const stems=raw.filter((row,i)=>raw.findIndex(x=>x.sectionId===row.sectionId&&x.filename===row.filename)===i);
      const base="/api/projects/"+encodeURIComponent(projectId);
      const names=["sections/export","production-context","tempo-map","midi-arrangements","production-listening"];
      const results=await Promise.allSettled(names.map(name=>read(base+"/"+name)));
      if(start!==revision())throw Error("Mix changed during analysis. Run again.");
      setPhase("Collecting saved musical evidence");
      const values=results.map(row=>row.status==="fulfilled"?row.value:null);
      const errors=results.flatMap((row,i)=>row.status==="rejected"?[names[i]+": "+String(row.reason)]:[]);
      let tempo:Evidence["tempo"]=values[2]?.asset||null;
      if(results[2].status==="fulfilled" && !tempo?.observations.length && !tempo?.anchors.length){
        try{
          setPhase("Rendering tempo analysis snapshot");
          const blob=await renderMix();
          if(blob.size>200*1024*1024)throw Error("Mix exceeds whole-song snapshot limit; use Tempo map for section measurements.");
          const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()))).map(x=>x.toString(16).padStart(2,"0")).join("");
          if(start!==revision())throw Error("Mix changed during render");
          const form=new FormData();form.append("audio",blob,"tempo-measurement.wav");form.append("project_id",projectId);form.append("recipe_revision",digest);form.append("section_ids","[]");
          const upload=await fetch("/api/settings/models/q4/snapshot",{method:"POST",body:form});
          const snap=await upload.json();if(!upload.ok||!snap.snapshot_id)throw Error(snap.detail||"Snapshot unavailable");
          const request=async(path:string,method:string,body:object)=>{const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.detail||"HTTP "+response.status);return result;};
          if(!tempo)tempo=await request("/tempo-map","POST",{duration_samples:Math.round(durationSeconds*48000)});
          setPhase("Measuring candidate pulse rates");
          const measured=await request("/tempo-map/measure","POST",{snapshot_id:snap.snapshot_id});
          if(start!==revision())throw Error("Mix changed during tempo measurement");
          if(!tempo)throw Error("Tempo asset unavailable");
          if(measured.windows?.length)tempo=await request("/tempo-map","PATCH",{asset_id:tempo.asset_id,base_revision:tempo.revision,observations:measured.windows});
        }catch(e){errors.push("tempo measurement: "+String(e));}
      }
      if(start!==revision())throw Error("Mix changed during analysis. Run again.");
      setData({metrics,stems,splits,lyrics:values[0]?.section_lyrics||{},context:values[1]?.sections||{},
        tempo,midi:values[3]?.arrangements||[],moss:values[4]||{available:false},errors});
      setStamp(start);
    }catch(e){setError("ERROR: "+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);setPhase("");}
  }
  return <details className="setting-tool-section">
    <summary>Unified musical review</summary>
    {error&&<p role="alert" className="error-message">{error}</p>}
    {data?.errors.map(message=><p key={message} role="alert" className="error-message">{message}</p>)}
    {stale&&<p role="alert">Mix changed. Refresh before relying on these measurements.</p>}
    <Button size="compact" variant="primary" disabled={busy} onClick={()=>void run()}>{busy?"Analyzing...":"Analyze project"}</Button>
    {busy&&<p role="status">{phase}</p>}
    {data&&<>
      <p>Review only; missing tempo evidence may be saved as unverified candidates. Audio and accepted anchors are unchanged.</p>
      <p>Tempo: {data.errors.some(x=>x.startsWith("tempo-map:"))?"Unavailable":`${data.tempo?.anchors.length||0} accepted anchors; ${data.tempo?.observations.length||0} saved observations.`}</p>
      {data.tempo?.anchors.map(a=><p key={a.sample}>{(a.sample/data.tempo!.sample_rate).toFixed(2)}s: {a.bpm} BPM, {a.meter.join("/")}</p>)}
      {data.tempo?.observations.length? <details><summary>Pulse candidates ({data.tempo.observations.filter(o=>o.bpm!==null).length}/{data.tempo.observations.length} windows; saved source freshness not checked)</summary>{data.tempo.observations.map(o=><p key={o.id}>{(o.start_sample/48000).toFixed(1)}-{(o.end_sample/48000).toFixed(1)}s: {o.bpm??"Unclear"} {o.bpm!==null?"BPM":""} {o.alternatives.length?" | alternatives "+o.alternatives.join(", "):""} ({o.status})</p>)}</details>:null}
      <p>MIDI: {data.errors.some(x=>x.startsWith("midi-arrangements:"))?"Unavailable":`${data.midi.length} saved arrangements (source freshness unverified).`}</p>
      {data.midi.map(a=><p key={a.asset_id}>{a.source.track_id}: {a.note_count} notes, revision {a.revision}, {a.source.method}</p>)}
      <p>Harmony: not yet integrated. Missing analysis is not a negative finding.</p>
      <p>MOSS: {data.moss.available?"Saved section observation; unverified":"No available section observation"}.</p>
      {sections.map(s=>{
        const m=data.metrics.find(row=>row.sectionId===s.id);
        const context=data.context[s.id];
        return <details key={s.id}><summary>{s.kind} {s.number??""}{m?" | "+m.rmsDbfs.toFixed(1)+" dBFS":""}</summary>
          {m&&<p>Sampled peak {m.peakDbfs.toFixed(1)} dBFS; width {m.widthDb.toFixed(1)} dB; L/R {m.balanceDb.toFixed(1)} dB.</p>}
          {context&&<p>Reviewed direction ({context.origin}): {context.tone}. {context.note}</p>}
          {data.lyrics[s.id]&&<p style={{whiteSpace:"pre-wrap"}}>{data.lyrics[s.id]}</p>}
          {(() => {
            const split=data.splits.filter(x=>x.sectionId===s.id);
            const parent=data.stems.filter(x=>x.sectionId===s.id&&!split.some(y=>y.filename===x.filename));
            const active=[...split.filter(x=>Math.max(x.leftRmsDbfs,x.rightRmsDbfs)>-60).map(x=>x.filename),...parent.filter(x=>x.rmsDbfs>-60).map(x=>x.filename)];
            return <><p>Prominent stem activity (above -60 dBFS): {active.length?active.join(", "):"None"}</p>
              <details><summary>Stem measurements ({split.length+parent.length})</summary>
              {split.map(x=><p key={x.filename}>{x.filename}: L {x.leftRmsDbfs.toFixed(1)}, R {x.rightRmsDbfs.toFixed(1)} dBFS</p>)}
              {parent.map(x=><p key={x.filename}>{x.filename}: {x.rmsDbfs.toFixed(1)} dBFS dry RMS</p>)}
              </details></>;
          })()}
          {data.moss.section_id===s.id&&<details><summary>Unverified MOSS observation</summary><p>{data.moss.review}</p></details>}
        </details>;
      })}
    </>}
  </details>;
}
