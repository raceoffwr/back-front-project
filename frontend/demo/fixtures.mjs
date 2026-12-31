// Deterministic fictional cafe. Never connect to the operator's database.
export const cafeId = 'c0ffee00-cafe-4000-8000-000000000001'
export const days = ['2026-12-06','2026-12-07','2026-12-08']
const menu = [
  ['latte','Латте',29000,{milk:210,beans:18}],
  ['espresso','Эспрессо',18000,{beans:18}],
  ['croissant','Круассан',23000,{pastry:1}],
  ['cappuccino','Капучино',26000,{milk:150,beans:18}],
  ['flat','Флэт уайт',32000,{milk:110,beans:20}],
  ['tea','Облепиховый чай',24000,{tea:25}],
  ['cheesecake','Чизкейк',38000,{cake:1}],
]
const supplies = {
  milk:['Молоко','ml',9100,2000,1000,9700],
  beans:['Кофе в зёрнах','g',1950,250,1000,184000],
  pastry:['Круассаны','pcs',13,4,8,72000],
  tea:['Облепиха','g',1300,150,500,37000],
  cake:['Порции чизкейка','pcs',11,2,6,117000],
}
function time(day,hour,seconds=0) {
  return new Date(Date.parse(day+'T00:00:00+03:00')+(hour*3600+seconds)*1000).toISOString()
}
function offset(day,diff) {
  return new Date(Date.parse(day)+diff*86400000).toISOString().slice(0,10)
}
export function generate(){
  const data = { receipts:[], 'cashier-shifts':[], visitors:[], service:[], stock:[], recipes:[], metrics:[] }
  for(const [product_id,,,recipe] of menu) {
    const ingredients=Object.entries(recipe).map(([ingredient_id,quantity])=>({ingredient_id,quantity,unit:supplies[ingredient_id][1]}))
    data.recipes.push({product_id,ingredients,effective_on:'2026-01-01'})
  }
  for(const [d,day] of days.entries()) {
    for(const [ingredient_id,[name,unit,on_hand,reserve,pack_size,pack_price_kopecks]] of Object.entries(supplies)){
      data.stock.push({stock_date:day,ingredient_id,name,unit,on_hand,reserve,pack_size,pack_price_kopecks})
    }
    for(let w=8;w>=0;w--) {
      const date=offset(day,-7*w)
      const shift=(cashier_id,from,to)=>data['cashier-shifts'].push({cashier_id,starts_at:time(date,from),ends_at:time(date,to)})
      shift('A',8,15)
      shift('B',15,21)
      shift('C',w===0?12.5:11,14)
      const volumes=[5,12,16,10,26,23,14,9,10,14,17,8,4]
      for(const [index,base] of volumes.entries()) {
        const hour=index+8
        const n=Math.max(1,Math.round(base*[0.79,1,0.9][d])+((w*3+index*2+d)%5)-2)
        const peak=hour===12 || hour===13
        if(w<=1) data.visitors.push({source_id:'entrance',external_id:date+'-'+hour,observed_at:time(date,hour),visitors:Math.ceil(n*1.35)+2})
        for(let i=0;i<n;i++) {
          const order=date+'-'+hour+'-'+i
          const pick=(i+hour*3+d+w)%10
          const choices=[[0,1,0,3,4,3,5,0,3,1][pick]]
          if((i+hour)%3===0) choices.push(pick%3?2:6)
          const items=choices.map(k=>({product_id:menu[k][0],name:menu[k][1],quantity:1}))
          const amount_kopecks=choices.reduce((sum,k)=>sum+menu[k][2],0)
          const start=120+Math.floor(i*3120/n)
          const duration=(peak?161:52)+(i*19+hour)%73
          const wait=(peak?85:12)+(i*11)%38+(w===1 && peak ? (d===0 ? -9 : 17) : 0)
          data.receipts.push({external_id:order,items,amount_kopecks,sold_at:time(date,hour,start+duration)})
          if(w<=1) data.service.push({receipt_id:order,queued_at:time(date,hour,start-wait),started_at:time(date,hour,start),finished_at:time(date,hour,start+duration)})
        }
      }
    }
  }
  for(let i=-28;i<=2;i++){
    const at=time(offset(days[0],i),20)
    const point=(source_id,metric,unit,value)=>data.metrics.push({source_id,metric,unit,value,observed_at:at})
    point('Кухня','Энергопотребление','кВт·ч',i===1?52:32+Math.abs(i%5))
    point('Холодильник','Температура','°C',3.3+Math.abs(i%4)/10)
    point('Зал','Влажность','%',41+Math.abs(i%6))
  }
  return data
}
