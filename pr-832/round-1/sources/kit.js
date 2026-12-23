// The ring follows the app's own generator (components/ui/grease-pencil-paths.ts).
const rnd=s=>{s=s>>>0;return()=>{s=(s+0x6d2b79f5)|0;let v=Math.imul(s^(s>>>15),1|s);v^=v+Math.imul(v^(v>>>7),61|v);return((v^(v>>>14))>>>0)/4294967296}};
function ring(w,h,sw,seed){const r=rnd(seed),b=(a,c)=>a+r()*(c-a),T=Math.PI*2,st=b(0,T),dir=r()<.2?-1:1,sweep=T+b(.15,.55),lean=b(-.09,.09),drift=b(.015,.035),ph=[b(0,T),b(0,T),b(0,T)],wv=[b(.02,.05),b(.01,.03),b(.003,.009)];
const p=Array.from({length:97},(_,i)=>{const t=i/96,a=st+dir*sweep*t,q=1+wv[0]*Math.sin(2*a+ph[0])+wv[1]*Math.sin(3*a+ph[1])+wv[2]*Math.sin(5*a+ph[2])+drift*(2*t-1);return[q*(Math.cos(a)+lean*Math.sin(a)),q*Math.sin(a)]});
const xs=p.map(q=>q[0]),ys=p.map(q=>q[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),d=Math.max(x1-x0,y1-y0),m=sw/2+Math.min(w,h)*.025+.5;
return"M"+p.map(([x,y])=>`${(w/2+(x-(x0+x1)/2)*(w-2*m)/d).toFixed(1)} ${(h/2+(y-(y0+y1)/2)*(h-2*m)/d).toFixed(1)}`).join(" L")}
const ringSvg=(x,y,w,h,sw,seed,col="#ff4f6d")=>`<svg class="pencil" style="left:${x}px;top:${y}px" width="${w}" height="${h}"><path d="${ring(w,h,sw,seed)}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const tick=(x,y,w,h,sw)=>`<svg class="pencil" style="left:${x}px;top:${y}px" width="${w}" height="${h}"><path d="M${sw} ${h*.55} Q${w*.22} ${h*.7} ${w*.36} ${h-sw} Q${w*.55} ${h*.35} ${w-sw} ${sw}" fill="none" stroke="#ff4f6d" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
