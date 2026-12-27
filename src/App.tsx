import {useEffect,useState} from 'react';
import type {User} from '@supabase/supabase-js';
import {authClient} from './authClient';
import {workspaceKey} from './authPolicy';
import {SmartDataAIDashboard} from './components/SmartDataAIDashboard';
import AccountDialog,{type AccountMode} from './components/AccountDialog';

const HYBRID_PREVIEW=import.meta.env.VITE_HYBRID_PREVIEW==='1';
export default function App(){
 const [user,setUser]=useState<User|null>(null),[ready,setReady]=useState(HYBRID_PREVIEW),[mode,setMode]=useState<AccountMode|null>(null),[notice,setNotice]=useState('');
 useEffect(()=>{
  if(HYBRID_PREVIEW)return;
  let active=true;
  // Supabase validates sign-in against Auth. The browser only uses the account ID
  // for separate local storage; it is not the authority for paid entitlements.
  const {data:{subscription}}=authClient.auth.onAuthStateChange((event,session)=>{
   if(!active)return;
   setUser(session?.user??null);setReady(true);
   if(event==='PASSWORD_RECOVERY'){setMode('reset');setNotice('');}
   if(event==='SIGNED_OUT')setMode(null);
  });
  // Recovery callback errors must not be treated as successful logins.
  const url=new URL(location.href);
  const hash=new URLSearchParams(url.hash.slice(1));
  if(url.searchParams.has('error')||hash.has('error')){
   for(const key of ['error','error_code','error_description','code'])url.searchParams.delete(key);
   url.hash='';history.replaceState(null,'',url);
   setNotice('This account link is invalid or expired. Please request a new link.');setMode('signin');
  }
  return()=>{active=false;subscription.unsubscribe();};
 },[]);
 const scope=HYBRID_PREVIEW?'hybrid-preview-guest':workspaceKey(user?.id);
 const openAccount=()=>{if(HYBRID_PREVIEW){window.location.assign('https://smartdata-ai-dashboard.onrender.com');return;}setNotice('');setMode(user?'account':'signin');};
 return <>{ready?<SmartDataAIDashboard key={scope} workspace={scope} accountEmail={user?.email||null} onAccount={openAccount}/>:<div className="account-loading" role="status">Opening your workspace…</div>}{mode&&<AccountDialog mode={mode} user={user} onMode={m=>{setNotice('');setMode(m);}} onClose={()=>setMode(null)} onSignedOut={()=>{setMode(null);setNotice('');}} onResetDone={()=>{setNotice('Password updated.');setMode('account');}} initialNotice={notice}/>}</>;
}
