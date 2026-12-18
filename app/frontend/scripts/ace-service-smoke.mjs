import assert from "node:assert/strict";
import {resolve} from "node:path";
import {createServer} from "vite";
import {chromium} from "playwright";

const server=await createServer({root:resolve("app/frontend"),server:{port:0,strictPort:false,host:"127.0.0.1"}});
let browser;
try{
  await server.listen();
  const port=server.httpServer.address().port;
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  let state="installed_stopped",starts=0,initializes=0,loaded=null,legoSupported=true,submissions=0;
  function runtime(){
    return {status:state.startsWith("running")?"connected":"unavailable",
      ready:state==="running_ready",loaded_model:loaded,
      models:[{name:"acestep-v15-turbo",reported_tasks:["cover"]},{name:"acestep-v15-base",reported_tasks:legoSupported?["lego"]:[]}]};
  }
  function service(){
    return {state,installed:true,owned:state!=="installed_stopped",pid:123,
      installation:"QA ACE",can_start:state==="installed_stopped",can_stop:true,runtime:runtime()};
  }
  await page.route("**/api/**",async route=>{
    const path=new URL(route.request().url()).pathname;
    let json,status=200;
    if(path==="/api/ace/discovery")json=runtime();
    else if(path==="/api/ace/service")json=service();
    else if(path==="/api/ace/models/install")json={installed:true,running:false,phase:"complete",checkpoint_root:"QA checkpoints"};
    else if(path==="/api/ace/service/start"){
      assert.equal(route.request().method(),"POST");
      starts++;
      if(starts===1){status=409;json={detail:"QA start failed"};}
      else{state="starting";json=service();}
    }else if(path==="/api/ace/service/initialize"){
      assert.equal(route.request().method(),"POST");
      const requested=route.request().postDataJSON().model;
      assert.equal(requested,initializes===0?"acestep-v15-base":"acestep-v15-turbo");
      initializes++;loaded=requested;state="running_ready";json=service();
    }else if(path==="/api/projects/qa/ace/candidates"){
      if(route.request().method()==="POST"){
        submissions++;assert.equal(route.request().postDataJSON().prompt,"dark orchestral");
        if(submissions===1){status=409;json={detail:"Project original recording is unavailable"};}
        else{status=422;json={detail:[{loc:["body","seed"],msg:"Invalid seed"}]};}
      }else json={candidates:[]};
    }
    else throw Error("Unexpected API request "+path);
    await route.fulfill({status,json});
  });
  await page.goto("http://127.0.0.1:"+port+"/tests/ace-service-fixture.html");
  const dialog=page.getByRole("dialog",{name:"Generate accompaniment"});
  const alert=dialog.getByRole("button",{name:"ACE service unavailable; manage service"});
  const generate=dialog.getByRole("button",{name:"Generate Lego instrument"});
  await alert.waitFor();
  await dialog.getByLabel("Direction").fill("dark orchestral");
  assert.equal(await generate.isDisabled(),true);
  await alert.focus();
  await page.keyboard.press("Enter");
  assert.equal(await alert.getAttribute("aria-expanded"),"true");
  const start=dialog.getByRole("button",{name:"Start ACE"});
  await start.click();
  await dialog.getByRole("alert").filter({hasText:"ERROR: QA start failed"}).waitFor();
  await start.click();
  await dialog.getByText("Waiting for ACE to connect...").waitFor();
  state="running_uninitialized";
  await dialog.getByRole("button",{name:"Load Base"}).waitFor();
  // Reproduce user QA: the service has loaded Turbo, but Lego is selected.
  loaded="acestep-v15-turbo";state="running_ready";
  const mismatch=dialog.getByRole("button",{name:"Turbo loaded; Lego requires Base; manage service"});
  await mismatch.waitFor({timeout:12000});
  assert.equal(await mismatch.getAttribute("class"),"song-ace-header-status is-unavailable");
  assert.equal(await generate.isDisabled(),true);
  await dialog.getByLabel("Method").selectOption("cover");
  await dialog.getByRole("button",{name:"Turbo ready for Cover; manage service"}).waitFor();
  assert.equal(await dialog.getByRole("button",{name:"Generate experimental Cover"}).isEnabled(),true);
  await dialog.getByLabel("Method").selectOption("lego");
  await mismatch.waitFor();
  assert.equal(await generate.isDisabled(),true);
  assert.equal(initializes,0);
  await dialog.getByRole("button",{name:"Switch to Base"}).click();
  await dialog.getByText("Base active",{exact:true}).waitFor();
  const ready=dialog.getByRole("button",{name:"Base ready for Lego; manage service"});
  await ready.waitFor({timeout:12000});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Generate Lego instrument"&&!button.disabled));
  assert.equal(await dialog.getByLabel("Direction").inputValue(),"dark orchestral");
  await ready.click();
  assert.equal(await ready.getAttribute("aria-expanded"),"false");
  assert.equal(await generate.isEnabled(),true);
  // Same checkpoint but missing Lego capability is not a green state.
  legoSupported=false;
  await dialog.getByRole("button",{name:"Base loaded but Lego support is not reported; manage service"}).waitFor({timeout:12000});
  assert.equal(await generate.isDisabled(),true);
  legoSupported=true;
  await ready.waitFor({timeout:12000});
  assert.equal(await generate.isEnabled(),true);
  await dialog.getByLabel("Method").selectOption("cover");
  const reverse=dialog.getByRole("button",{name:"Base loaded; Cover requires Turbo; manage service"});
  await reverse.waitFor();
  assert.equal(await dialog.getByRole("button",{name:"Generate experimental Cover"}).isDisabled(),true);
  await dialog.getByRole("button",{name:"Manage ACE",exact:true}).click();
  await dialog.getByRole("button",{name:"Switch to Turbo"}).click();
  await dialog.getByRole("button",{name:"Turbo ready for Cover; manage service"}).waitFor({timeout:12000});
  assert.equal(await dialog.getByRole("button",{name:"Generate experimental Cover"}).isEnabled(),true);
  assert.equal(await dialog.getByLabel("Direction").inputValue(),"dark orchestral");
  const cover=dialog.getByRole("button",{name:"Generate experimental Cover"});
  await cover.click();
  const blocked=dialog.getByRole("alert").filter({hasText:"ERROR: Project original recording is unavailable"});
  await blocked.waitFor();
  assert.match(await blocked.getAttribute("class"),/error-message/);
  assert.equal(await cover.isEnabled(),true);
  await cover.click();
  await dialog.getByRole("alert").filter({hasText:"ERROR: seed: Invalid seed"}).waitFor();
  assert.equal(await dialog.getByLabel("Direction").inputValue(),"dark orchestral");
  assert.equal(starts,2);assert.equal(initializes,2);assert.equal(submissions,2);
  assert.deepEqual(errors,[]);
  console.log("PASS: ACE status alert opens inline recovery, handles failure and retry, checks method-specific readiness, switches models both ways, and restores generation without dialog reload");
}finally{
  if(browser)await browser.close();
  await server.close();
}
