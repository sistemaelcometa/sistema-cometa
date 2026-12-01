"use client";
import * as React from "react";
import {argentinaDay} from "@/lib/argentina-day";
import {reminderDate,reminderFrequency} from "@/lib/scheduled-reminders";
import type {RepeatUnit,ScheduledReminder} from "@/lib/scheduled-reminders";
import {useScheduledReminders} from "./scheduled-reminders";

export function ScheduledReminderManager({onClose}:{onClose:()=>void}){
 const context=useScheduledReminders()!;
 const [editing,setEditing]=React.useState<ScheduledReminder|null|undefined>(context.canWrite?null:undefined),[removing,setRemoving]=React.useState<ScheduledReminder|null>(null),[error,setError]=React.useState('');
 const {data,canWrite,busy,loading,mutate}=context;
 const dialog=React.useRef<HTMLElement>(null);
 React.useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;
  dialog.current?.querySelector<HTMLElement>('input,button')?.focus();void context.refresh();
  return()=>{if(previous?.isConnected)previous.focus()};
 },[]);
 React.useEffect(()=>{if(editing!==undefined){dialog.current?.scrollTo({top:0});dialog.current?.querySelector<HTMLInputElement>('input')?.focus()}},[editing]);
 function keyDown(event:React.KeyboardEvent){
  if(event.key==='Escape'){event.stopPropagation();if(!busy)onClose();return}
  if(event.key!=='Tab')return;
  const elements=Array.from(dialog.current?.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')||[]),first=elements[0],last=elements.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
 }
 async function remove(){
  if(!removing)return;setError('');
  try{await mutate('archive_scheduled_reminder',{target_reminder_id:removing.id,expected_revision:removing.revision});if(editing?.id===removing.id)setEditing(undefined);setRemoving(null)}
  catch(err){setError((err as {message?:string}).message||'No se pudo eliminar el recordatorio.')}
 }
 return <div className="modal-backdrop stacked-modal"><section ref={dialog} className="modal wide-modal scheduled-reminder-manager" role="dialog" aria-modal="true" aria-label="Programar recordatorios" onKeyDown={keyDown}>
  <div className="section-title"><h3>Recordatorios</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div>
  {canWrite&&editing===undefined&&<button className="primary-button" disabled={busy} onClick={()=>{setError('');setEditing(null)}}>Nuevo recordatorio</button>}
  {canWrite&&editing!==undefined&&<ReminderForm key={editing?.id||'new'} initial={editing} today={data?.today||argentinaDay()} onCancel={()=>setEditing(undefined)} onSaved={()=>setEditing(undefined)}/>}
  <h4>Programados</h4>
  <article className="scheduled-reminder-row"><div><strong>Pagar Santiago</strong><p>Automático · El día 5 de cada mes</p></div><span className="status-pill neutral">Automático</span></article>
  {loading&&<p role="status">Cargando recordatorios...</p>}
  {context.error&&<p className="warning-box" role="alert">{context.error} <button className="small-button" disabled={busy} onClick={()=>void context.refresh()}>Reintentar</button></p>}
  {data?.reminders.map(row=><article className="scheduled-reminder-row" key={row.id}><div><strong>{row.title}</strong>{row.detail&&<p>{row.detail}</p>}<p>{reminderFrequency(row.repeat_unit,row.repeat_every)} · {row.next_due_date?'Próximo aviso: '+reminderDate(row.next_due_date):'Completado'}{row.snoozed_until&&row.snoozed_until>data.today?' · Pospuesto hasta '+reminderDate(row.snoozed_until):''}</p></div>{canWrite&&<div className="inline-actions"><button className="small-button" disabled={busy} onClick={()=>{setError('');setRemoving(null);setEditing(row)}}>Editar</button><button className="small-button" disabled={busy} onClick={()=>{setError('');setRemoving(row)}}>Eliminar</button></div>}</article>)}
  {removing&&<div className="warning-box"><p>¿Eliminar el recordatorio «{removing.title}»?</p><div className="inline-actions"><button className="secondary-button" disabled={busy} onClick={()=>setRemoving(null)}>Cancelar eliminación</button><button className="primary-button" disabled={busy} onClick={()=>void remove()}>Eliminar recordatorio</button></div></div>}
  {error&&<p className="warning-box" role="alert">{error}</p>}
 </section></div>;
}

function ReminderForm({initial,today,onCancel,onSaved}:{initial:ScheduledReminder|null;today:string;onCancel:()=>void;onSaved:()=>void}){
 const {busy,mutate}=useScheduledReminders()!;
 const [id]=React.useState(()=>initial?.id||crypto.randomUUID());
 const [title,setTitle]=React.useState(initial?.title||''),[detail,setDetail]=React.useState(initial?.detail||''),[date,setDate]=React.useState(initial?.start_date||today);
 const [unit,setUnit]=React.useState<RepeatUnit>(initial?.repeat_unit||'once'),[every,setEvery]=React.useState(String(initial?.repeat_every||1)),[error,setError]=React.useState('');
 async function save(event:React.FormEvent){
  event.preventDefault();if(busy)return;setError('');
  const count=unit==='once'?1:Number(every);
  if(!title.trim()||!date||!Number.isInteger(count)||count<1||count>365){setError('Completá el título, la fecha y un intervalo entre 1 y 365.');return}
  try{await mutate('save_scheduled_reminder',{target_reminder_id:id,entry_title:title.trim(),entry_detail:detail.trim(),entry_start_date:date,entry_repeat_unit:unit,entry_repeat_every:count,expected_revision:initial?.revision||0});onSaved()}
  catch(err){setError((err as {message?:string}).message||'No se pudo guardar el recordatorio. Podés reintentar.')}
 }
 return <form className="modal-form scheduled-reminder-form" autoComplete="off" onSubmit={save}>
  <h4>{initial?'Editar recordatorio':'Nuevo recordatorio'}</h4>
  <fieldset className="cometa-form-fields" disabled={busy}><div className="form-grid">
   <label className="form-wide">Qué recordar<input autoComplete="off" required maxLength={200} value={title} onChange={event=>setTitle(event.target.value)} placeholder="Ej.: Pagar seguro"/></label>
   <label>Fecha del primer aviso<input type="date" autoComplete="off" required min="1900-01-01" max="9999-12-31" value={date} onChange={event=>setDate(event.target.value)}/></label>
   <label>Repetición<select aria-label="Repetición" value={unit} onChange={event=>setUnit(event.target.value as RepeatUnit)}><option value="once">Una sola vez</option><option value="day">Días</option><option value="week">Semanas</option><option value="month">Meses</option><option value="year">Años</option></select></label>
   {unit!=='once'&&<label>Cada<input aria-label="Cada" type="number" min={1} max={365} step={1} required value={every} onChange={event=>setEvery(event.target.value)}/><small>{reminderFrequency(unit,Number(every)||1)}</small></label>}
   <div className="field form-wide"><label htmlFor={id+'-detail'}>Detalle (opcional)</label><textarea id={id+'-detail'} autoComplete="off" rows={2} maxLength={2000} value={detail} onChange={event=>setDetail(event.target.value)}/></div>
  </div></fieldset>
  {unit!=='once'&&<small>Al completarlo, pasa a la siguiente fecha futura de esta programación. Los meses cortos usan su último día.</small>}
  {initial&&<small>Cambiar la fecha o repetición reinicia la programación desde la fecha elegida.</small>}
  {error&&<p className="warning-box" role="alert">{error}</p>}
  <div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':'Guardar recordatorio'}</button></div>
 </form>;
}
