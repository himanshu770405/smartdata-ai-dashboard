import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pdfRange} from '../src/components/pdfTableExport.ts';
assert.match(readFileSync(new URL('../src/components/ClientTools.tsx',import.meta.url),'utf8'),/useState<ExportMode>\('full'\)/);
assert.deepEqual(pdfRange(1000,11,'full','1',''),{first:1,last:1000,count:1000,valid:true,error:''});
assert.equal(pdfRange(1000,11,'summary','1','').count,100);
assert.equal(pdfRange(1000000,11,'full','1','').valid,false);
console.log('Full 1,000-row export default and explicit 100-row sample passed.');
