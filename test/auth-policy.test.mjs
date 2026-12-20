import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceKey,scopedWorkspaceKey,validPassword,friendlyAuthError } from '../src/authPolicy.ts';
test('Existing guest key is preserved, authenticated workspace and preset keys are separate',()=>{
 assert.equal(workspaceKey(null),'current');
 const alice=workspaceKey('a'),bob=workspaceKey('b');
 assert.notEqual(alice,bob);assert.notEqual(alice,'current');
 assert.equal(scopedWorkspaceKey('table1','current'),'table1');
 assert.notEqual(scopedWorkspaceKey('table1',alice),scopedWorkspaceKey('table1',bob));
 assert.notEqual(scopedWorkspaceKey('smartdata-client-import',alice),scopedWorkspaceKey('smartdata-client-import',bob));
});
test('Sign up/reset password length and complexity rules',()=>{
 assert.equal(validPassword('short1'),false);assert.equal(validPassword('abcdefghij'),false);assert.equal(validPassword('1234567890'),false);assert.equal(validPassword('Example12345'),true);
});
test('Auth errors presented safely without raw server messages',()=>{
 assert.match(friendlyAuthError({code:'invalid_credentials'}),/incorrect/i);
 assert.match(friendlyAuthError({code:'email_address_not_authorized'}),/pilot/i);
 assert.match(friendlyAuthError({status:429}),/wait/i);
 assert.equal(friendlyAuthError({message:'raw stack trace'}),'Account request could not be completed. Please try again or contact support.');
});
