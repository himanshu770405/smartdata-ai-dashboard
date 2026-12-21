// Run the original PostgreSQL helper on precisely the submitted Python generator's data.
// Missing customer_state and order_date fields get explicit Unknown / NULL, respectively.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const cities = ['sao paulo','curitiba','rio de janeiro','belo horizonte','ribeirao preto','guarulhos'];
const categories = ['electronics','home_appliances','fashion','books','beauty','sports'];
const selected = 'ribeirao preto';
// Independent exact integer-cent oracle, computed directly from the submitted formulas.
const summarizeOracle = city => {
  const sellers = new Set(), orders = new Set(), byCategory = new Map();
  let cents=0, count=0;
  for (let i=1;i<=1000000;i++) {
    const seller=i%2000+1, order=i%500000+1;
    if (city && cities[seller%6]!==city) continue;
    const price=2500+(i%97)*1350, category=categories[(i*5)%6];
    sellers.add(seller);orders.add(order);count++;cents+=price;
    byCategory.set(category,(byCategory.get(category)||0)+price);
  }
  const topCategory=[...byCategory].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]?.[0]||'N/A';
  return {selected_city:city||'ALL_CITIES',matching_sellers:sellers.size,matching_orders:orders.size,
    matching_items:count,total_revenue:cents/100,top_category:topCategory};
};
const expectedAll=summarizeOracle(null), expectedCity=summarizeOracle(selected);
console.log('ORACLE',JSON.stringify({all:expectedAll,selected:expectedCity,
  share_pct:Math.round(expectedCity.total_revenue/expectedAll.total_revenue*10000)/100}));
const arr=(items)=>'ARRAY['+items.map(x=>"'"+x+"'").join(',')+']';
try {
  console.log('Engine:',(await db.query('SELECT version() AS version')).rows[0].version);
  await db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
  const start=performance.now();
  await db.exec(`
    INSERT INTO dim_sellers
    SELECT 'S_'||lpad(g::text,4,'0'),(${arr(cities)})[(g%6)+1],'SP' FROM generate_series(1,2000) g;
    INSERT INTO dim_customers
    SELECT 'C_'||lpad(g::text,6,'0'),(${arr(cities)})[((g*3)%6)+1],'Unknown' FROM generate_series(1,100000) g;
    INSERT INTO fact_orders
    SELECT 'O_'||lpad(g::text,7,'0'),'C_'||lpad(((g%100000)+1)::text,6,'0'),CASE WHEN g%7<>0 THEN 'delivered' ELSE 'shipped' END,NULL
    FROM generate_series(1,500000) g;
  `);
  console.log('Seeded dimensions and 500,000 orders');
  for(let startRow=1;startRow<=1000000;startRow+=100000){
    await db.exec(`INSERT INTO fact_order_items(order_item_id,order_id,seller_id,product_category,price)
      SELECT g,'O_'||lpad(((g%500000)+1)::text,7,'0'),'S_'||lpad(((g%2000)+1)::text,4,'0'),
        (${arr(categories)})[((g*5)%6)+1],(2500+(g%97)*1350)::numeric/100
      FROM generate_series(${startRow},${startRow+99999}) g;`);
    console.log('Seeded items',startRow+99999);
  }
  await db.exec('ANALYZE');
  console.log('Seed seconds',((performance.now()-start)/1000).toFixed(2));
  const rows=(await db.query('SELECT (SELECT count(*) FROM dim_sellers) sellers,(SELECT count(*) FROM dim_customers) customers,(SELECT count(*) FROM fact_orders) orders,(SELECT count(*) FROM fact_order_items) items')).rows[0];
  assert.deepEqual(Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,Number(v)])),{sellers:2000,customers:100000,orders:500000,items:1000000});
  for(const [city,want] of [[null,expectedAll],[selected,expectedCity]]){
    for(let rep=1;rep<=3;rep++){
      const t=performance.now(), r=(await db.query('SELECT * FROM fn_crossfilter_by_city($1)',[city])).rows[0];
      const ms=Math.round(performance.now()-t);
      const actual={selected_city:r.selected_city,matching_sellers:Number(r.matching_sellers),matching_orders:Number(r.matching_orders),matching_items:Number(r.matching_items),total_revenue:Number(r.total_revenue),top_category:r.top_category};
      assert.deepEqual(actual,want);
      console.log('SQL_RESULT',JSON.stringify({run:rep,ms,...actual,correct:true}));
    }
  }
  console.log('PASS: SQL matched the exact integer-cent oracle on the full 1,602,000-row fixture.');
} finally { await db.close(); }
