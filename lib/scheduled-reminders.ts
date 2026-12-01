export type RepeatUnit='once'|'day'|'week'|'month'|'year';
export type ScheduledReminder={
 id:string;title:string;detail:string;start_date:string;repeat_unit:RepeatUnit;repeat_every:number;
 next_due_date:string|null;snoozed_until:string|null;last_completed_at:string|null;revision:number;visible:boolean;
};
export type ScheduledReminderData={today:string;reminders:ScheduledReminder[]};
export const reminderDate=(value:string)=>value.split('-').reverse().join('/');
export function reminderFrequency(unit:RepeatUnit,every:number){
 if(unit==='once')return 'Una sola vez';
 const labels={day:['día','días'],week:['semana','semanas'],month:['mes','meses'],year:['año','años']};
 return 'Cada '+(every===1?labels[unit][0]:every+' '+labels[unit][1]);
}
