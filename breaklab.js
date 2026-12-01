export function setupBreakLab({ getModel, height }) {
  const $ = id => document.getElementById(id), canvas = $('labCanvas'), g = canvas.getContext('2d');
  if (!g) { $('labStatus').textContent = 'This browser cannot display the educational animation.'; return; }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let live = true, mode = 'side', paused = reduced.matches, phase = 0, frame = null, last = 0;
  function sync() {
    $('labLive').setAttribute('aria-pressed', String(live)); $('labManual').setAttribute('aria-pressed', String(!live));
    $('labH').disabled = live; $('labP').disabled = live;
    document.querySelectorAll('[data-view]').forEach(button => { button.disabled = live && button.dataset.view !== 'side'; button.setAttribute('aria-pressed', String(mode === button.dataset.view)); });
    $('labPause').textContent = paused ? 'Play animation' : 'Pause animation';
    canvas.setAttribute('aria-label', live ? 'Illustrative offshore wave profile, not to scale' : `Hypothetical ${mode} view over invented terrain, not Cerritos conditions`);
    schedule();
  }
  function schedule() { if (frame !== null) cancelAnimationFrame(frame); frame = null; last = 0; if (!$('lab').hidden && !document.hidden) frame = requestAnimationFrame(draw); }
  function shape(points, fill, stroke) { g.beginPath(); points.forEach(([x,y], i) => i ? g.lineTo(x,y) : g.moveTo(x,y)); if (fill) { g.closePath(); g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); } }
  function draw(stamp) {
    frame = null;
    if ($('lab').hidden || document.hidden) return;
    const model = live ? getModel() : { height:Number($('labH').value), period:Number($('labP').value) };
    const width = canvas.width, total = canvas.height;
    g.fillStyle = '#18343e'; g.fillRect(0,0,width,total);
    if (!model) { g.fillStyle = '#eaf2ee'; g.font = '24px system-ui'; g.fillText('Offshore forecast unavailable',30,70); $('labStatus').textContent = 'No current valid height and period. Use the sandbox to explore hypothetical waves.'; $('labHVal').textContent = '—'; $('labPVal').textContent = '—'; return; }
    const H = model.height, P = model.period;
    $('labStatus').textContent = live ? `${height(H)} · ${P.toFixed(1)} s mean period · ${model.label}` : 'Hypothetical waves and invented seabed · not a forecast';
    $('labHVal').textContent = H.toFixed(1) + ' m'; $('labPVal').textContent = P.toFixed(1) + ' s';
    if (!paused && last) phase += Math.min(50, stamp - last) / 1000 * Math.PI * 2 / P;
    last = stamp;
    if (mode === 'side') {
      const points = [];
      for (let x=0;x<=width;x+=4) { const amplitude = Math.min(90, H * (live ? 22 : 10 + 20*x/width)); points.push([x,160-amplitude*Math.sin(x/(P*6)-phase)]); }
      shape([...points,[width,total],[0,total]],'#397e8b'); shape(points,null,'#bce1d5');
      if (!live) { const bed=[]; for(let x=0;x<=width;x+=4) bed.push([x,390-200*(x/width)**2-24*Math.exp(-(((x-580)/90)**2))]); shape([...bed,[width,total],[0,total]],'#9d896d'); }
    } else if (mode === 'top') {
      g.fillStyle='#28616e'; g.fillRect(0,0,width,total); shape([[740,0],[900,0],[900,430],[790,430]],'#ad9778');
      for(let k=-3;k<15;k++){const points=[]; for(let y=0;y<=total;y+=4){const x=k*P*8+(phase*P*8/(2*Math.PI))%(P*8)+22*Math.sin(y/100+k*.2);if(x<740+y/9)points.push([x,y]);}shape(points,null,'#a8dbce');}
    } else {
      const sky=g.createLinearGradient(0,0,0,250);sky.addColorStop(0,'#8eafb6');sky.addColorStop(1,'#d5ded4');g.fillStyle=sky;g.fillRect(0,0,width,total);
      for(let k=0;k<6;k++){const points=[];for(let x=0;x<=width;x+=4)points.push([x,145+k*42-H*(2+k*2)*Math.sin(x/(P*8)-phase+k*.8)]);shape([...points,[width,total],[0,total]],['#719fa8','#568d9c','#437e8b','#2e7180','#286674','#20505d'][k]);shape(points,null,'#bad6cf');}shape([[0,408],[900,390],[900,430],[0,430]],'#ad9778');
    }
    g.fillStyle='#eaf2ee';g.font='17px system-ui';g.fillText(live?'OFFSHORE MODEL · ILLUSTRATIVE · NOT TO SCALE':'EDUCATIONAL SANDBOX · INVENTED TERRAIN',24,32);
    if (!paused) frame=requestAnimationFrame(draw);
  }
  $('labLive').onclick=()=>{live=true;mode='side';sync();}; $('labManual').onclick=()=>{live=false;sync();};
  $('labPause').onclick=()=>{paused=!paused;sync();};
  document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>{mode=button.dataset.view;sync();});
  for(const id of ['labH','labP']) $(id).addEventListener('input',schedule);
  document.addEventListener('view-changed',schedule);document.addEventListener('forecast-rendered',schedule);document.addEventListener('visibilitychange',schedule);
  reduced.addEventListener('change',()=>{paused=reduced.matches;sync();});sync();
}
