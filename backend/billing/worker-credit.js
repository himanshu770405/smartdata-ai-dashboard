import {validateInput,validateOutput} from './credit-policy.js';
// Internal worker adapter, not mounted as a public route. The worker must derive
// actual metrics, save an immutable private artifact, and verify its SHA-256.
// A commit timeout is ambiguous: do NOT automatically release on finish errors.
// Retry the same job/receipt or reconcile it in a trusted recovery worker.
export async function runCreditJob({ledger,owner,jobId,service,tier,demo,measure,generateAndStore}){
 const {files,rows}=await measure();
 validateInput(service,tier,demo,{files,rows});
 await ledger.reserve({p_user:owner,p_job:jobId,p_service:service,p_tier:tier,p_demo:demo,p_files:files,p_rows:rows});
 let result;
 try{
   result=await generateAndStore();
   validateOutput(service,tier,demo,result);
   if(typeof result.ref!=='string'||!result.ref||! /^[a-f0-9]{64}$/.test(result.sha256))throw Error('Stored output receipt required');
 }catch(error){await ledger.fail({p_user:owner,p_job:jobId});throw error;}
 await ledger.finish({p_user:owner,p_job:jobId,p_result:result.ref,p_sha:result.sha256,p_pages:result.pages,p_charts:result.charts});
 return result;
}
