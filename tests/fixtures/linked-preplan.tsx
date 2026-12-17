import React from 'react';
import {createRoot} from 'react-dom/client';
import ArrivalPreplans from '../../app/arrival/workspace';
import {blankPlan} from '../../app/arrival/lib/preplan';

if(location.hostname!=='127.0.0.1')throw Error('Local fixture only.');
const id='fictional-property',name='Fictional practice property',address='100 Test Way';
const data={...blankPlan(),name,address,imported:{recordId:'native-'+id,sources:[],importedAt:'baseline',linkedHydrantIds:[]}};
const plan={id,name,address,working:data,published:data,status:'published',revision:1,publishedRevision:1,publishedAt:'2026-01-01',createdAt:'2026-01-01',updatedAt:'2026-01-01'};
window.fetch=async(input,init)=>{
 if(init?.method&&init.method!=='GET')throw Error('Read-only fixture.');
 if(input==='/api/arrival/session')return Response.json({user:{id:'fixture',name:'Fixture'},permissions:['field_preplans.view'],department:{id:'fixture-department',name:'Test'}});
 if(input==='/api/arrival/plans')return Response.json({plans:[plan]});
 if(input==='/api/arrival/imports')return Response.json({records:[]});
 if(String(input).startsWith('/api/arrival/observations'))return Response.json({observations:JSON.parse(localStorage.getItem('fixture-notes')||'[]'),limited:false});
 return Response.json({error:'Not provided by local fixture.'},{status:404});
};
createRoot(document.getElementById('root')!).render(<ArrivalPreplans inspectionPilot/>);
