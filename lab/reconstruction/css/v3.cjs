// Reconstruction from the natural-language specification; different recursive architecture.
const white=c=>c!==undefined&&c.charCodeAt(0)<=32;
const escapedEnd=(s,i,mark)=>{for(;i<s.length;i++){if(s[i]==='\\')i++;else if(s[i]===mark)return i;}return s.length;};
function parse(s){let i=0, syntheticEnd=0, rootParent=false;
 function list(parent){const nodes=[];let before='';const calc=parent?.value==='calc';
  while(i<s.length){let start=i,c=s[i],prev=nodes.at(-1);
   if(c===')'&&parent){i++;parent.sourceEndIndex=i;return nodes;}
   if(white(c)){while(white(s[i]))i++;let value=s.slice(start,i),next=s[i];
    if(next===')'&&parent)parent.after=value;
    else if(prev?.type==='div'){prev.after=value;prev.sourceEndIndex=i;}
    else if(next===','||next===':'||(next==='/'&&s[i+1]!=='*'&&!calc&&(parent||!rootParent)))before=value;
    else nodes.push({type:'space',sourceIndex:start,sourceEndIndex:i,value});continue;
   }
   if(c==='"'||c==="'"){let end=escapedEnd(s,i+1,c);if(end===s.length)syntheticEnd=1;i=Math.min(end+1,s.length);nodes.push({type:'string',sourceIndex:start,sourceEndIndex:i,quote:c,value:s.slice(start+1,end),...(end===s.length?{unclosed:true}:{})});continue;}
   if(s.startsWith('/*',i)){let end=s.indexOf('*/',i),unclosed=end<0;if(unclosed)end=s.length;i=Math.min(end+2,s.length);nodes.push({type:'comment',sourceIndex:start,sourceEndIndex:i,value:s.slice(start+2,end),...(unclosed?{unclosed:true}:{})});continue;}
   if(calc&&(c==='/'||c==='*')){i++;nodes.push({type:'word',sourceIndex:start,sourceEndIndex:i,value:c});continue;}
   if('/,:'.includes(c)){i++;nodes.push({type:'div',sourceIndex:start-before.length,sourceEndIndex:i,value:c,before,after:''});before='';continue;}
   let name='';
   if(c!=='('){do {if(s[i]==='\\')i++;i++;}while(i<s.length&&!white(s[i])&&!`"',:/(`.includes(s[i])&&!(parent&&s[i]===')')&&!(calc&&s[i]==='*'));
    name=s.slice(start,i);if(s[i]!=='('){nodes.push({type:/^u\+[a-f0-9?-]+$/i.test(name)?'unicode-range':'word',sourceIndex:start,sourceEndIndex:i,value:name});continue;}}
   i++;let ws=i;while(white(s[i]))i++;let fn={type:'function',sourceIndex:start,value:name,before:s.slice(ws,i),after:'',nodes:[]};nodes.push(fn);
   if(name==='url'&&s[i]!=='"'&&s[i]!=="'"){let end=escapedEnd(s,i,')'),unclosed=end===s.length,j=end;while(j>i&&white(s[j-1]))j--;if(j>i)fn.nodes.push({type:'word',sourceIndex:i,sourceEndIndex:j,value:s.slice(i,j)});fn.after=s.slice(j,end);if(unclosed){syntheticEnd=1;fn.unclosed=true;if(j<end){fn.nodes.push({type:'space',sourceIndex:j,sourceEndIndex:end,value:fn.after});fn.after='';}}i=Math.min(end+1,s.length);fn.sourceEndIndex=i;}
   else {fn.nodes=list(fn);if(!parent&&!fn.unclosed)rootParent=true;}
  }
  if(parent){parent.unclosed=true;parent.sourceEndIndex=s.length+syntheticEnd;}return nodes;
 }
 return list(null);
}
function stringify(nodes,custom){if(Array.isArray(nodes)){let result='';for(let j=nodes.length-1;j>=0;j--)result=stringify(nodes[j],custom)+result;return result;}let n=nodes,v=n.value,c=custom?.(n);if(c!==undefined)return c;switch(n.type){case 'word':case 'space':return v;case 'string':return (n.quote||'')+v+(n.unclosed?'':n.quote||'');case 'comment':return '/*'+v+(n.unclosed?'':'*/');case 'div':return (n.before||'')+v+(n.after||'');default:if(Array.isArray(n.nodes)){let body=stringify(n.nodes,custom);return n.type==='function'?v+'('+(n.before||'')+body+(n.after||'')+(n.unclosed?'':')'):body;}return v;}}
function walk(nodes,cb,bubble){for(let i=0,len=nodes.length;i<len;i++){let n=nodes[i],r;if(!bubble)r=cb(n,i,nodes);if(r!==false&&n.type==='function'&&Array.isArray(n.nodes))walk(n.nodes,cb,bubble);if(bubble)cb(n,i,nodes);}}
function P(value){if(!(this instanceof P))return new P(value);this.nodes=parse(value);}
P.prototype.toString=function(){return Array.isArray(this.nodes)?stringify(this.nodes):'';};P.prototype.walk=function(cb,bubble){walk(this.nodes,cb,bubble);return this;};P.walk=walk;P.stringify=stringify;P.unit=s=>{let m=s.match(/^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/);return m?{number:m[0],unit:s.slice(m[0].length)}:false;};module.exports=P;
