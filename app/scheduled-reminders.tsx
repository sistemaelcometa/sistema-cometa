"use client";
import * as React from "react";
import {BellRing} from "lucide-react";
import {supabase} from "@/lib/supabase/client";
import {watchArgentinaDay} from "@/lib/argentina-day";
import {realtimeChannelName} from "@/lib/realtime-channel";
import {reminderDate,reminderFrequency} from "@/lib/scheduled-reminders";
import type {ScheduledReminder,ScheduledReminderData} from "@/lib/scheduled-reminders";
import {ScheduledReminderManager} from "./scheduled-reminder-manager";

type ReminderContext={data:ScheduledReminderData|null;canWrite:boolean;loading:boolean;busy:boolean;error:string;refresh:()=>Promise<void>;mutate:(name:string,args:Record<string,unknown>)=>Promise<void>};
const Context=React.createContext<ReminderContext|null>(null);
export const useScheduledReminders=()=>React.useContext(Context);

export function ScheduledRemindersProvider({organization,canWrite,children}:{organization:string;canWrite:boolean;children:React.ReactNode}){
 const [data,setData]=React.useState<ScheduledReminderData|null>(null),[loading,setLoading]=React.useState(true),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const mounted=React.useRef(false),sequence=React.useRef(0),working=React.useRef(false),queued=React.useRef(false);
 const refresh=React.useCallback(async()=>{
  if(!supabase)return;
  if(working.current){queued.current=true;return}
  const ticket=++sequence.current;
  try{const result=await supabase.rpc('get_scheduled_reminders',{target_organization_id:organization});if(result.error)throw result.error;if(mounted.current&&ticket===sequence.current){setData(result.data as ScheduledReminderData);setError('')}}
  catch{if(mounted.current&&ticket===sequence.current)setError('No se pudieron cargar los recordatorios programados.')}
  finally{if(mounted.current&&ticket===sequence.current)setLoading(false)}
 },[organization]);
 React.useEffect(()=>{
  mounted.current=true;void refresh();
  const focus=()=>{if(!document.hidden)void refresh()};
  const unwatch=watchArgentinaDay(()=>void refresh()),timer=window.setInterval(focus,60_000);
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
  const channel=supabase?.channel(realtimeChannelName('scheduled-reminders:'+organization)).on('postgres_changes',{event:'*',schema:'public',table:'scheduled_reminders',filter:'organization_id=eq.'+organization},()=>void refresh()).subscribe();
  return()=>{mounted.current=false;sequence.current++;unwatch();window.clearInterval(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);if(channel)void supabase?.removeChannel(channel)};
 },[organization,refresh]);
 async function mutate(name:string,args:Record<string,unknown>){
  if(!supabase||!canWrite)throw new Error('No tenés permisos para modificar recordatorios.');
  if(working.current)throw new Error('Esperá a que termine la operación en curso.');
  working.current=true;sequence.current++;setBusy(true);setError('');
  try{const result=await supabase.rpc(name,{...args,target_organization_id:organization});if(result.error)throw result.error;if(mounted.current){setData(result.data as ScheduledReminderData);setLoading(false)}}
  finally{working.current=false;if(mounted.current){setBusy(false);if(queued.current){queued.current=false;void refresh()}}}
 }
 return <Context.Provider value={{data,canWrite,loading,busy,error,refresh,mutate}}><ScheduledReminderNotices/>{children}</Context.Provider>;
}

function ScheduledReminderNotices(){
 const context=useScheduledReminders()!,[error,setError]=React.useState('');
 const {data,canWrite,busy,refresh,mutate}=context,visible=data?.reminders.filter(row=>row.visible)||[];
 async function act(row:ScheduledReminder,action:'snooze'|'complete'){
  setError('');
  try{await mutate('act_scheduled_reminder',{target_reminder_id:row.id,target_due_date:row.next_due_date,reminder_action:action})}
  catch(err){setError((err as {message?:string}).message||'No se pudo actualizar el recordatorio. Volvé a intentar.')}
 }
 if(!visible.length&&!context.error&&!error)return null;
 return <section className="scheduled-reminder-notices" aria-label="Recordatorios programados">
  {visible.length>0&&<div className="scheduled-reminder-pending">{visible.map(row=><article className="scheduled-reminder-notice" key={row.id}>
   <div className="monthly-reminder-copy"><BellRing size={26} aria-hidden="true"/><div><h3>{row.title}</h3>{row.detail&&<p>{row.detail}</p>}<p>{row.next_due_date&&reminderDate(row.next_due_date)} · {reminderFrequency(row.repeat_unit,row.repeat_every)}</p></div></div>
   {canWrite&&<div className="monthly-reminder-actions"><button className="secondary-button" disabled={busy} onClick={()=>void act(row,'snooze')}>Posponer hasta mañana</button><button className="primary-button" disabled={busy} onClick={()=>void act(row,'complete')}>Marcar como completado</button></div>}
  </article>)}</div>}
  {(context.error||error)&&<p role="alert" className="warning-box">{error||context.error} <button className="small-button" disabled={busy} onClick={()=>{setError('');void refresh()}}>Actualizar recordatorios</button></p>}
 </section>;
}

export function ScheduledReminderButton(){
 const context=useScheduledReminders(),[open,setOpen]=React.useState(false);
 if(!context)return null;
 return <><button className="secondary-button" type="button" onClick={()=>setOpen(true)}><BellRing size={16} aria-hidden="true"/>{context.canWrite?'Programar recordatorio':'Recordatorios'}</button>{open&&<ScheduledReminderManager onClose={()=>setOpen(false)}/>}</>;
}
