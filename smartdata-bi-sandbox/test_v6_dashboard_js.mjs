// Deterministic DOM contract test. Node mock DOM, not a visual browser test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Element {
  constructor(tag='div') {
    this.tagName=tag;this.textContent='';this.children=[];this.style={};this.dataset={};this.attrs={};this.listeners={};
    this.classList={toggle:()=>{}};
  }
  append(...e){this.children.push(...e);}
  appendChild(e){this.children.push(e);return e;}
  replaceChildren(...e){this.children=e;}
  set innerHTML(s){this._html=s;this.children=[];}
  get innerHTML(){return this._html;}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,v){this.listeners[k]=v;}
  querySelectorAll(s){return s==='button'?this.children.filter(x=>x.tagName==='button'):[];}
  click(){if(this.listeners.click)this.listeners.click();else if(this.onclick)this.onclick();}
}
function setup(path,apiBase) {
  const html=fs.readFileSync(new URL(path,import.meta.url),'utf8');
  const match=html.match(/<script>([\s\S]*?)<\/script>/);
  assert(match,'script exists');
  const els={};const el=id=>els[id]??(els[id]=new Element());
  for(const grain of ['weekly','monthly','yearly']){const b=new Element('button');b.dataset.grain=grain;el('grains').append(b);}
  const ctx=vm.createContext({document:{getElementById:el,createElement:t=>new Element(t)},
    fetch:apiBase?u=>fetch(new URL(u,apiBase)):undefined,URLSearchParams,Intl,console});
  vm.runInContext(match[1],ctx,{filename:path});
  return {ctx,el};
}
const raw=setup('./submissions/relational_engine_v6_submitted.html');
assert.equal(raw.el('revVal').textContent,'₹3,04,000');
vm.runInContext("toggleFilter('city','ribeirao preto')",raw.ctx);
assert.equal(raw.el('revVal').textContent,'₹1,23,000');
vm.runInContext("toggleFilter('period','2026-08'); setGranularity('yearly')",raw.ctx);
assert.equal(raw.el('revVal').textContent,'₹0'); // Reproduces original stale period bug.
assert.notEqual(vm.runInContext("periodKey('2021-01-01','weekly')",raw.ctx),'2020-W53'); // Non-ISO week defect.
console.log("RAW_DEMO baseline and city click pass; period switching and ISO week defects reproduced");

const ui=setup('./advanced_report_v6_integrated.html',process.argv[2]);
const settle=async()=>{for(let i=0;i<200;i++){if(ui.el('status').textContent!=='Calculating…'){assert.equal(ui.el('alert').textContent,'');return;}await new Promise(r=>setTimeout(r,10));}throw Error('API timeout');};
await settle();
assert.equal(ui.el('rev').textContent,'₹3,04,000');
assert.equal(ui.el('orders').textContent,'6');
const row=(id,label)=>ui.el(id).children.find(b=>b.children[0]?.children[0]?.textContent===label);
row('cities','ribeirao preto').click();await settle();
assert.equal(ui.el('rev').textContent,'₹1,23,000');assert.equal(ui.el('orders').textContent,'2');
row('trends','2026-08-01').click();await settle();
assert.equal(ui.el('rev').textContent,'₹1,23,000');
ui.el('grains').children.find(b=>b.dataset.grain==='yearly').click();await settle();
assert.equal(ui.el('rev').textContent,'₹1,23,000'); // Existing date filter retains original grain.
assert.match(ui.el('filters').textContent,/2026-08-01 \(monthly\)/);
ui.el('clear').click();await settle();
assert.equal(ui.el('rev').textContent,'₹3,04,000');
assert.equal(ui.el('filters').textContent,'No filter');
console.log("INTEGRATED_UI_CONTRACT pass: API baseline, city click, calendar click, granularity switch, reset");
