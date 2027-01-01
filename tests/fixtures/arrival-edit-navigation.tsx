import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import QuickPreplan from '../../app/arrival/ui/quick-preplan';
import BuildingDetailEditor from '../../app/arrival/ui/building-details';
import Editor, {type Draft} from '../../app/arrival/ui/editor';
import {blankPlan} from '../../app/arrival/lib/preplan';
import {ArrivalAccess} from '../../app/arrival/access';
import {preplanDetailDraft} from '../../app/arrival/lib/edit-navigation';
import '../../app/arrival/arrival.css';

const storageKey='fixture-preplan-edit-navigation';
localStorage.removeItem(storageKey);
const options = new URLSearchParams(location.search);
const contrastMode=options.get('contrast');
const contrastStep=options.has('step') ? Math.min(5,Math.max(0,Number(options.get('step')) || 0)) : 5;
if (contrastMode) {
 await import('../../app/globals.css');
 await import('../../app/portal-usability.css');
 await import('../../app/workflow-usability.css');
 await import('../../app/portal-contrast.css');
 await import('../../app/readability.css');
}
const requests: string[] = [];
let revision = 7;
window.fetch=async(input,init)=>{
 if(input==='/api/arrival/plans/fixture-preplan/transition' && init?.method==='POST'){
   const body=JSON.parse(String(init.body));
   if(body.revision!==revision)throw new Error("Wrong review revision");
   if(body.action==='submit-and-publish'&&(!options.has("publisher")||!body.acknowledged))throw new Error("Missing approval");
   requests.push(body.action);
   document.getElementById('fixture-writes')!.textContent=requests.join(',');
   if(options.has("conflict")) return Response.json({error:"A newer version was saved."},{status:409});
   return Response.json({plan:{id:"fixture-preplan",revision:++revision,status:body.action==="submit"?"review":"published"}});
 }
 if(input!=='/api/arrival/plans/fixture-preplan'||init?.method!=='PUT')throw new Error('Only isolated draft saves are supported.');
 const submitted=JSON.parse(String(init.body));
 requests.push(init.method);
 document.getElementById('fixture-writes')!.textContent=requests.join(',');
 if(options.has('retry')&&requests.length===1)return Response.json({error:'Fictional save failed. Try again.'},{status:503});
 if(submitted.revision!==revision)return Response.json({error:'Outdated draft'},{status:409});
 return Response.json({plan:{id:submitted.id,status:'draft',revision:++revision,working:submitted.data}});
};
function fixturePlan(){
 const p=blankPlan();
 if(options.has("ready")){
   Object.assign(p,{city:"Example",region:"IL",entrance:"Front",occupancy:"Unknown",basement:"Unknown",hydrant:"Unknown",hydrantStatus:"Unknown",hazardStatus:"Unknown"});
   for(const system of Object.values(p.systems))system.answer="Unknown";
 }
 return p;
}
function Fixture(){
 const [draft,setDraft]=useState<Draft>({id:'fixture-preplan',revision:7,kind:contrastMode==='full'?'full':'quick',data:{...fixturePlan(),roof:options.get('roof') ?? 'Unknown',name:'Fictional training building',address:'100 Example Street',addressConfirmed:true,scope:contrastMode==='full'?'full':'quick',step:contrastStep}});
 const [dark,setDark]=useState(options.get('theme')==='dark');
 const [outlineEditorOpen,setOutlineEditorOpen]=useState(true);
 const Component=draft.kind==='full'?Editor:QuickPreplan;
 return <>
 <nav className="mobile-bottom-tabs" aria-label="Primary mobile navigation"><button>Today</button><button>Schedule</button><button>More</button></nav>
 <div id="portal-workspace" data-page="Field Preplans">
  <div className="arrival-app" data-theme={dark?'dark':'light'}>
   <p>Fictional local test. No department records or server saves.</p>
   <output id="fixture-writes"/>
   <button onClick={()=>setDark(!dark)}>Toggle theme</button>
   <div className="app-shell editing">
    <aside className="sidebar" aria-hidden="true"/>
    <div className="app-content">
     <main className="main editor-main">
      <ArrivalAccess.Provider value={new Set(['field_preplans.edit',...options.has("publisher") ? ['field_preplans.publish'] : [],...options.has('no-photos') ? [] : ['field_preplans.manage_attachments']])}>
       {contrastMode==='details' ? <BuildingDetailEditor initial={{...draft,kind:'details'}} storageKey={storageKey}
        onClose={()=>{}} onSaved={()=>{}} onSubmitted={()=>{}} onPhotos={()=>{}}/> : options.has('outline-exit') ? (outlineEditorOpen ? <BuildingDetailEditor
        initial={{...draft,kind:'details',section:'outline',data:{...draft.data,latitude:'41.82',longitude:'-87.77',notes:'Keep this device note'}}}
        storageKey={storageKey} onClose={()=>setOutlineEditorOpen(false)}
        onSaved={()=>{}} onSubmitted={()=>{}} onPhotos={()=>{}}/>
        : <p>Exited to the preplan</p>) : <Component key={draft.kind} initial={draft} storageKey={storageKey}
        onClose={()=>location.reload()} onSaved={()=>{}} onSubmitted={r=>{document.getElementById("fixture-writes")!.dataset.confirmed=r.status;}}
        onEditDetails={(current:Draft,label:string)=>setDraft(preplanDetailDraft(current,label))}/>}
      </ArrivalAccess.Provider>
     </main>
    </div>
   </div>
  </div>
 </div></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
