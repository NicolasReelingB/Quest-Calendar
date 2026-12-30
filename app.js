(() => {
  const STORE_KEY = 'quest-calendar-v1';
  const ACTIVE_PLAYER_KEY = 'quest-calendar-active-player-v1';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const HOURS = Array.from({ length: 16 }, (_, i) => i + 8); // 08:00–23:00
  const COLORS = ['#e8eee2', '#eee8df', '#e6ebef', '#eee5e8', '#e8e7ef', '#ecebdc'];
  const $ = (s) => document.querySelector(s);
  const supportedTimeZone = (zone) => { try { new Intl.DateTimeFormat('en', { timeZone:zone }).format(); return true; } catch (_) { return false; } };
  let timeZone = new URLSearchParams(location.search).get('tz');
  if (!supportedTimeZone(timeZone)) timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let state = loadLocal();
  let serverOnline = false;
  const cloud = window.QUEST_CALENDAR_SUPABASE || {};
  const cloudEnabled = Boolean(cloud.url && cloud.anonKey);
  if (cloudEnabled) state = { players:[], weeks:{} };
  const supabaseClient = cloudEnabled && window.supabase?.createClient
    ? window.supabase.createClient(cloud.url, cloud.anonKey, { auth: { persistSession:true, autoRefreshToken:true, detectSessionInUrl:true } })
    : null;
  let authSession = null;
  let currentUser = null;
  let weekStart = mondayOf(todayInTimeZone());
  let rememberedPlayer = loadRememberedPlayer();
  let activePlayer = state.players.some(player=>player.id===rememberedPlayer)
    ? rememberedPlayer
    : state.players[0]?.id || null;
  let toastTimer;
  let actionQueue = Promise.resolve();
  let pendingWrites = 0;
  let localRevision = 0;
  let pollInFlight = false;

  function loadLocal() {
    try { const value = JSON.parse(localStorage.getItem(STORE_KEY)); if (value && Array.isArray(value.players) && value.weeks) return value; } catch (_) {}
    return { players: [], weeks: {} };
  }
  function saveLocal() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  function loadRememberedPlayer() { try { return localStorage.getItem(ACTIVE_PLAYER_KEY); } catch (_) { return null; } }
  function rememberPlayer(playerId) {
    rememberedPlayer = playerId || null;
    try {
      if (rememberedPlayer) localStorage.setItem(ACTIVE_PLAYER_KEY, rememberedPlayer);
      else localStorage.removeItem(ACTIVE_PLAYER_KEY);
    } catch (_) {}
  }
  function todayInTimeZone() { const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value])); return new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day))); }
  function mondayOf(date) { const d = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; }
  function keyFor(date) { return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')}`; }
  function weekKey() { return keyFor(weekStart); }
  function ensureWeek() { const key = weekKey(); state.weeks[key] ||= {}; return state.weeks[key]; }
  function copyText(value) { if (!navigator.clipboard?.writeText) return tell('Clipboard access is unavailable'); navigator.clipboard.writeText(value).then(()=>tell('Copied to clipboard')).catch(()=>tell('Could not copy; please copy it manually')); }
  function setTimeZone(zone) { if (!supportedTimeZone(zone)) return; timeZone=zone; const url=new URL(location.href); url.searchParams.set('tz',zone); history.replaceState(null,'',url); weekStart=mondayOf(todayInTimeZone()); render(); }
  function prettyDate(date, options) { return new Intl.DateTimeFormat(undefined, {...options,timeZone:'UTC'}).format(date); }
  function shortDate(date) { return `${DAYS[(date.getUTCDay()+6)%7]} ${prettyDate(date,{month:'short',day:'numeric'})}`; }
  function dayDate(index) { const d = new Date(weekStart); d.setUTCHours(12,0,0,0); d.setUTCDate(d.getUTCDate()+index); return d; }
  function timeLabel(hour) { const h = hour % 12 || 12; return `${h}${hour < 12 ? 'am' : 'pm'}`; }
  function slotId(day, hour) { return `${day}-${hour}`; }
  function getVotes(day, hour) { const id = slotId(day,hour); return state.players.reduce((n,p) => n + ((ensureWeek()[p.id] || []).includes(id) ? 1 : 0), 0); }
  function availablePlayers(day, hour) {
    const id = slotId(day, hour);
    return state.players.filter(player => (ensureWeek()[player.id] || []).includes(id));
  }
  let slotDrag = null;
  function setLocalSlot(playerId, week, slot, selected) {
    state.weeks[week] ||= {};
    state.weeks[week][playerId] ||= [];
    const slots = state.weeks[week][playerId];
    const index = slots.indexOf(slot);
    if (selected && index < 0) slots.push(slot);
    if (!selected && index >= 0) slots.splice(index, 1);
  }
  function saveSlotChanges(playerId, week, changes) {
    sendAction({ type:'set-slots', playerId, week, changes }, () => {
      changes.forEach(({ slot, selected }) => setLocalSlot(playerId, week, slot, selected));
    });
  }
  function markDraggedCell(cell) {
    if (!slotDrag || !cell?.dataset.slot) return;
    const slot = cell.dataset.slot;
    const existingIndex = slotDrag.path.indexOf(slot);
    if (existingIndex >= 0) slotDrag.path.length = existingIndex + 1;
    else slotDrag.path.push(slot);

    slotDrag.previewed.forEach(previousSlot=>{
      const previousCell=$(`#calendar .slot[data-slot="${previousSlot}"]`);
      previousCell?.classList.remove('drag-preview-on','drag-preview-off');
    });
    slotDrag.previewed = new Set(slotDrag.path);
    slotDrag.changes.clear();
    const selectedSlots=ensureWeek()[slotDrag.playerId]||[];
    slotDrag.path.forEach(pathSlot=>{
      const pathCell=$(`#calendar .slot[data-slot="${pathSlot}"]`);
      const currentlySelected=selectedSlots.includes(pathSlot);
      if(currentlySelected!==slotDrag.selected)slotDrag.changes.set(pathSlot,slotDrag.selected);
      pathCell?.classList.toggle('drag-preview-on',slotDrag.selected&&!currentlySelected);
      pathCell?.classList.toggle('drag-preview-off',!slotDrag.selected&&currentlySelected);
    });
  }
  function startSlotDrag(event) {
    const cell = event.target.closest('.slot');
    if (!cell || event.button !== 0 || !activePlayer) return;
    event.preventDefault();
    cell.focus({ preventScroll:true });
    slotDrag = {
      playerId: activePlayer,
      week: weekKey(),
      pointerId: event.pointerId,
      selected: !(ensureWeek()[activePlayer] || []).includes(cell.dataset.slot),
      changes: new Map(),
      path: [],
      previewed: new Set()
    };
    markDraggedCell(cell);
  }
  function continueSlotDrag(event) {
    if (!slotDrag || event.pointerId !== slotDrag.pointerId) return;
    const pointedCell = document.elementFromPoint(event.clientX, event.clientY)?.closest('.slot');
    if (pointedCell) markDraggedCell(pointedCell);
  }
  function finishSlotDrag(event) {
    if (!slotDrag || event.pointerId !== slotDrag.pointerId) return;
    const { playerId, week, changes } = slotDrag;
    slotDrag = null;
    if (changes.size) saveSlotChanges(playerId, week, [...changes].map(([slot, selected]) => ({ slot, selected })));
    else renderCalendar();
  }
  function tell(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),1900); }
  function setConnection(online) {
    const checking = online === null;
    serverOnline = online === true;
    const tag = $('.local-tag');
    if (!tag) return;
    tag.classList.toggle('offline', !online && !checking);
    tag.classList.toggle('checking', checking);
    tag.classList.remove('local-only');
    tag.querySelector('i').style.background = checking ? '#c29659' : online ? '#9db77a' : '#d17c5b';
    tag.querySelector('span').textContent = cloudEnabled
      ? (!currentUser ? 'SIGN IN REQUIRED' : checking ? 'CHECKING SCRYING LINK' : online ? 'SCRYING LINK ACTIVE' : 'SCRYING LINK LOST')
      : 'LOCAL CHRONICLE';
    tag.classList.toggle('local-only', !cloudEnabled);
  }
  async function cloudRequest(path, method = 'GET', body) {
    const base = cloud.url.replace(/\/$/, '');
    const response = await fetch(`${base}/rest/v1/${path}`, {
      method,
      // Supabase publishable keys are opaque API keys, not JWTs. Send them only
      // in apikey; using one as a Bearer token can fail JWT validation.
      headers: {
        apikey: cloud.anonKey,
        'Content-Type': 'application/json',
        ...(authSession?.access_token ? { Authorization:`Bearer ${authSession.access_token}` } : {}),
        ...(method === 'POST' ? { Prefer: 'resolution=merge-duplicates,return=minimal' } : {}),
        ...(method === 'PATCH' ? { Prefer: 'return=minimal' } : {})
      },
      signal:AbortSignal.timeout(15000),
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error('Could not reach the shared planner database.');
    if (method === 'GET') return response.json();
    return [];
  }
  async function readSharedState() {
    if (cloudEnabled) {
      const [players, slots] = await Promise.all([
        cloudRequest('quest_calendar_players?select=id%2Cname%2Cowner_id%2Ccreated_at&order=created_at.asc'),
        cloudRequest('quest_calendar_availability?select=player_id%2Cweek_start%2Cday%2Chour')
      ]);
      const shared = { players: players.map(({ id, name, owner_id }) => ({ id, name, ownerId:owner_id })), weeks: {} };
      slots.forEach(({ player_id, week_start, day, hour }) => {
        shared.weeks[week_start] ||= {};
        shared.weeks[week_start][player_id] ||= [];
        shared.weeks[week_start][player_id].push(slotId(Number(day), Number(hour)));
      });
      return shared;
    }
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    return response.json();
  }
  async function applyCloudAction(action) {
    if (action.type === 'add-player') {
      return cloudRequest('quest_calendar_players', 'POST', { id: action.player.id, name: action.player.name, owner_id:currentUser.id });
    }
    if (action.type === 'rename-player') {
      return cloudRequest(`quest_calendar_players?id=eq.${encodeURIComponent(action.playerId)}`, 'PATCH', { name:action.name });
    }
    if (action.type === 'clear-player-week') {
      return cloudRequest(`quest_calendar_availability?player_id=eq.${encodeURIComponent(action.playerId)}&week_start=eq.${action.week}`, 'DELETE');
    }
    if (action.type === 'set-slots') {
      const additions = [];
      const deletions = [];
      action.changes.forEach(({ slot, selected }) => {
        const [day, hour] = slot.split('-').map(Number);
        const filters = `player_id=eq.${encodeURIComponent(action.playerId)}&week_start=eq.${action.week}&day=eq.${day}&hour=eq.${hour}`;
        if (selected) additions.push({ player_id: action.playerId, week_start: action.week, day, hour });
        else deletions.push(cloudRequest(`quest_calendar_availability?${filters}`, 'DELETE'));
      });
      if (additions.length) {
        await cloudRequest('quest_calendar_availability?on_conflict=player_id%2Cweek_start%2Cday%2Chour', 'POST', additions);
      }
      await Promise.all(deletions);
      return;
    }
    throw new Error('Unsupported shared planner change.');
  }
  function sendAction(action, localChange) {
    if (cloudEnabled && (!currentUser || !serverOnline)) {
      tell(currentUser ? 'Wait for the party link to reconnect before editing' : 'Sign in to edit the party');
      return Promise.resolve();
    }
    localChange?.();
    localRevision++;
    saveLocal();
    render();
    pendingWrites++;
    actionQueue = actionQueue.then(async()=>{
      if (!serverOnline) return;
      try {
        if (cloudEnabled) await applyCloudAction(action);
        else {
          const response = await fetch('/api/action', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(action) });
          if (!response.ok) throw new Error('The shared planner could not save that change.');
        }
      } catch (_) { setConnection(false); tell('Server disconnected; saved in this browser only'); }
    }).finally(()=>{ pendingWrites--; });
    return actionQueue;
  }

  function render() {
    const end = new Date(weekStart); end.setUTCDate(end.getUTCDate()+6);
    $('#weekLabel').textContent = `${prettyDate(weekStart,{month:'long',day:'numeric'})} – ${prettyDate(end,{month:'long',day:'numeric',year:'numeric'})}`;
    $('#timeZone').value = timeZone;
    renderPlayers(); renderParty(); renderCalendar(); renderResults();
  }
  function canEditPlayer(player) {
    if (!player) return false;
    return !cloudEnabled || Boolean(currentUser && serverOnline && player.ownerId===currentUser.id);
  }
  function updateAuthControls() {
    const controls=$('#authControls');
    controls.hidden=!cloudEnabled;
    $('#openAuth').hidden=Boolean(currentUser);
    $('#signOut').hidden=!currentUser;
    $('#authIdentity').textContent=currentUser?.email||currentUser?.user_metadata?.name||'';
  }
  async function syncAuthSession(session) {
    const previousUserId=currentUser?.id||null;
    authSession=session||null;
    currentUser=session?.user||null;
    updateAuthControls();
    if (!currentUser) {
      authLoadRevision++;
      state={players:[],weeks:{}};
      activePlayer=null;
      serverOnline=false;
      render();
      setConnection(false);
      return;
    }
    if (previousUserId===currentUser.id && serverOnline) return;
    const requestId=++authLoadRevision;
    const requestedUserId=currentUser.id;
    state={players:[],weeks:{}};
    activePlayer=null;
    setConnection(null);
    render();
    const loadingTimer=setTimeout(()=>{
      if(requestId===authLoadRevision&&currentUser?.id===requestedUserId&&!serverOnline){
        setConnection(false);
        render();
      }
    },15000);
    try {
      const shared=await readSharedState();
      if(requestId!==authLoadRevision||currentUser?.id!==requestedUserId)return;
      state=shared;
      saveLocal();
      setConnection(true);
      render();
      const partyUsername=String(session.user.user_metadata?.party_username||'').trim();
      if(partyUsername&&!state.players.some(player=>player.ownerId===requestedUserId)) {
        const existing=state.players.find(player=>player.name.toLowerCase()===partyUsername.toLowerCase());
        if(existing) tell(`“${partyUsername}” is already on the roster; its owner needs to be linked to your account.`);
        else addOwnedPlayer(partyUsername);
      }
    } catch (error) {
      if(requestId!==authLoadRevision)return;
      setConnection(false);
      tell('Could not load the party. Check its Supabase setup.');
      console.error(error);
    } finally {
      clearTimeout(loadingTimer);
    }
  }
  let authLoadRevision=0;
  function authFormValues() {
    return {
      email:$('#authEmail').value.trim().toLowerCase(),
      password:$('#authPassword').value,
      partyUsername:$('#authUsername').value.trim()
    };
  }
  async function startEmailSignIn() {
    if(!supabaseClient)return tell('Supabase Auth is not available on this page');
    const {email,password}=authFormValues();
    if(!email||!password)return tell('Enter your email and password');
    const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
    if(error)return tell(error.message);
    $('#authDialog').close();
    if(data.session)void syncAuthSession(data.session);
  }
  async function startEmailSignUp() {
    if(!supabaseClient)return tell('Supabase Auth is not available on this page');
    const {email,password,partyUsername}=authFormValues();
    if(!partyUsername||partyUsername.length>24)return tell('Choose a party username (up to 24 characters)');
    if(!email||!password)return tell('Enter your email and password');
    if(password.length<8)return tell('Choose a password with at least 8 characters');
    const {data,error}=await supabaseClient.auth.signUp({
      email,
      password,
      options:{
        data:{party_username:partyUsername},
        emailRedirectTo:`${location.origin}${location.pathname}`
      }
    });
    if(error)return tell(error.message);
    $('#authDialog').close();
    $('#authPassword').value='';
    if(data.session)void syncAuthSession(data.session);
    else tell('If this email is already registered, sign in. Otherwise, check your inbox for confirmation.');
  }
  async function startSignOut() {
    if(!supabaseClient)return;
    const {error}=await supabaseClient.auth.signOut();
    if(error)tell(error.message);
  }
  function renderPlayers() {
    const picker=$('#playerPicker'); picker.replaceChildren();
    const form=$('#addPlayerForm');
    form.hidden=cloudEnabled&&!currentUser;
    if (cloudEnabled&&!currentUser) { const note=document.createElement('span'); note.className='step-note'; note.textContent='Sign in with your party account to join the roster.'; picker.append(note); return; }
    if (cloudEnabled&&currentUser&&!serverOnline) {
      const note=document.createElement('span'); note.className='step-note'; note.textContent='Party link is disconnected; adding is paused.';
      const retry=document.createElement('button'); retry.className='text-button retry-link'; retry.type='button'; retry.textContent='Retry connection';
      retry.addEventListener('click',()=>void syncAuthSession(authSession));
      picker.append(note,retry);
    }
    if (!state.players.length) { const note=document.createElement('span'); note.className='step-note'; note.textContent='Add your adventurer to start marking availability.'; picker.append(note); }
    const partyUsername=String(currentUser?.user_metadata?.party_username||'').trim();
    const playerNameInput=$('#playerName');
    if(partyUsername&&!playerNameInput.value&&!state.players.some(player=>player.ownerId===currentUser?.id))playerNameInput.value=partyUsername;
    const remembered=state.players.find(p=>p.id===rememberedPlayer);
    if (remembered&&(!cloudEnabled||!currentUser||remembered.ownerId===currentUser.id)) activePlayer=remembered.id;
    else if (!state.players.some(p=>p.id===activePlayer)) activePlayer=(cloudEnabled?state.players.find(p=>p.ownerId===currentUser?.id):null)?.id||state.players[0].id;
    state.players.forEach(p=>{ const b=document.createElement('button'); b.className=`player-chip${p.id===activePlayer?' active':''}`; b.textContent=p.name; b.type='button'; b.addEventListener('click',()=>{activePlayer=p.id;rememberPlayer(p.id);render();}); picker.append(b); });
  }
  function renderParty() {
    $('#partyCount').textContent=state.players.length;
    const list=$('#partyList'); list.replaceChildren();
    state.players.forEach((p,i)=>{
      const row=document.createElement('div');row.className='party-member';
      const avatar=document.createElement('span');avatar.className='avatar';avatar.style.background=COLORS[i%COLORS.length];avatar.textContent=p.name.trim().split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase();
      const name=document.createElement('span');name.className='party-member-name';name.textContent=p.name;
      row.append(avatar,name);
      if (canEditPlayer(p)) {
        const rename=document.createElement('button');rename.className='rename-player';rename.type='button';rename.textContent='Rename';rename.setAttribute('aria-label',`Rename ${p.name}`);
        rename.addEventListener('click',()=>{
          const nextName=window.prompt('Rename your adventurer:',p.name)?.trim();
          if(!nextName||nextName===p.name)return;
          if(state.players.some(other=>other.id!==p.id&&other.name.toLowerCase()===nextName.toLowerCase()))return tell('That adventurer name is already in the party');
          sendAction({type:'rename-player',playerId:p.id,name:nextName},()=>{p.name=nextName;});
        });
        row.append(rename);
      }
      list.append(row);
    });
  }
  function renderCalendar() {
    const grid=$('#calendar');grid.replaceChildren();
    grid.addEventListener('pointerdown', startSlotDrag);
    grid.addEventListener('pointermove', continueSlotDrag);
    grid.addEventListener('click', event => {
      const cell = event.target.closest('.slot');
      if (cell && event.detail === 0) toggleSlot(activePlayer, cell.dataset.slot);
    });
    const corner=document.createElement('div');corner.className='time-head';corner.textContent='TIME';grid.append(corner);
    const now=todayInTimeZone();
    DAYS.forEach((day,i)=>{const d=dayDate(i);const head=document.createElement('div');head.className=`cal-head${keyFor(d)===keyFor(now)?' today':''}`;head.setAttribute('aria-label',`${day} ${d.getDate()}`);head.innerHTML=`<span class="day-name-wide">${day.slice(0,3).toUpperCase()} ${d.getDate()}</span><span class="day-name-compact">${day.slice(0,2).toUpperCase()} ${d.getDate()}</span>`;grid.append(head);});
    HOURS.forEach(hour=>{
      const label=document.createElement('div');label.className=`time-label${hour%2===0?' major':''}`;label.textContent=hour%2===0?timeLabel(hour):'';grid.append(label);
      DAYS.forEach((_,day)=>{const cell=document.createElement('button');cell.type='button';const id=slotId(day,hour);const votes=getVotes(day,hour);const names=availablePlayers(day,hour).map(player=>player.name);const selected=activePlayer && (ensureWeek()[activePlayer]||[]).includes(id);const detail=`${shortDate(dayDate(day))}, ${timeLabel(hour)} to ${timeLabel(hour+1)}: ${votes} of ${state.players.length} available. Available: ${names.length?names.join(', '):'no one'}.`;cell.dataset.slot=id;cell.className=`slot${selected?' selected':''}${state.players.length>0&&votes===state.players.length?' overlap':''}`;cell.setAttribute('role','gridcell');cell.setAttribute('aria-label',detail);cell.title=detail;cell.disabled=!canEditPlayer(state.players.find(player=>player.id===activePlayer));grid.append(cell);});
    });
  }
  function toggleSlot(playerId,id) {
    if(!playerId||!canEditPlayer(state.players.find(player=>player.id===playerId)))return;
    const current=(ensureWeek()[playerId]||[]).includes(id);
    saveSlotChanges(playerId, weekKey(), [{ slot:id, selected:!current }]);
  }
  function addOwnedPlayer(name) {
    const cleanName=String(name||'').trim();
    if(!currentUser||!serverOnline||!cleanName||cleanName.length>24)return;
    if(state.players.some(player=>player.name.toLowerCase()===cleanName.toLowerCase()))return tell('That party username already exists and needs to be linked to its account.');
    const player={id:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,name:cleanName,ownerId:currentUser.id};
    activePlayer=player.id;
    rememberPlayer(player.id);
    sendAction({type:'add-player',player},()=>state.players.push(player));
  }
  function renderResults() {
    const results=$('#results');results.replaceChildren();
    const total=state.players.length;$('#resultSubhead').textContent=total?`${total} player${total===1?'':'s'} · continuous windows ranked by availability`:'Add players to see the best times';
    if(!total){const empty=document.createElement('div');empty.className='empty-state';empty.textContent='Once your party has marked a few hours, the strongest options will show up here.';results.append(empty);return;}
    const windows=[];
    DAYS.forEach((_,day)=>{
      let run=null;
      const finish=()=>{if(run)windows.push(run);run=null;};
      HOURS.forEach(hour=>{
        const votes=getVotes(day,hour);
        if(!votes){finish();return;}
        if(run&&run.votes===votes&&run.endHour===hour){run.endHour=hour+1;run.hours.push(hour);}
        else{finish();run={day,startHour:hour,endHour:hour+1,votes,hours:[hour]};}
      });
      finish();
    });
    windows.sort((a,b)=>b.votes-a.votes||(b.endHour-b.startHour)-(a.endHour-a.startHour)||a.day-b.day||a.startHour-b.startHour);
    if(!windows.length){const empty=document.createElement('div');empty.className='empty-state';empty.textContent='No one has marked time yet. Pick a player above and tap the hours they’re free.';results.append(empty);return;}
    const minimum=Number($('#minSessionLength').value||1), eligible=windows.filter(s=>s.endHour-s.startHour>=minimum);
    if(!eligible.length){const empty=document.createElement('div');empty.className='empty-state';empty.textContent=`No suggested windows are at least ${minimum} hour${minimum===1?'':'s'} long. Try a shorter session length.`;results.append(empty);return;}
    eligible.slice(0,8).forEach((s,i)=>{const row=document.createElement('div');row.className=`result-row${i===0?' best':''}`;const rank=document.createElement('span');rank.className='result-rank';rank.textContent=String(i+1).padStart(2,'0');const info=document.createElement('div');const date=document.createElement('div');date.className='result-date';date.textContent=prettyDate(dayDate(s.day),{weekday:'long',month:'short',day:'numeric'});const time=document.createElement('div');time.className='result-time';time.textContent=`${timeLabel(s.startHour)} – ${timeLabel(s.endHour)}`;const common=state.players.filter(player=>s.hours.every(hour=>(ensureWeek()[player.id]||[]).includes(slotId(s.day,hour))));const commonIds=new Set(common.map(player=>player.id));const changes=s.hours.map(hour=>{const names=state.players.filter(player=>!commonIds.has(player.id)&&(ensureWeek()[player.id]||[]).includes(slotId(s.day,hour))).map(player=>player.name);return names.length?`${timeLabel(hour)}–${timeLabel(hour+1)} ${names.join(', ')}`:null;}).filter(Boolean);const attendees=document.createElement('div');attendees.className='result-players';attendees.textContent=common.length?`Available throughout: ${common.map(player=>player.name).join(', ')}${changes.length?`. By hour: ${changes.join('; ')}.`:'.'}`:`Available by hour: ${changes.join('; ')}.`;info.append(date,time,attendees);const votes=document.createElement('span');votes.className='result-votes';votes.textContent=`${s.votes} / ${total} free`;row.append(rank,info,votes);results.append(row);});
  }
  $('#addPlayerForm').addEventListener('submit',e=>{
    e.preventDefault();
    const input=$('#playerName');const name=input.value.trim();
    if(!name)return;
    if(cloudEnabled&&!serverOnline){tell('Wait for the party link to reconnect, then try again.');return;}
    if(!canEditPlayer({ownerId:currentUser?.id})){tell('Sign in to add an adventurer.');return;}
    if(state.players.some(p=>p.name.toLowerCase()===name.toLowerCase())){tell('That party username already exists and needs to be linked to its account.');return;}
    addOwnedPlayer(name);
    input.value='';
    tell(`${name} joined the party`);
  });
  $('#openAuth').addEventListener('click',()=>$('#authDialog').showModal());
  $('#closeAuth').addEventListener('click',()=>$('#authDialog').close());
  $('#authForm').addEventListener('submit',event=>{event.preventDefault();void startEmailSignIn();});
  $('#authSignIn').addEventListener('click',startEmailSignIn);
  $('#authSignUp').addEventListener('click',startEmailSignUp);
  $('#signOut').addEventListener('click',startSignOut);
  const commonZones=['UTC','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Europe/Paris','Europe/Berlin','Asia/Dubai','Asia/Kolkata','Asia/Tokyo','Australia/Sydney','Pacific/Auckland'];
  const zones=[...new Set([timeZone,...commonZones])].filter(supportedTimeZone);
  zones.forEach(zone=>{const option=document.createElement('option');option.value=zone;option.textContent=zone.replaceAll('_',' ');$('#timeZone').append(option);});
  $('#timeZone').addEventListener('change',event=>setTimeZone(event.target.value));
  $('#copyGroupLink').addEventListener('click',()=>{const url=new URL(location.href);url.searchParams.set('tz',timeZone);copyText(url.href);});
  $('#minSessionLength').addEventListener('change',renderResults);
  $('#copySummary').addEventListener('click',()=>{
    const rows=[...document.querySelectorAll('#results .result-row')].map(row=>row.innerText.replace(/\n+/g,' · '));
    if(!rows.length)return tell('There are no suggested times to copy yet');
    copyText(`Quest Calendar shortlist (${timeZone})\n${rows.join('\n')}`);
  });
  $('#carryLastWeek').addEventListener('click',()=>{
    if(!activePlayer||!canEditPlayer(state.players.find(player=>player.id===activePlayer)))return tell('Choose your adventurer first');
    const previous=new Date(weekStart);previous.setUTCDate(previous.getUTCDate()-7);
    const source=state.weeks[keyFor(previous)]?.[activePlayer]||[];
    const current=ensureWeek()[activePlayer]||[];
    if(current.length&&!confirm('Replace this selected player’s availability for this week with their times from last week?'))return;
    const changes=[];DAYS.forEach((_,day)=>HOURS.forEach(hour=>{const slot=slotId(day,hour);changes.push({slot,selected:source.includes(slot)});}));
    saveSlotChanges(activePlayer,weekKey(),changes);
    tell(source.length?'Last week’s times copied for the selected player':'No times were marked for this player last week');
  });
  $('#prevWeek').addEventListener('click',()=>{weekStart.setUTCDate(weekStart.getUTCDate()-7);render();});
  $('#nextWeek').addEventListener('click',()=>{weekStart.setUTCDate(weekStart.getUTCDate()+7);render();});
  $('#thisWeek').addEventListener('click',()=>{weekStart=mondayOf(todayInTimeZone());render();});
  $('#clearWeek').addEventListener('click',()=>{
    if (!activePlayer||!canEditPlayer(state.players.find(player=>player.id===activePlayer))) return tell('Choose your adventurer first');
    const playerId = activePlayer;
    const week = weekKey();
    sendAction({type:'clear-player-week',playerId,week},()=>{
      state.weeks[week] ||= {};
      state.weeks[week][playerId] = [];
    });
  });
  window.addEventListener('pointerup', finishSlotDrag);
  window.addEventListener('pointercancel', finishSlotDrag);
  updateAuthControls();
  render();
  if (cloudEnabled) {
    if(!supabaseClient){setConnection(false);tell('Supabase Auth could not load');}
    else {
      supabaseClient.auth.onAuthStateChange((_event,session)=>setTimeout(()=>{void syncAuthSession(session);},0));
      supabaseClient.auth.getSession().then(({data,error})=>{
        if(error){setConnection(false);tell('Could not restore your sign-in');return;}
        void syncAuthSession(data.session);
      });
    }
  } else {
    const revision=localRevision;
    fetch('/api/state').then(response=>{if(!response.ok)throw new Error();return response.json();}).then(shared=>{setConnection(true);if(revision===localRevision&&!pendingWrites&&!slotDrag){state=shared;saveLocal();render();}}).catch(()=>setConnection(false));
  }
  setInterval(async()=>{
    if(!serverOnline||(cloudEnabled&&!currentUser)||pendingWrites||slotDrag||pollInFlight)return;
    pollInFlight=true;const revision=localRevision;
    try{const shared=await readSharedState();if(revision===localRevision&&!pendingWrites&&!slotDrag&&JSON.stringify(shared)!==JSON.stringify(state)){state=shared;saveLocal();render();}}
    catch(_){setConnection(false);}
    finally{pollInFlight=false;}
  },4000);
})();
