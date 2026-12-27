/** The field in the middle, worked out for every pixel. Soccer is 100 x 62 m with everything else at its true size, football 120 x 53 1/3 yards with the hash marks of a high school. `uKind` goes from 0, soccer, to 1, football. */
export const fieldCode = `
uniform vec3 uField,uStripe,uTrack,uLine;uniform float uKind;varying vec2 vLane;
const float YD=.9144;
float hair(float d,float wide,float px){float w=max(wide,px*.95);return (1.-smoothstep(w*.5-px*.5,w*.5+px*.5,abs(d)))*min(1.,wide/(px*.95)+.35);}
float over(float d,float px){return 1.-smoothstep(-px*.5,px*.5,d);}
float box(vec2 p,vec2 b){vec2 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,q.y),0.);}
float bands(float x,float wide,float px){float f=x/wide,e=px/wide;return mix(smoothstep(-e,e,abs(fract(f*.5)-.5)-.25),.5,smoothstep(.3,.9,e));}
// Block figures, one yard and a third wide and two yards high.
float bar(vec2 p,float x,float y,float w,float h){return box(p-vec2(x,y),vec2(w,h));}
float digit(vec2 p,int n){
 const float X=.46,Y=.8,T=.2;float d=9.;
 if(n==1)return min(bar(p,.1,0.,T,1.),bar(p,-.18,.84,.24,.16));
 if(n==4){vec2 a=vec2(-.42,-.3),q=p-a,g=vec2(.62,1.12);float t=clamp(dot(q,g)/dot(g,g),0.,1.);return max(min(min(length(q-g*t)-T*.9,bar(p,.2,0.,T,1.)),bar(p,0.,-.36,.66,T*.85)),max(p.y-1.,-.62-p.x));}
 d=min(bar(p,0.,Y,.66,T),bar(p,0.,-Y,.66,T));if(n!=0)d=min(d,bar(p,n==3?.1:0.,0.,n==3?.5:.6,T*.9));
 if(n==0||n==5)d=min(d,bar(p,-X,n==0?0.:.42,T,n==0?.9:.55));if(n==0||n==3)d=min(d,bar(p,X,0.,T,.9));
 if(n==2){d=min(d,bar(p,X,.42,T,.45));d=min(d,bar(p,-X,-.42,T,.45));}if(n==5)d=min(d,bar(p,X,-.42,T,.45));
 // Cut corners, and a notch at the waist of the three.
 d=max(d,(abs(p.x)+abs(p.y)-1.42)*.7071);if(n==3)d=max(d,.13-abs(p.y)*.9-(.66-p.x)*.9);return d;}
float soccer(vec2 p,vec2 e){
 float px=max(e.x,e.y),l=max(hair(abs(p.x)-50.,.12,e.x)*step(abs(p.y),31.06),hair(abs(p.y)-31.,.12,e.y)*step(abs(p.x),50.06));
 l=max(l,hair(p.x,.12,e.x)*step(abs(p.y),31.));l=max(l,hair(length(p)-9.15,.12,px));l=max(l,over(length(p)-.15,px));
 vec2 q=vec2(50.-abs(p.x),abs(p.y));
 l=max(l,hair(q.x-16.5,.12,e.x)*step(q.y,20.16));l=max(l,hair(q.y-20.16,.12,e.y)*step(0.,q.x)*step(q.x,16.56));
 l=max(l,hair(q.x-5.5,.12,e.x)*step(q.y,9.16));l=max(l,hair(q.y-9.16,.12,e.y)*step(0.,q.x)*step(q.x,5.56));
 float spot=length(q-vec2(11.,0.));l=max(l,over(spot-.15,px));l=max(l,hair(spot-9.15,.12,px)*step(16.5,q.x));
 return max(l,hair(length(q-vec2(0.,31.))-1.,.12,px)*step(0.,q.x)*step(q.y,31.));}
float football(vec2 p,vec2 e,out float ends){
 p/=YD;e/=YD;float px=max(e.x,e.y),W=26.667;vec2 a=abs(p);
 ends=over(max(a.x-60.,max(50.-a.x,a.y-W)),px);
 float field=over(max(a.x-50.,a.y-W),px),n=floor(p.x/5.+.5)*5.;
 float l=hair(p.x-n,.111,e.x)*field*.8;
 l=max(l,hair(a.x-50.,.222,e.x)*step(a.y,W));
 l=max(l,over(max(max(a.x-60.5,a.y-W-.5),-max(a.x-60.,a.y-W)),px));
 // One stroke for every yard, at the sides and a third of the way in, 53 feet 4 inches from each side.
 float fine=1.-smoothstep(.12,.45,e.x),m=floor(p.x+.5);
 l=max(l,hair(p.x-m,.111,e.x)*field*fine*.75*max(over(abs(a.y-W+.45)-.33,e.y),over(abs(a.y-8.889)-.33,e.y)));
 l=max(l,hair(a.y-8.889,.111,e.y)*field*step(abs(p.x-n),.33)*fine);
 l=max(l,hair(a.x-47.,.111,e.x)*step(a.y,.5));
 // Numbers, to be read from the side they stand at.
 vec2 u=p.y>0.?vec2(p.x,-p.y):vec2(-p.x,p.y);float k=floor(u.x/10.+.5),c=u.x-k*10.;int tens=5-int(abs(k)+.5);
 if(tens>0&&tens<6&&abs(c)<3.2){float v=u.y+18.7,d=min(digit(vec2(c-1.08,v),0),digit(vec2(c+1.08,v),tens));
  if(abs(k)>.5){float s=sign(k),t=c*s-2.35;d=min(d,max(abs(v-.45)-.3*(1.-t/.75),-t));}
  l=max(l,over(d,px)*.95*(1.-smoothstep(.5,1.1,px)));}
 return l;}
vec3 paint(){vec2 p=vLane,e=max(fwidth(p),vec2(1e-4));float px=max(e.x,e.y),ends=0.,a=0.,b=0.;
 if(uKind<1.)a=soccer(p,e);if(uKind>0.)b=football(p,e,ends);
 vec3 c=mix(uField,uStripe,mix(bands(p.x,50./9.,e.x),bands(p.x,5.*YD,e.x),uKind));
 c=mix(c,mix(uStripe,uLine,.2),ends*uKind);
 c=mix(c,uLine,mix(a,b,uKind)*.62);
 // The run-up for the long jump, on the grass of the back straight.
 vec2 r=vec2(p.x+4.,p.y+33.9);float way=over(box(r,vec2(23.,.61)),px);c=mix(c,uTrack,way);
 c=mix(c,uLine,.6*max(hair(abs(r.y)-.61,.05,e.y)*step(abs(r.x),23.),hair(r.x-21.,.2,e.x)*step(abs(r.y),.61)));
 // Behind the goals the ground is that of the track. On one side a run-up for the javelin, 4 m wide, with its arc.
 c=mix(c,uTrack,over(57.6-abs(p.x),px));vec2 j=vec2(p.x-66.8,p.y-12.);
 float jav=hair(abs(j.y)-2.,.05,e.y)*step(-8.,j.x);jav=max(jav,hair(length(j)-8.,.07,px)*step(j.x,0.)*step(abs(j.y),2.));
 return mix(c,uLine,jav*.9);}`
