// A static layer. Rebuild only when the palette or viewport changes.
export function landscape(canvas,style,dpr){
 const w=canvas.clientWidth,h=canvas.clientHeight;
 canvas.width=w*dpr; canvas.height=h*dpr;
 const g=canvas.getContext('2d');
 g.scale(dpr,dpr);
 let seed=77;
 const random=()=> (seed=seed*16807%2147483647)/2147483647;
 const ink=style.getPropertyValue('--particle'),warm=style.getPropertyValue('--gleam');
 for(let i=0;i<580;i++){
  const x=w*random(),y=h*random(),r=random()**6*1.3+.38;
  g.globalAlpha=random()*(x<w*.46?.18:.65);
  g.fillStyle=i%7?ink:warm;
  g.fillRect(x,y,r,r);
  if(i%47===0){
   g.fillRect(x-5,y,11,.7);g.fillRect(x,y-6,.7,13);
  }
 }
 for(let j=0;j<5;j++){
  const ridge=x=>h*(.895+.033*j-.056*Math.abs(2*x-1)+.037*Math.sin(x*16+j*3)+.021*Math.cos(x*41+j)+.006*Math.sin(x*157+j)+.003*Math.sin(x*281));
  g.beginPath();g.moveTo(0,h);
  for(let i=0;i<=w;i+=2)g.lineTo(i,ridge(i/w)+random()*2);
  g.lineTo(w,h);g.closePath();
  g.fillStyle=style.getPropertyValue('--horizon');g.globalAlpha=.26+j*.14;g.fill();
  g.strokeStyle=ink;g.lineWidth=.65;g.globalAlpha=.2;g.stroke();
 }
}
