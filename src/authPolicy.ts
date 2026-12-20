// Guest storage is unchanged from v1.0.5; accounts use separate local keys.
export const workspaceKey=(userId?:string|null)=>userId?'account:'+userId:'current';
export const scopedWorkspaceKey=(key:string,workspace:string)=>workspace==='current'?key:workspace+':'+key;
export const validPassword=(password:string)=>password.length>=10&&password.length<=128&&/[a-z]/i.test(password)&&/\d/.test(password);
export function friendlyAuthError(error:unknown){
 const code=String((error as {code?:string})?.code||'');
 const status=(error as {status?:number})?.status;
 if(code==='invalid_credentials'||code==='user_not_found')return 'Email or password is incorrect.';
 if(code==='email_not_confirmed')return 'Please verify your email before signing in.';
 if(code==='email_address_not_authorized')return 'Email delivery is not enabled for this address yet. Account registration is currently in pilot mode.';
 if(code==='over_email_send_rate_limit'||code==='over_request_rate_limit'||status===429)return 'Too many attempts. Please wait before trying again.';
 if(code==='weak_password')return 'Choose a stronger password.';
 if(code==='signup_disabled')return 'New account registration is not available yet.';
 if(code==='same_password')return 'Choose a different password from your previous password.';
 if(code==='otp_expired'||code==='flow_state_expired'||code==='flow_state_not_found')return 'This link has expired or was opened in a different browser. Request a new link.';
 return 'Account request could not be completed. Please try again or contact support.';
}
