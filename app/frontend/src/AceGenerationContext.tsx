import {createContext,useContext} from "react";

export type AceGenerationMode="lego"|"cover";
export type AceModelName="acestep-v15-base"|"acestep-v15-turbo";
export type AceRuntime={status:string;ready?:boolean;loaded_model?:string|null;models?:{name:string;validated_tasks?:string[];reported_tasks?:string[];loaded?:boolean}[];error?:string};
export type AceReadiness={ready:boolean;tone:"ready"|"unavailable"|"unknown";message:string;requiredModel:AceModelName};

export function aceGenerationReadiness(runtime:AceRuntime|null,mode:AceGenerationMode,busy:boolean,checking:boolean):AceReadiness{
  const requiredModel=mode==="lego"?"acestep-v15-base":"acestep-v15-turbo";
  const requiredLabel=mode==="lego"?"Base":"Turbo";
  const methodLabel=mode==="lego"?"Lego":"Cover";
  const blocked=(message:string,tone:AceReadiness["tone"]="unavailable"):AceReadiness=>({ready:false,tone,message,requiredModel});
  if(busy)return blocked("ACE service action in progress");
  if(checking&&!runtime)return blocked("Checking ACE readiness","unknown");
  if(!runtime||runtime.status!=="connected")return blocked("ACE service unavailable");
  if(!runtime.ready)return blocked("ACE connected; load "+requiredLabel+" for "+methodLabel);
  if(runtime.loaded_model!==requiredModel){
    const active=runtime.loaded_model==="acestep-v15-turbo"?"Turbo":runtime.loaded_model==="acestep-v15-base"?"Base":runtime.loaded_model||"Unknown model";
    return blocked(active+" loaded; "+methodLabel+" requires "+requiredLabel);
  }
  if(mode==="lego"&&!runtime.models?.some(m=>m.name===requiredModel&&m.reported_tasks?.includes("lego")))return blocked("Base loaded but Lego support is not reported");
  return {ready:true,tone:"ready",message:requiredLabel+" ready for "+methodLabel,requiredModel};
}

export const AceGenerationContext=createContext<{
  mode:AceGenerationMode;setMode:(mode:AceGenerationMode)=>void;readiness:AceReadiness;openControls:()=>void;
}|null>(null);

export function useAceGenerationContext(){
  const context=useContext(AceGenerationContext);
  if(!context)throw Error("Accompaniment generator requires its tool window");
  return context;
}
