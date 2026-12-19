// Sample channels for the Touch GUI test page: a few hand-written ones for edge cases (US/USA text, long call signs,
// repeated words) plus seeded pseudo-random ones so the card text rules get exercised on many inputs.
// Fixed handcrafted channels + seeded pseudo-random ones to exercise the card text cleanup rules
function rng(seed){return ()=>{seed=(seed*1664525+1013904223)%4294967296;return seed/4294967296}}
const R=rng(12345);const pick=a=>a[Math.floor(R()*a.length)];
const words=['Repeater','Link','Net','Hub','Simplex','Emergency','Club','ARES','Hamfest','Mountain','Valley','North','South','Texas','Ohio','US','USA','U.S.','Springfield','Mt.','Peak','Digital','DMR','Echo','Linking','(Club)','Net)','(Peak','Valley,','Hub;','- Annex','Rptr.'];
const seps=[' ',' - ',', ','; ',' / ','  '];
const calls=['W1AW','K5ABC','N0CALL','WB6XYZ','VE3FOO','','KC9DEF'];
const phrase=(n)=>Array.from({length:n},()=>pick(words)).join(pick(seps));
const channels=[
 {node:'2000',call:'W1AW',label:'W1AW Hub 2000',desc:'Hartford Repeater, US',loc:'Hartford, CT, USA'},
 {node:'2001',call:'K5ABC',label:'Texas Link',desc:'Texas Link',loc:'Austin, TX'},
 {node:'2002',call:'',label:'',name:'Name Only',desc:'',loc:''},
 {node:'2003',call:'N0CALL',label:'N0CALL',desc:'Some description US',loc:'US'},
 {node:'5000',call:'WB6XYZ',label:'USA',desc:'Long long long long description text for fit testing here',loc:'USA'},
 {node:'55555',call:'VE3FOO',label:'Echo net Echo Linking',desc:'Echo Linking Hub',loc:'Toronto, ON'},
 {node:'1000',call:'',label:'Private node',desc:'-',loc:'-'},
 {node:'2004',call:'VERYLONGCALLSIGNNAME-ABCDEFGHIJ-XYZ123',label:'Long call test',desc:'An extremely long description line that cannot possibly fit in the card width at all, USA',loc:'Somewhere With A Very Long Location Name, USA'},
 {node:'2005',call:'K1ABC',label:'Hub Link Texas Net',desc:'Hub Link',loc:'Hub Link Texas'},
 {node:'2006',call:'',label:'',desc:'Texas Link - US',loc:'Austin, US'},
 {node:'2007',call:'W2XYZ',label:'W2XYZ (Club) Annex 2007',desc:'Club Annex US',loc:'USA'},
 {node:'2008',call:'N3XYZ',label:'Springfield Net N3XYZ',desc:'Springfield Net',loc:'Springfield, IL'},
 {node:'3000001',call:'KC9DEF',label:'EchoLink 3000001 gateway',desc:'EchoLink gateway',loc:'Internet'}
];
for(let i=0;i<120;i++){
 const node=String(1000+Math.floor(R()*60000));const call=pick(calls);const desc=phrase(1+Math.floor(R()*4));const loc=R()<0.2?pick(['US','USA','Texas, US','']):phrase(1+Math.floor(R()*2));
 let label='';const r=R();
 if(r<0.25)label=`${call} ${node}`;else if(r<0.5)label=desc+' '+phrase(1+Math.floor(R()*2));else if(r<0.7)label=`${phrase(2)}${pick(seps)}${loc}`;else if(r<0.8)label=pick(['US','USA','']);else label=phrase(2+Math.floor(R()*3));
 channels.push({node,call,label,desc,loc});
}
module.exports={channels};
