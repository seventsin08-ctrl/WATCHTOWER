const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');

const root = __dirname;
const port = Number(process.env.PORT || 3000);
const rooms = new Map();
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml' };
const httpServer = http.createServer((req,res) => {
  if (req.url === '/health') { res.writeHead(200,{'content-type':'application/json'}); res.end('{"ok":true}'); return; }
  const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = path.resolve(root, `.${requested}`);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file,(err,data) => {
    if (err) { res.writeHead(404,{'content-type':'text/plain'}); res.end('Not found'); return; }
    res.writeHead(200,{'content-type':types[path.extname(file)] || 'application/octet-stream','cache-control':'no-cache','x-content-type-options':'nosniff'}); res.end(data);
  });
});
const wss = new WebSocketServer({ server:httpServer, path:'/signal', maxPayload:256*1024 });
const roomKey = (name,password) => `${name.trim().toLocaleLowerCase()}\u0000${password}`;
const send = (ws,data) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
const broadcast = (room,data,except) => room.members.forEach((member,ws) => { if(ws!==except) send(ws,data); });
const publicMembers = room => [...room.members].map(([ws,m]) => ({id:m.id,name:m.name,isHost:m.isHost,mic:m.mic,camera:m.camera}));
function remove(ws) {
  const room=ws.room; if(!room) return;
  const member=room.members.get(ws); room.members.delete(ws); ws.room=null;
  if(member?.isHost) {
    room.hostConnected=false;
    broadcast(room,{type:'host-reconnecting',id:member?.id,message:'The host connection was interrupted. Waiting for them to reconnect.'});
    clearTimeout(room.hostTimer);
    room.hostTimer=setTimeout(()=>endRoom(room,'The host did not reconnect. This room has closed.'),45000);
    return;
  }
  broadcast(room,{type:'member-left',id:member?.id,members:publicMembers(room)});
  if(room.members.size===0) { clearTimeout(room.hostTimer); rooms.delete(room.key); }
}
function endRoom(room,message) {
  if(rooms.get(room.key)!==room) return;
  clearTimeout(room.hostTimer);
  broadcast(room,{type:'room-ended',message});
  for(const peer of room.members.keys()) { peer.room=null; peer.close(1000,'Room ended'); }
  rooms.delete(room.key);
}
const heartbeat=setInterval(()=>{
  for(const ws of wss.clients){
    if(ws.isAlive===false){ws.terminate();continue;}
    ws.isAlive=false;ws.ping();
  }
},25000);
heartbeat.unref();
wss.on('connection',ws=>{
  ws.isAlive=true;
  ws.on('pong',()=>{ws.isAlive=true;});
  ws.on('message',raw=>{
    let message; try { message=JSON.parse(raw.toString()); } catch { send(ws,{type:'error',message:'That message could not be read.'}); return; }
    if(!message || typeof message.type!=='string') return;
    if(message.type==='enter') {
      if(ws.room) return;
      const name=String(message.name||'').trim().slice(0,32), meeting=String(message.meeting||'').trim().slice(0,48), password=String(message.password||'');
      if(!name || !meeting || !/^\d{5}$/.test(password)) { send(ws,{type:'error',message:'Enter a name, meeting name, and a 5-digit password.'}); return; }
      const key=roomKey(meeting,password); let room=rooms.get(key);
      if(message.mode==='create') {
        if(room && (room.hostConnected || room.host!==name)) { send(ws,{type:'error',message:'That room is already running. Choose another password or join it.'}); return; }
        if(room) clearTimeout(room.hostTimer);
        else { room={key,name:meeting,password,host:name,hostConnected:false,members:new Map(),chat:[],tasks:[],notes:''}; rooms.set(key,room); }
      } else {
        if(!room || room.password!==password) { send(ws,{type:'error',message:'We couldn’t find that room. Check its name and password, and make sure the host is online.'}); return; }
        if(room.members.size>=12) { send(ws,{type:'error',message:'This room has reached its 12-person limit.'}); return; }
      }
      const isHost=message.mode==='create'; const member={id:crypto.randomUUID(),name,isHost,mic:false,camera:false};
      if(isHost) room.hostConnected=true;
      ws.room=room; ws.member=member; room.members.set(ws,member);
      send(ws,{type:'entered',room:{name:room.name,host:room.host},selfId:member.id,members:publicMembers(room),chat:room.chat,tasks:room.tasks,notes:room.notes});
      if(isHost) broadcast(room,{type:'host-reconnected',member},ws);
      else broadcast(room,{type:'member-joined',member},ws);
      return;
    }
    const room=ws.room, member=ws.member; if(!room || !member) return;
    if(message.type==='leave') {
      if(member.isHost) endRoom(room,'The host ended this room.');
      else { ws.room=null; room.members.delete(ws); broadcast(room,{type:'member-left',id:member.id,members:publicMembers(room)}); if(room.members.size===0&&!room.hostConnected){clearTimeout(room.hostTimer);rooms.delete(room.key);} }
      ws.close(1000,'Left room'); return;
    }
    if(message.type==='signal') {
      const target=[...room.members].find(([,m])=>m.id===message.to);
      if(target) send(target[0],{type:'signal',from:member.id,signal:message.signal}); return;
    }
    if(message.type==='chat') {
      const text=String(message.text||'').trim().slice(0,500); if(!text) return;
      const item={id:crypto.randomUUID(),name:member.name,text,time:new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}),color:member.isHost?'#294638':'#35426b'};
      room.chat.push(item); room.chat=room.chat.slice(-200); broadcast(room,{type:'chat',item}); return;
    }
    if(message.type==='notes') { room.notes=String(message.notes||'').slice(0,20000); broadcast(room,{type:'notes',notes:room.notes},ws); return; }
    if(message.type==='tasks') { room.tasks=Array.isArray(message.tasks)?message.tasks.slice(0,50).map(t=>({text:String(t.text||'').slice(0,100),done:!!t.done,id:String(t.id||crypto.randomUUID())})):room.tasks; broadcast(room,{type:'tasks',tasks:room.tasks}); return; }
    if(message.type==='media-state') { member.mic=!!message.mic; member.camera=!!message.camera; broadcast(room,{type:'members',members:publicMembers(room)}); }
  });
  ws.on('close',()=>remove(ws)); ws.on('error',()=>remove(ws));
});
httpServer.listen(port,'0.0.0.0',()=>console.log(`Gather is ready on http://0.0.0.0:${port}`));
