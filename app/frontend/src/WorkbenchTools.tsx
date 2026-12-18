import {useEffect,useRef,useState,type ReactNode,type PointerEvent} from "react";
import {AceServiceControls} from "./AceServiceControls";
export type WorkbenchTool="songText"|"sectionEdit"|"cleanup"|"accompaniment"|"bassMidi"|"ab"|"ending"|"zoom"|"loop"|"channels"|"download"|"narrative"|"moss"|"tempoMap"|"planner";
export const TOOL_ITEMS:{id:WorkbenchTool;icon:string;label:string}[]=[
  {id:"sectionEdit",icon:"≡",label:"Edit sections"},
  {id:"cleanup",icon:"◇",label:"Sound cleanup & forensics"},
  {id:"accompaniment",icon:"♫",label:"Generate accompaniment"},
  {id:"moss",icon:"◎",label:"MOSS music understanding"},
  {id:"planner",icon:"✦",label:"Production planner"},
  {id:"tempoMap",icon:"♩",label:"Tempo map"},
  {id:"bassMidi",icon:"◷",label:"Stem tools"},
  {id:"ab",icon:"◉",label:"A/B comparison"},
  {id:"narrative",icon:"≋",label:"Narrative dynamics"},
  {id:"ending",icon:"⇥",label:"Ending"},
  {id:"zoom",icon:"⌕",label:"Zoom"},
  {id:"loop",icon:"↻",label:"Region loop"},
  {id:"channels",icon:"◫",label:"Split channels"},
  {id:"download",icon:"⇩",label:"Download"}
];
export function ToolWindow({name,onClose,children,order=0,onFocus,locked=false,onCancelLocked}:{name:string;onClose:()=>void;children:ReactNode;order?:number;onFocus?:()=>void;locked?:boolean;onCancelLocked?:()=>void}){
  const [pos,setPos]=useState<{x:number;y:number}|null>(null);
  const [aceStatus,setAceStatus]=useState<"ready"|"unavailable"|"unknown">("unknown");
  const [aceControlsOpen,setAceControlsOpen]=useState(false);
  const initialPlacement=useRef({right:75+order*24,top:90+order*26});
  const drag=useRef<{x:number;y:number;startX:number;startY:number}|null>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const first=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    previousFocus.current=document.activeElement as HTMLElement;
    // Never steal keyboard transport focus when opening supplementary tools.
    return()=>previousFocus.current?.focus();
  },[]);
  useEffect(()=>{
    if(name!=="Generate accompaniment")return;
    let alive=true;
    const refresh=()=>{void fetch("/api/ace/discovery",{cache:"no-store"})
      .then(response=>response.ok?response.json():Promise.reject(Error("ACE unavailable")))
      .then((data:{status:string;ready?:boolean})=>{if(alive)setAceStatus(data.ready?"ready":"unavailable");})
      .catch(()=>{if(alive)setAceStatus("unavailable");});};
    refresh();
    const id=window.setInterval(refresh,5000);
    return()=>{alive=false;window.clearInterval(id);};
  },[name]);
  function begin(e:PointerEvent<HTMLElement>){
    if(e.button!==0)return;
    const parent=e.currentTarget.parentElement;
    if(!parent)return;
    const rect=parent.getBoundingClientRect();
    drag.current={x:e.clientX,y:e.clientY,startX:rect.left,startY:rect.top};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent<HTMLElement>){
    if(!drag.current)return;
    const nextX=drag.current.startX+e.clientX-drag.current.x;
    const nextY=drag.current.startY+e.clientY-drag.current.y;
    setPos({x:Math.max(0,Math.min(window.innerWidth-80,nextX)),y:Math.max(0,Math.min(window.innerHeight-60,nextY))});
  }
  return <section className="song-floating-tool" role="dialog" aria-label={name}
      onPointerDown={onFocus}
      style={{...(pos?{left:pos.x,top:pos.y,right:"auto"}:initialPlacement.current),zIndex:110+order}}
      onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();if(!locked)onClose();}}}>
    <div className="song-floating-tool-header" onPointerDown={locked?undefined:begin} onPointerMove={move}
      onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
      <strong>{name}</strong>
      {name==="Generate accompaniment"&&<button type="button" className={"song-ace-header-status is-"+aceStatus}
        title={"ACE service: "+aceStatus+" - click to manage"} aria-label={"ACE service "+aceStatus+"; manage service"}
        aria-expanded={aceControlsOpen} onPointerDown={e=>e.stopPropagation()} onClick={()=>setAceControlsOpen(value=>!value)}/>}
      <button ref={first} type="button" aria-label={"Close "+name} onPointerDown={e=>e.stopPropagation()} onClick={onClose} disabled={locked} title={locked?"Processing audio; wait for operation to finish":"Dismiss tool"}>×</button>
    </div>
    <div className="song-floating-tool-content" onWheel={event=>{event.stopPropagation();}}>
      {name==="Generate accompaniment"&&<div className="song-ace-service-panel" hidden={!aceControlsOpen}>
        <AceServiceControls open={aceControlsOpen} contextual/>
      </div>}
      {children}
    </div>
    {locked&&<div className="song-tool-busy-shield" role="status" aria-live="polite">
      <div className="song-deshimmer-spinner" aria-hidden="true"/>
      <strong>Cleaning stem...</strong>
      {onCancelLocked&&<button type="button" onClick={onCancelLocked}>Cancel cleanup</button>}
    </div>}
  </section>;
}
