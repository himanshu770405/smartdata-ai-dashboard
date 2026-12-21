import assert from 'node:assert/strict';
import {relationshipKind,relationshipLabel,relationshipCounts,relationshipTableName} from '../src/components/relationshipPresentation.ts';
const base={a:{id:'a',name:'data/olist_order_items_dataset.csv'},b:{id:'b',name:'data/olist_order_payments_dataset.csv'},ha:'order_id',hb:'order_id',matches:3,qualified:false,uniqueA:false,uniqueB:false};
const bridge={...base,bridgeVia:{id:'orders',name:'orders.csv'}},geo={...base,ha:'seller_zip_code_prefix',hb:'customer_zip_code_prefix',aggregateOnly:true},lookup={...base,qualified:true,uniqueB:true};
assert.equal(relationshipKind(base),'review');assert.equal(relationshipKind(bridge),'bridge');assert.equal(relationshipKind(geo),'geography');assert.equal(relationshipKind(lookup),'lookup');
assert.equal(relationshipKind({...geo,qualified:true,uniqueB:true}),'geography');assert.equal(relationshipLabel(bridge),'Via orders · aggregated');
assert.deepEqual(relationshipCounts([base,bridge,geo,lookup]),{lookup:1,bridge:1,geography:1,review:1,rejected:0});
assert.equal(relationshipTableName(base.a.name),'order items');console.log('Relationship status, short names and safety precedence passed.');
