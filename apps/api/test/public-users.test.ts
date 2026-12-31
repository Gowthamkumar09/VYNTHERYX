import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
const emptyProviders={groqApiKey:'',groqBaseUrl:'https://api.groq.com/openai/v1',groqModel:'x',geminiApiKey:'',openaiApiKey:'',openaiBaseUrl:'https://api.openai.com/v1',anthropicApiKey:'',ollamaBaseUrl:'http://127.0.0.1:11434'};
const cookie=(r:any)=>String(r.headers['set-cookie']).split(';')[0];
describe('public login + guided onboarding',()=>{
 it('guest/account isolated, quotas, no operator access',async()=>{
  const {app}=await buildApp({configOverrides:{dbPath:':memory:',apiToken:'operator-secret',envProviders:emptyProviders},masterKeyBuffer:crypto.randomBytes(32),disableScheduler:true});
  const guide=await app.inject({method:'GET',url:'/api/v1/public/guide'});assert.equal(guide.statusCode,200);assert.match(JSON.stringify(guide.json()),/Issue Scout/);
  assert.equal((await app.inject({method:'POST',url:'/api/v1/public/guest',payload:{}})).statusCode,403); // CSRF header
  const g=await app.inject({method:'POST',url:'/api/v1/public/guest',headers:{'x-vyntheryx-public':'1'},payload:{}});assert.equal(g.statusCode,200);const gc=cookie(g);
  assert.match(String(g.headers['set-cookie']),/HttpOnly/);assert.match(String(g.headers['set-cookie']),/SameSite=Strict/);
  const create=(c:string,title:string)=>app.inject({method:'POST',url:'/api/v1/public/missions',headers:{cookie:c,'x-vyntheryx-public':'1'},payload:{title,goal:'Build validation with tests and evidence'}});
  assert.equal((await create(gc,'Guest mission')).statusCode,201);
  assert.equal((await app.inject({method:'GET',url:'/api/v1/providers',headers:{cookie:gc}})).statusCode,401);
  assert.equal((await app.inject({method:'POST',url:'/api/v1/advanced/scout/run',headers:{cookie:gc,'x-vyntheryx-public':'1'},payload:{}})).statusCode,401);
  const reg=await app.inject({method:'POST',url:'/api/v1/public/register',headers:{'x-vyntheryx-public':'1'},payload:{email:'User@Example.com',name:'User',password:'long-password-123'}});assert.equal(reg.statusCode,201);const uc=cookie(reg);
  const mine=await app.inject({method:'GET',url:'/api/v1/public/missions',headers:{cookie:uc}});assert.equal(mine.json().missions.length,0);
  assert.equal((await app.inject({method:'POST',url:'/api/v1/public/login',headers:{'x-vyntheryx-public':'1'},payload:{email:'user@example.com',password:'wrong-password'}})).statusCode,401);
  assert.equal((await app.inject({method:'POST',url:'/api/v1/public/login',headers:{'x-vyntheryx-public':'1'},payload:{email:'user@example.com',password:'long-password-123'}})).statusCode,200);
  // Guest quota includes IP abuse count: already 1, next 2 pass, 4th blocked.
  assert.equal((await create(gc,'Guest two')).statusCode,201);
  assert.equal((await create(gc,'Guest three')).statusCode,201);
  assert.equal((await create(gc,'Guest four')).statusCode,429);
  const tampered=gc.slice(0,-2)+'xx';
  assert.equal((await app.inject({method:'GET',url:'/api/v1/public/me',headers:{cookie:tampered}})).statusCode,401);
  await app.close();
 });
});
