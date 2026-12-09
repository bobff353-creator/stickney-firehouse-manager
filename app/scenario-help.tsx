"use client";
import {useState} from 'react';
import type {PortalPage} from './portal-navigation';

const practice = {
 Inventory: {
  prompt: "Two checklist items are still pending. The last result you entered shows that the save was unconfirmed. What should you do next?",
  options: ["Return to the unconfirmed item and retry the save", "Start a second check for the same rig", "Submit the check as complete"],
  feedback: ["Correct. Keep your entry, confirm the save, and finish the remaining items before submitting.", "Resume the current check so the work you already entered stays together.", "Wait for all required items and confirmed saves before submitting."],
 },
 Scheduling: {
  prompt: "You can work Tuesday from noon to 6 PM. How do you tell the scheduler?",
  options: ["Save Tuesday as available from noon to 6 PM", "Leave Tuesday blank", "Offer a trade for Tuesday"],
  feedback: ["Correct. The saved time tells staffing when you can work. Check My Shifts later for an actual assignment.", "A blank date gives staffing no availability to use.", "Trades are for shifts you already hold. Enter your availability for Tuesday instead."],
 },
} as const;

export function WorkflowPractice({page}:{page:keyof typeof practice}) {
 const [answer,setAnswer]=useState<number|null>(null);
 const exercise=practice[page];
 return <div className="scenario-guide"><p>{exercise.prompt}</p><div className="workspace-help-tabs" role="group" aria-label="Practice choices">
  {exercise.options.map((option,index)=><button type="button" key={option} aria-pressed={answer===index} onClick={()=>setAnswer(index)}>{option}</button>)}
 </div><p role="status">{answer===null?"Practice only. No check, shift or notification will be created.":exercise.feedback[answer]}</p>
 {answer!==null&&<button type="button" onClick={()=>setAnswer(null)}>Try again</button>}</div>;
}
export default function ScenarioHelp({page}:{page:PortalPage}){const guides:Partial<Record<PortalPage,{title:string;steps:string[]}[]>>={
 'Daily Log':[{title:'Officer handoff · five-minute guide',steps:['Save the Daily Log and resolve any save conflict.','Open Review & hand off for the signed-in shift.','Load the read-only handoff preview; review missing sources and current pending work.','Review the existing staffing, checks and closing note yourself.','Sign out only after those checks are complete; the preview does not certify them.']}],
 Inventory:[{title:'Failed equipment check · five-minute guide',steps:['Open the item and review its existing linked repair before reporting again.','Choose Issue; record the actual finding and required photo.','Save and wait for confirmation. If unconfirmed, retain the entries and retry.','Open the saved repair ID to review assignment and service evidence.','For location bulk review, choose each individual result; unreviewed items stay pending.']}],
 'Field Preplans':[{title:'Hydrant batch · five-minute guide',steps:['Open Scheduled hydrant inspection & flushing batches and create an unsaved batch.','Choose inspection or flushing work; search saved hydrants or use the selection map.','Preview the selected IDs and add them as pending work.','Enter each actual work result, date and findings. Flushing requires its saved flushing record.','Review and save. Follow-up work remains open; selection alone never completes it.']}],
 Training:[{title:'Paper training report · five-minute guide',steps:['Choose Enter a paper training report and attach the original sheet.','Enter the actual session date and documented duration; leave unclear details in draft.','Match each written roster row deliberately and enter actual attendance, including real zero for absence.','Separate Wednesday and Thursday sessions; a shared sheet does not copy credit.','Review source evidence, save the completed record and download its versioned audit packet.']}],
 'Fire Inspections':[{title:'Inspection correction · five-minute guide',steps:['Open the original saved inspection and review its version and source evidence.','Use the existing correction workflow and explain the change.','Save and resolve a version conflict before continuing.','Review proposed preplan observations separately; compare the saved property before applying.','Publishing response facts and completing an inspection are separate actions.']}]
 };return <>{(guides[page]||[]).map(g=><details className="scenario-guide" key={g.title}><summary>{g.title}</summary><ol>{g.steps.map(s=><li key={s}>{s}</li>)}</ol><p>Use real work and evidence. This guide creates no practice records.</p></details>)}</>;}
