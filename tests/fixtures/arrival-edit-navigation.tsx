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
const requests: string[] = [];
let revision = 7;
window.fetch=async(input,init)=>{
 if(input!=='/api/arrival/plans/fixture-preplan'||init?.method!=='PUT')throw new Error('Only isolated draft saves are supported.');
 const submitted=JSON.parse(String(init.body));
 requests.push(init.method);
 document.getElementById('fixture-writes')!.textContent=requests.join(',');
 if(options.has('retry')&&requests.length===1)return Response.json({error:'Fictional save failed. Try again.'},{status:503});
 if(submitted.revision!==revision)return Response.json({error:'Outdated draft'},{status:409});
 return Response.json({plan:{id:submitted.id,status:'draft',revision:++revision,working:submitted.data}});
};
function Fixture(){
 const [draft,setDraft]=useState<Draft>({id:'fixture-preplan',revision:7,kind:'quick',data:{...blankPlan(),name:'Fictional training building',address:'100 Example Street',addressConfirmed:true,scope:'quick',step:5}});
 const [dark,setDark]=useState(false);
 const [outlineEditorOpen,setOutlineEditorOpen]=useState(true);
 const Component=draft.kind==='full'?Editor:QuickPreplan;
 return <>
 <nav className="mobile-bottom-tabs" aria-label="Primary mobile navigation"><button>Today</button><button>Schedule</button><button>More</button></nav>
 <div id="portal-workspace">
  <div className="arrival-app" data-theme={dark?'dark':'light'}>
   <p>Fictional local test. No department records or server saves.</p>
   <output id="fixture-writes"/>
   <button onClick={()=>setDark(!dark)}>Toggle theme</button>
   <div className="app-shell editing">
    <aside className="sidebar" aria-hidden="true"/>
    <div className="app-content">
     <main className="main editor-main">
      <ArrivalAccess.Provider value={new Set(options.has('no-photos') ? [] : ['field_preplans.manage_attachments'])}>
       {options.has('outline-exit') ? (outlineEditorOpen ? <BuildingDetailEditor
        initial={{...draft,kind:'details',section:'outline',data:{...draft.data,latitude:'41.82',longitude:'-87.77',notes:'Keep this device note'}}}
        storageKey={storageKey} onClose={()=>setOutlineEditorOpen(false)}
        onSaved={()=>{}} onSubmitted={()=>{}} onPhotos={()=>{}}/>
        : <p>Exited to the preplan</p>) : <Component key={draft.kind} initial={draft} storageKey={storageKey}
        onClose={()=>location.reload()} onSaved={()=>{}} onSubmitted={()=>{}}
        onEditDetails={(current:Draft,label:string)=>setDraft(preplanDetailDraft(current,label))}/>}
      </ArrivalAccess.Provider>
     </main>
    </div>
   </div>
  </div>
 </div></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
