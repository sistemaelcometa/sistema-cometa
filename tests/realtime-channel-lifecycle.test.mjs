import assert from 'node:assert/strict';
import test from 'node:test';
import {RealtimeClient} from '@supabase/supabase-js';
import {realtimeChannelName} from '../lib/realtime-channel.ts';

const filter={event:'*',schema:'public',table:'monthly_payment_reminder_states',filter:'organization_id=eq.fixture'};
function offlineClient(){
 const client=new RealtimeClient('ws://fixture.invalid/socket',{params:{apikey:'local-test-only'},timeout:25});
 // Exercise the installed SDK's channel registry and join states without any network.
 client.connect=()=>{};
 return client;
}

test('installed Supabase SDK reproduces the reported callback error when a subscribed topic is reused',async()=>{
 const client=offlineClient();
 try{
  const old=client.channel('monthly-reminder:fixture').on('postgres_changes',filter,()=>{}).subscribe();
  assert.equal(client.channel('monthly-reminder:fixture'),old);
  assert.throws(()=>client.channel('monthly-reminder:fixture').on('postgres_changes',filter,()=>{}),/cannot add.*postgres_changes.*after.*subscribe/);
 }finally{await client.removeAllChannels()}
});

test('a fresh topic per effect survives overlapping mounts and delayed cleanup without removing the new subscription',async()=>{
 const client=offlineClient();
 try{
  for(const scope of ['monthly-reminder:org','scheduled-reminders:org','org-realtime-org','cometa-org','grain-unloadings:org']){
   const firstName=realtimeChannelName(scope),secondName=realtimeChannelName(scope);
   assert.notEqual(firstName,secondName);
   const first=client.channel(firstName).on('postgres_changes',filter,()=>{}).subscribe();
   const unsubscribe=first.unsubscribe.bind(first);let release;
   first.unsubscribe=async()=>{await new Promise(resolve=>{release=resolve});return unsubscribe()};
   const removing=client.removeChannel(first);
   const second=client.channel(secondName).on('postgres_changes',filter,()=>{}).subscribe();
   assert.notEqual(first,second);assert.ok(second.joinedOnce);
   release();await removing;
   assert.ok(client.getChannels().includes(second));assert.ok(!client.getChannels().includes(first));
   await client.removeChannel(second);
  }
 }finally{await client.removeAllChannels()}
});
