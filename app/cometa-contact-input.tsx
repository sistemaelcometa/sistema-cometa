"use client";

import * as React from "react";
import {contactNameKey} from "@/lib/cometa-contacts";
import type {CometaContact} from "@/lib/cometa-contacts";

export function CometaContactInput({id,label,value,contacts,onChange,onBlur,children,required=false}:{id:string;label:string;value:string;contacts:CometaContact[];onChange:(value:string)=>void;onBlur?:(event:React.FocusEvent<HTMLInputElement>)=>void;children?:React.ReactNode;required?:boolean}){
 const [open,setOpen]=React.useState(false),[active,setActive]=React.useState(-1);
 const container=React.useRef<HTMLDivElement>(null),input=React.useRef<HTMLInputElement>(null);
 const query=contactNameKey(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 const matches=query?contacts.filter(contact=>contactNameKey(contact.name).normalize('NFD').replace(/[\u0300-\u036f]/g,'').includes(query)):[];
 const expanded=open&&matches.length>0,listId=id+'-suggestions';
 function choose(contact:CometaContact){onChange(contact.name);input.current?.focus();setOpen(false);setActive(-1)}
 function keyDown(event:React.KeyboardEvent<HTMLInputElement>){
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();setOpen(false);setActive(-1);return}
  if((event.key==='ArrowDown'||event.key==='ArrowUp')&&matches.length){
   event.preventDefault();setOpen(true);
   setActive(current=>event.key==='ArrowDown'?(current+1)%matches.length:(current<=0?matches.length-1:current-1));
  }else if(event.key==='Enter'&&expanded&&active>=0&&matches[active]){event.preventDefault();choose(matches[active])}
 }
 React.useEffect(()=>{if(expanded&&active>=0)document.getElementById(listId+'-'+active)?.scrollIntoView({block:'nearest'})},[active,expanded,listId]);
 return <div className="field" ref={container}>
  <label htmlFor={id}>{label}</label>
  <div className="cometa-contact-input">
   <input ref={input} id={id} name={id} type="text" autoComplete="off" required={required} maxLength={200} value={value} placeholder="Escribí un nombre" role="combobox" aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded?listId:undefined} aria-activedescendant={expanded&&active>=0?listId+'-'+active:undefined}
    onChange={event=>{onChange(event.target.value);setActive(-1);setOpen(true)}} onFocus={()=>{setOpen(true);setActive(-1)}} onKeyDown={keyDown}
    onBlur={event=>{if(event.relatedTarget instanceof Node&&container.current?.querySelector('[role="listbox"]')?.contains(event.relatedTarget))return;setOpen(false);setActive(-1);onBlur?.(event)}}/>
   {expanded&&<div id={listId} role="listbox" aria-label={'Sugerencias de '+label.toLocaleLowerCase('es-AR')} className="cometa-contact-suggestions">{matches.map((contact,index)=><button id={listId+'-'+index} key={contact.id} type="button" role="option" tabIndex={-1} aria-selected={active===index} className={active===index?'active':''} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(contact)}><span>{contact.name}</span>{(contact.tax_id||contact.contact)&&<small>{contact.tax_id||contact.contact}</small>}</button>)}</div>}
  </div>
  {children}
 </div>;
}
