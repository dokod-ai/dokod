#!/usr/bin/env node
import { createServer } from "node:net";
import { existsSync, readFileSync, appendFileSync, rmSync } from "node:fs";
const log = entry => process.env.TUNNEL_TEST_LOG && appendFileSync(process.env.TUNNEL_TEST_LOG, JSON.stringify({...entry,pid:process.pid})+'\n');
process.on('SIGTERM',()=>process.exit(0));
process.on('exit',()=>log({event:'exit'}));
process.stdin.on('end',()=>process.exit(0));
function control(input, output) {
  let pending=Buffer.alloc(0);
  const services=new Set();
  input.on('close',()=>{for(const service of services) log({event:'withdraw',service})});
  input.on('data',b=>{
    pending=Buffer.concat([pending,b]);
    while(pending.length>=4 && pending.length>=4+pending.readUInt32BE(0)) {
      const size=pending.readUInt32BE(0), v=JSON.parse(pending.subarray(4,size+4)); pending=pending.subarray(size+4);
      log({event:v.op??'start',service:v.service,addresses:v.addresses,jwks:v.jwks??v.endpoint?.jwks});
      if(v.op==='declare') services.add(v.service);
      if(v.op==='remove') services.delete(v.service);
      function send(message) {
        const raw=Buffer.from(JSON.stringify(message)), h=Buffer.alloc(4);
        h.writeUInt32BE(raw.length);output.write(h);output.write(raw);
      }
      function reply(code='ok'){
        const file=process.env.TUNNEL_TEST_LOG+'.addresses';
        const addresses=code==='ok' && ['online','address'].includes(v.op)
          ? (existsSync(file)?JSON.parse(readFileSync(file,'utf8')):['127.0.0.1:43000']) : undefined;
        send({type:'reply',code,addresses});
      }
      if(!v.op){
        if(readFileSync(v.key_file).length!==32){ console.error('Invalid Owner key'); process.exit(1); }
        rmSync(v.endpoint.socket,{force:true});
        createServer(conn=>control(conn,conn)).listen(v.endpoint.socket,()=>reply());
      } else if(v.op==='online' && existsSync(process.env.TUNNEL_TEST_LOG+'.offline'))reply('relay_unavailable');
      else {
        const events=process.env.TUNNEL_TEST_LOG+'.events';
        if(v.op==='online' && existsSync(events)){
          for(const event of JSON.parse(readFileSync(events,'utf8'))) send(event);
        }
        reply();
      }
    }
  });
}
control(process.stdin,process.stdout);
