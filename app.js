(() => {
  const STORE_KEY = 'quest-calendar-v1';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const HOURS = Array.from({ length: 16 }, (_, i) => i + 8); // 08:00–23:00
  const COLORS = ['#e8eee2', '#eee8df', '#e6ebef', '#eee5e8', '#e8e7ef', '#ecebdc'];
  const $ = (s) => document.querySelector(s);
  let state = loadLocal();
  let serverOnline = false;
  const cloud = window.QUEST_CALENDAR_SUPABASE || {};
  const cloudEnabled = Boolean(cloud.url && cloud.anonKey);
  let weekStart = mondayOf(new Date());
  let activePlayer = state.players[0]?.id || null;
  let toastTimer;

  function loadLocal() {
    try { const value = JSON.parse(localStorage.getItem(STORE_KEY)); if (value && Array.isArray(value.players) && value.weeks) return value; } catch (_) {}
    return { players: [], weeks: {} };
  }
  function saveLocal() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  function mondayOf(date) { const d = new Date(date); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
  function keyFor(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
  function weekKey() { return keyFor(weekStart); }
  function ensureWeek() { const key = weekKey(); state.weeks[key] ||= {}; return state.weeks[key]; }
  function prettyDate(date, options) { return new Intl.DateTimeFormat(undefined, options).format(date); }
  function shortDate(date) { return `${DAYS[(date.getDay()+6)%7]} ${prettyDate(date,{month:'short',day:'numeric'})}`; }
  function dayDate(index) { const d = new Date(weekStart); d.setDate(d.getDate()+index); return d; }
  function timeLabel(hour) { const h = hour % 12 || 12; return `${h}${hour < 12 ? 'am' : 'pm'}`; }
  function slotId(day, hour) { return `${day}-${hour}`; }
  function getVotes(day, hour) { const id = slotId(day,hour); return state.players.reduce((n,p) => n + ((ensureWeek()[p.id] || []).includes(id) ? 1 : 0), 0); }
  function tell(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),1900); }
  function setConnection(online) {
    serverOnline = online;
    const tag = $('.local-tag');
    tag.classList.toggle('offline', !online);
    tag.querySelector('i').style.background = online ? '#77a17a' : '#c3944f';
    tag.lastChild.textContent = online ? (cloudEnabled ? ' SHARED ONLINE' : ' SHARED ON YOUR NETWORK') : ' THIS BROWSER ONLY';
  }
  async function cloudRequest(method, body) {
    const base = cloud.url.replace(/\/$/, '');
    const response = await fetch(`${base}/rest/v1/quest_calendar_state?id=eq.1`, {
      method,
      // Supabase publishable keys are opaque API keys, not JWTs. Send them only
      // in apikey; using one as a Bearer token can fail JWT validation.
      headers: { apikey: cloud.anonKey, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error('Could not reach the shared planner database.');
    return response.json();
  }
  async function readSharedState() {
    if (cloudEnabled) {
      const rows = await cloudRequest('GET');
      if (!rows.length) throw new Error('Shared planner row is missing.');
      return rows[0].state;
    }
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    return response.json();
  }
  async function sendAction(action, localChange) {
    let appliedLocally = false;
    if (serverOnline) {
      try {
        if (cloudEnabled) {
          // Serialize changes through the shared JSON row. Small groups should avoid
          // simultaneous edits to reduce the chance of two writes racing.
          localChange();
          appliedLocally = true;
          const rows = await cloudRequest('PATCH', { state, updated_at: new Date().toISOString() });
          if (!rows.length) throw new Error('The shared planner could not save that change.');
          state = rows[0].state;
        } else {
          const response = await fetch('/api/action', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(action) });
          if (!response.ok) throw new Error('The shared planner could not save that change.');
          state = await response.json();
        }
        saveLocal(); render(); return;
      } catch (error) { setConnection(false); tell('Server disconnected; saved in this browser only'); }
    }
    if (!appliedLocally) localChange(); saveLocal(); render();
  }

  function render() {
    const end = new Date(weekStart); end.setDate(end.getDate()+6);
    $('#weekLabel').textContent = `${prettyDate(weekStart,{month:'long',day:'numeric'})} – ${prettyDate(end,{month:'long',day:'numeric',year:'numeric'})}`;
    renderPlayers(); renderParty(); renderCalendar(); renderResults();
  }
  function renderPlayers() {
    const picker=$('#playerPicker'); picker.replaceChildren();
    if (!state.players.length) { const note=document.createElement('span'); note.className='step-note'; note.textContent='Add players to start marking availability.'; picker.append(note); return; }
    if (!state.players.some(p=>p.id===activePlayer)) activePlayer=state.players[0].id;
    state.players.forEach(p=>{ const b=document.createElement('button'); b.className=`player-chip${p.id===activePlayer?' active':''}`; b.textContent=p.name; b.type='button'; b.addEventListener('click',()=>{activePlayer=p.id;render();}); picker.append(b); });
  }
  function renderParty() {
    $('#partyCount').textContent=state.players.length;
    const list=$('#partyList'); list.replaceChildren();
    state.players.forEach((p,i)=>{const row=document.createElement('div');row.className='party-member';const avatar=document.createElement('span');avatar.className='avatar';avatar.style.background=COLORS[i%COLORS.length];avatar.textContent=p.name.trim().split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase();const name=document.createElement('span');name.textContent=p.name;const remove=document.createElement('button');remove.className='remove-player';remove.type='button';remove.setAttribute('aria-label',`Remove ${p.name}`);remove.textContent='×';remove.addEventListener('click',()=>{sendAction({type:'remove-player',playerId:p.id},()=>{state.players=state.players.filter(x=>x.id!==p.id);Object.values(state.weeks).forEach(w=>delete w[p.id]);});if(activePlayer===p.id)activePlayer=state.players.find(x=>x.id!==p.id)?.id||null;});row.append(avatar,name,remove);list.append(row);});
  }
  function renderCalendar() {
    const grid=$('#calendar');grid.replaceChildren();
    const corner=document.createElement('div');corner.className='time-head';corner.textContent='TIME';grid.append(corner);
    const now=new Date();
    DAYS.forEach((day,i)=>{const d=dayDate(i);const head=document.createElement('div');head.className=`cal-head${keyFor(d)===keyFor(now)?' today':''}`;head.textContent=`${day.toUpperCase()} ${d.getDate()}`;grid.append(head);});
    HOURS.forEach(hour=>{
      const label=document.createElement('div');label.className=`time-label${hour%2===0?' major':''}`;label.textContent=hour%2===0?timeLabel(hour):'';grid.append(label);
      DAYS.forEach((_,day)=>{const cell=document.createElement('button');cell.type='button';const id=slotId(day,hour);const votes=getVotes(day,hour);const selected=activePlayer && (ensureWeek()[activePlayer]||[]).includes(id);cell.className=`slot${selected?' selected':''}${state.players.length>0&&votes===state.players.length?' overlap':''}`;cell.setAttribute('role','gridcell');cell.setAttribute('aria-label',`${shortDate(dayDate(day))}, ${timeLabel(hour)} to ${timeLabel(hour+1)}: ${votes} of ${state.players.length} available`);cell.title=`${votes} of ${state.players.length} available`;cell.disabled=!activePlayer;cell.addEventListener('click',()=>toggleSlot(activePlayer,id));grid.append(cell);});
    });
  }
  function toggleSlot(playerId,id) {
    if(!playerId)return;
    const current=(ensureWeek()[playerId]||[]);const isSelected=current.includes(id);
    sendAction({type:'toggle-slot',week:weekKey(),playerId,slot:id},()=>{const week=ensureWeek();week[playerId] ||= [];const pos=week[playerId].indexOf(id);if(pos<0)week[playerId].push(id);else week[playerId].splice(pos,1);});
  }
  function renderResults() {
    const results=$('#results');results.replaceChildren();
    const total=state.players.length;$('#resultSubhead').textContent=total?`${total} player${total===1?'':'s'} · ranked by availability`:'Add players to see the best times';
    if(!total){const empty=document.createElement('div');empty.className='empty-state';empty.textContent='Once your party has marked a few hours, the strongest options will show up here.';results.append(empty);return;}
    const slots=[];DAYS.forEach((_,day)=>HOURS.forEach(hour=>{const votes=getVotes(day,hour);if(votes>0)slots.push({day,hour,votes});}));
    slots.sort((a,b)=>b.votes-a.votes||a.day-b.day||a.hour-b.hour);
    if(!slots.length){const empty=document.createElement('div');empty.className='empty-state';empty.textContent='No one has marked time yet. Pick a player above and tap the hours they’re free.';results.append(empty);return;}
    slots.slice(0,8).forEach((s,i)=>{const row=document.createElement('div');row.className=`result-row${i===0?' best':''}`;const rank=document.createElement('span');rank.className='result-rank';rank.textContent=String(i+1).padStart(2,'0');const info=document.createElement('div');const date=document.createElement('div');date.className='result-date';date.textContent=prettyDate(dayDate(s.day),{weekday:'long',month:'short',day:'numeric'});const time=document.createElement('div');time.className='result-time';time.textContent=`${timeLabel(s.hour)} – ${timeLabel(s.hour+1)}`;info.append(date,time);const votes=document.createElement('span');votes.className='result-votes';votes.textContent=`${s.votes} / ${total} free`;row.append(rank,info,votes);results.append(row);});
  }
  $('#addPlayerForm').addEventListener('submit',e=>{e.preventDefault();const input=$('#playerName');const name=input.value.trim();if(!name)return;if(state.players.some(p=>p.name.toLowerCase()===name.toLowerCase())){tell('That player is already in the party');return;}const player={id:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,name};activePlayer=player.id;input.value='';sendAction({type:'add-player',player},()=>state.players.push(player));tell(`${name} added to the party`);});
  $('#prevWeek').addEventListener('click',()=>{weekStart.setDate(weekStart.getDate()-7);render();});
  $('#nextWeek').addEventListener('click',()=>{weekStart.setDate(weekStart.getDate()+7);render();});
  $('#thisWeek').addEventListener('click',()=>{weekStart=mondayOf(new Date());render();});
  $('#clearWeek').addEventListener('click',()=>sendAction({type:'clear-week',week:weekKey()},()=>{state.weeks[weekKey()]={};}));
  render();
  if (cloudEnabled) {
    readSharedState().then(shared=>{state=shared;saveLocal();setConnection(true);render();}).catch(error=>{setConnection(false);tell('Online planner setup needs attention');console.error(error);});
  } else {
    fetch('/api/state').then(response=>{if(!response.ok)throw new Error();return response.json();}).then(shared=>{state=shared;saveLocal();setConnection(true);render();}).catch(()=>setConnection(false));
  }
  setInterval(async()=>{if(!serverOnline)return;try{state=await readSharedState();saveLocal();render();}catch(_){setConnection(false);}},2500);
})();
