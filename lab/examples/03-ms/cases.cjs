const a=require('node:assert/strict'),ms=require('./index.cjs');
module.exports=[
 [['dispatch'],'Reject empty strings and invalid values',()=>{for(const v of ['',null,NaN,Infinity,{}])a.throws(()=>ms(v),Error);a.equal(ms(1000),'1s')}],
 [['grammar','parse'],'Accepted grammar and rejection',()=>{for(const [s,v] of [['-.5 H',-1800000],['2.5',2.5],['1  ms',1],['2\tms',undefined],['2.',undefined],['x',undefined],['1'.repeat(101),undefined]])a.equal(ms(s),v)}],
 [['units','scale'],'Unit factors and aliases',()=>{for(const [s,v] of [['1s',1000],['2 mins',120000],['1 hr',3600000],['1d',86400000],['1w',604800000],['1yr',31557600000],['1msec',1]])a.equal(ms(s),v)}],
 [['short','magnitude'],'Short output across thresholds',()=>{for(const [n,s] of [[0,'0ms'],[999,'999ms'],[1000,'1s'],[60000,'1m'],[3600000,'1h'],[86400000,'1d'],[-86400000,'-1d']])a.equal(ms(n),s)}],
 [['long','plural','rounding'],'Verbose thresholds and signed rounding',()=>{for(const [n,s] of [[999,'999 ms'],[1499,'1 second'],[1500,'2 seconds'],[-1500,'-1 seconds'],[60000,'1 minute'],[86400000,'1 day']])a.equal(ms(n,{long:true}),s)}]
];
