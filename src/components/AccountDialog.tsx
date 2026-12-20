import React,{useEffect,useRef,useState} from 'react';
import type {User} from '@supabase/supabase-js';
import {authClient} from '../authClient';
import {DesignIcon} from './dashboardDesign';
import {friendlyAuthError,validPassword} from '../authPolicy';
import './account.css';
import CreditBalance from './CreditBalance';

export type AccountMode='signin'|'signup'|'forgot'|'reset'|'account';
export default function AccountDialog({mode,onMode,user,onClose,onSignedOut,onResetDone,initialNotice=''}:{mode:AccountMode;onMode:(mode:AccountMode)=>void;user:User|null;onClose:()=>void;onSignedOut:()=>void;onResetDone:()=>void;initialNotice?:string}){
 const ref=useRef<HTMLDialogElement>(null);
 const [email,setEmail]=useState(user?.email||''),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[showPassword,setShowPassword]=useState(false),[working,setWorking]=useState(false),[notice,setNotice]=useState(initialNotice),[error,setError]=useState('');
 useEffect(()=>{const el=ref.current;if(el&&!el.open)el.showModal();return()=>{if(el?.open)el.close();};},[]);
 useEffect(()=>{setPassword('');setConfirmPassword('');setShowPassword(false);setError('');setNotice(initialNotice);},[mode,initialNotice]);
 const redirectTo=()=>new URL('/',location.origin).toString();
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();if(working)return;setNotice('');setError('');
  if((mode==='signup'||mode==='reset')&&(!validPassword(password)||password!==confirmPassword)){setError(!validPassword(password)?'Use at least 10 characters, including a letter and a number.':'Passwords do not match.');return;}
  setWorking(true);
  try{
   if(mode==='signin'){const {error}=await authClient.auth.signInWithPassword({email:email.trim(),password});if(error)throw error;setPassword('');onClose();}
   else if(mode==='signup'){
    const {data,error}=await authClient.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:redirectTo()}});if(error)throw error;
    setPassword('');setConfirmPassword('');
    if(data.session){onClose();return;}
    setNotice('If registration is available for this address, check your email to verify your account. Open the verification link in this same browser; then sign in.');
   }else if(mode==='forgot'){
    const {error}=await authClient.auth.resetPasswordForEmail(email.trim(),{redirectTo:redirectTo()});if(error)throw error;
    setNotice('If this email is registered, a password reset link has been requested. Open it in this same browser.');
   }else if(mode==='reset'){
    const {error}=await authClient.auth.updateUser({password});if(error)throw error;
    setPassword('');setConfirmPassword('');onResetDone();
   }
  }catch(e){setError(friendlyAuthError(e));}finally{setWorking(false);}
 };
 const logout=async()=>{setWorking(true);setError('');try{const {error}=await authClient.auth.signOut({scope:'local'});if(error)throw error;onSignedOut();}catch(e){setError(friendlyAuthError(e));}finally{setWorking(false);}};
 const titles:Record<AccountMode,string>={signin:'Welcome back',signup:'Create your account',forgot:'Reset your password',reset:'Choose a new password',account:'Your SmartData account'};
 return <dialog ref={ref} className="account-dialog" aria-labelledby="account-title" onCancel={e=>{e.preventDefault();if(!working&&mode!=='reset')onClose();}}>
  <div className="account-card"><div className="account-top"><div className="account-avatar"><DesignIcon name="user" size={23}/></div>{mode!=='reset'&&<button type="button" className="account-close" aria-label="Close account dialog" disabled={working} onClick={onClose}>×</button>}</div>
  <h2 id="account-title">{titles[mode]}</h2><p className="account-muted">{mode==='account'?'Your saved analysis workspace is associated with this browser and account.':mode==='reset'?'Enter and confirm your new password.':mode==='signin'?'Sign in to your separate account workspace.':mode==='forgot'?'Enter your registered email address.':'Use your email and a strong password to register.'}</p>
  {mode==='account'?<><dl className="account-info"><dt>Email</dt><dd>{user?.email||'Unavailable'}</dd><dt>Plan</dt><dd>Guest / free access · billing not enabled</dd></dl><CreditBalance accountEmail={user?.email}/><div className="account-note">Data stays in this browser; sign-in does not sync datasets to other devices. On shared devices, use a trusted browser profile. Guest data is kept separate.</div><button className="account-primary" disabled={working} onClick={logout}>{working?'Signing out…':'Sign out'}</button></>:<form onSubmit={submit}>
   {mode!=='reset'&&<label>Email address<input required type="email" autoComplete="email" placeholder="you@example.com" maxLength={320} value={email} onChange={e=>setEmail(e.target.value)} disabled={working}/></label>}
   {mode!=='forgot'&&<label>{mode==='reset'?'New password':'Password'}<div className="account-password"><input required type={showPassword?'text':'password'} autoComplete={mode==='signin'?'current-password':'new-password'} minLength={mode==='signin'?1:10} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} disabled={working}/><button type="button" className="account-text" onClick={()=>setShowPassword(x=>!x)}>{showPassword?'Hide':'Show'}</button></div></label>}
   {(mode==='signup'||mode==='reset')&&<><label>Confirm password<input required minLength={10} maxLength={128} type={showPassword?'text':'password'} autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} disabled={working}/></label><small className="account-muted">At least 10 characters, including a letter and a number.</small></>}
   <button type="submit" className="account-primary" disabled={working}>{working?'Please wait…':mode==='signin'?'Sign in':mode==='signup'?'Create account':mode==='forgot'?'Send reset link':'Save new password'}</button>
   {mode==='reset'&&<button type="button" className="account-secondary" disabled={working} onClick={logout}>Cancel and sign out</button>}
  </form>}
  {notice&&<div className="account-note" role="status">{notice}</div>}{error&&<div className="account-error" role="alert">{error}</div>}
  {mode==='signin'&&<><button className="account-text" disabled={working} onClick={()=>onMode('forgot')}>Forgot password?</button><div className="account-links">New to SmartData? <button className="account-text" disabled={working} onClick={()=>onMode('signup')}>Create an account</button></div></>}
  {(mode==='signup'||mode==='forgot')&&<><div className="account-note">Account email delivery is in pilot mode. Public email verification and password resets depend on the project's email provider.</div><button className="account-text" disabled={working} onClick={()=>onMode('signin')}>Back to sign in</button></>}
  <div className="account-footer">Authentication powered by Supabase</div></div>
 </dialog>;
}
