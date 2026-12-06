import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db, pg } from './database.mjs';
import { balanceOf, holdWithdrawal, settleWithdrawal, settleDeposit, payDues } from '../lib/wallet.js';
import { canReadPost } from '../lib/feed.js';
import { selectMessages } from '../lib/chat.js';
import { readJson } from '../lib/submissions.js';
import { POST as withdraw } from '../app/api/mobile/v1/wallet/withdraw/route.js';
import { POST as gift } from '../app/api/mobile/v1/causes/[id]/route.js';
import { GET as comments, POST as comment } from '../app/api/mobile/v1/posts/[id]/comments/route.js';
import { POST as like } from '../app/api/mobile/v1/posts/[id]/like/route.js';
import { POST as report } from '../app/api/mobile/v1/posts/[id]/report/route.js';
import { GET as chatMedia } from '../app/api/mobile/v1/chats/media/[mid]/route.js';
import { GET as postMedia } from '../app/api/mobile/v1/media/[id]/route.js';
import { GET as storyMedia } from '../app/api/mobile/v1/stories/media/[mid]/route.js';
import { POST as webhook } from '../app/api/payments/monnify/webhook/route.js';
import { POST as verifyPayout } from '../app/api/mobile/v1/wallet/withdraw/verify/route.js';
const sql = db();
process.env.MONNIFY_API_KEY='test'; process.env.MONNIFY_SECRET_KEY='test';
process.env.MONNIFY_CONTRACT_CODE='test'; process.env.MONNIFY_DISBURSEMENT_ACCOUNT='test';
process.env.MONNIFY_PAYOUTS_ENABLED='true';
const token = 'a'.repeat(40);
const [member] = await sql`insert into members(reference,phone,status,data) values ('VM-TEST-1','+2348000000001','verified',${JSON.stringify({name:'Test Member',state:'Lagos',lga:'Ikeja',ward:'Ward A',wardCode:'LAG-001-01'})}::jsonb) returning *`;
const [other] = await sql`insert into members(reference,phone,status,data) values ('VM-TEST-2','+2348000000002','verified',${JSON.stringify({name:'Other Member',state:'Abuja',lga:'Other',wardCode:'OTHER-01'})}::jsonb) returning *`;
await sql`insert into member_sessions(token_hash,member_id,expires_at) values (${createHash('sha256').update(token).digest('hex')},${member.id},now()+interval '1 day')`;
await sql`insert into wallets(member_id,balance_kobo) values (${member.id},10000000)`;
const req=(body, key='operation-key-0001', auth=true)=>new Request('http://localhost/api/test',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key,...(auth?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
const ctx=id=>({params:Promise.resolve({id:String(id),mid:String(id)})});
const amountBody={amount:500,bankCode:'001',accountNumber:'1234567890'};
let transfers=0, mode='SUCCESS', transferResult;
const oldFetch=globalThis.fetch;
globalThis.fetch=async (url, init)=>{
 const u=String(url);
 if(u.endsWith('/auth/login')) return Response.json({requestSuccessful:true,responseBody:{accessToken:'test',expiresIn:3600}});
 if(u.includes('/account/validate')) return Response.json({requestSuccessful:true,responseBody:{accountName:'Test Member'}});
 if(u.includes('/single/summary')) return Response.json({requestSuccessful:true,responseBody:transferResult});
 if(u.endsWith('/disbursements/single')){
  transfers++;
  const body=JSON.parse(init.body); assert.equal(body.destinationAccountName,'Test Member');
  assert.ok(u.includes('/api/v2/'));
  if(mode==='TIMEOUT') throw new Error('Connection reset after provider accepted payout');
  return Response.json({requestSuccessful:true,responseBody:{status:mode}});
 }
 throw new Error('Unexpected external request: '+u);
};
after(async()=>{globalThis.fetch=oldFetch;await pg.close()});

test('withdrawal reversal after success refunds once; late success cannot debit again',async()=>{
 const before=await balanceOf(member.id);
 await holdWithdrawal(member.id,{amountKobo:50000,reference:'reversal-test',detail:{}});
 await settleWithdrawal('reversal-test','success');
 await settleWithdrawal('reversal-test','failed');
 assert.equal(await balanceOf(member.id),before-50000);
 await settleWithdrawal('reversal-test','reversed');
 await settleWithdrawal('reversal-test','reversed');
 await settleWithdrawal('reversal-test','success');
 assert.equal(await balanceOf(member.id),before);
});
test('failed pending withdrawal refunds exactly once',async()=>{
 const before=await balanceOf(member.id);
 await holdWithdrawal(member.id,{amountKobo:50000,reference:'failed-test',detail:{}});
 await settleWithdrawal('failed-test','failed');await settleWithdrawal('failed-test','reversed');
 assert.equal(await balanceOf(member.id),before);
});
test('duplicate reference rolls the second debit back atomically',async()=>{
 const before=await balanceOf(member.id);
 await holdWithdrawal(member.id,{amountKobo:50000,reference:'unique-test',detail:{}});
 await assert.rejects(holdWithdrawal(member.id,{amountKobo:50000,reference:'unique-test',detail:{}}),e=>e.code==='23505');
 assert.equal(await balanceOf(member.id),before-50000);
});
test('unknown bank result stays pending; same-key retry never transfers again',async()=>{
 mode='TIMEOUT'; const before=await balanceOf(member.id);const calls=transfers;
 const a=await (await withdraw(req(amountBody,'timeout-key-0001'))).json();
 const b=await (await withdraw(req(amountBody,'timeout-key-0001'))).json();
 assert.equal(a.status,'pending');assert.equal(b.reference,a.reference);
 assert.equal(transfers,calls+1);assert.equal(await balanceOf(member.id),before-50000);
 transferResult={reference:a.reference,currency:'NGN',amount:500,destinationAccountNumber:'1234567890',destinationBankCode:'001',status:'SUCCESS'};
 const verified=await verifyPayout(req({reference:a.reference}));
 assert.equal((await verified.json()).status,'success');assert.equal(transfers,calls+1);
});
test('same key with different withdrawal parameters is rejected',async()=>{
 const result=await withdraw(req({...amountBody,amount:600},'timeout-key-0001'));
 assert.equal(result.status,409);
});
test('missing idempotency key cannot initiate withdrawal',async()=>{
 const calls=transfers;
 assert.equal((await withdraw(req(amountBody,''))).status,400);assert.equal(transfers,calls);
});
test('successful payout retries reuse one result and one debit',async()=>{
 mode='SUCCESS';const before=await balanceOf(member.id), calls=transfers;
 const a=await (await withdraw(req(amountBody,'success-key-0001'))).json();
 const b=await (await withdraw(req(amountBody,'success-key-0001'))).json();
 assert.equal(a.status,'success');assert.equal(b.reference,a.reference);
 assert.equal(await balanceOf(member.id),before-50000);assert.equal(transfers,calls+1);
});
test('duplicate deposit notifications credit once; late paid status can recover failed checkout',async()=>{
 await sql`insert into wallet_ledger(member_id,kind,amount_kobo,status,reference) values (${member.id},'deposit',50000,'failed','deposit-test')`;
 const before=await balanceOf(member.id);
 await settleDeposit('deposit-test',50000);await settleDeposit('deposit-test',50000);
 assert.equal(await balanceOf(member.id),before+50000);
 await assert.rejects(settleDeposit('deposit-test',-1));
});
test('dues can only debit once per month',async()=>{
 const before=await balanceOf(member.id);const result=await payDues(member);
 assert.equal(result.status,'paid');assert.equal((await payDues(member)).status,'already');
 assert.equal(await balanceOf(member.id),before-200000);
});
let causeId;
test('gift retries do not duplicate gifts or wallet debits',async()=>{
 const [cause]=await sql`insert into causes(title,summary,level,place_key,goal_kobo) values ('Test','Test','national','NG',1000000) returning id`;causeId=cause.id;
 const before=await balanceOf(member.id);
 const a=await gift(req({amount:100},'gift-operation-01'),ctx(cause.id));assert.equal(a.status,200);
 const b=await gift(req({amount:100},'gift-operation-01'),ctx(cause.id));assert.equal(b.status,200);
 assert.equal(await balanceOf(member.id),before-10000);
 assert.equal((await gift(req({amount:200},'gift-operation-01'),ctx(cause.id))).status,409);
});
let localPost, foreignPost;
test('post comments and mutations enforce parent audience and hidden state',async()=>{
 [localPost]=await sql`insert into posts(author_id,body,scope,scope_key) values (${member.id},'local','ward','LAG-001-01') returning id`;
 [foreignPost]=await sql`insert into posts(author_id,body,scope,scope_key) values (${other.id},'private','ward','OTHER-01') returning id`;
 await sql`insert into post_comments(post_id,author_id,body) values (${foreignPost.id},${other.id},'private comment')`;
 assert.equal(await canReadPost(member,localPost.id),true);assert.equal(await canReadPost(member,foreignPost.id),false);
 for(const handler of [comments,comment,like,report]) assert.equal((await handler(req({body:'hello'}),ctx(foreignPost.id))).status,404);
 assert.equal((await comments(req({}),ctx(localPost.id))).status,200);
 await sql`update posts set hidden_at=now() where id=${localPost.id}`;
 assert.equal((await comments(req({}),ctx(localPost.id))).status,404);
});
test('chat media requires authentication and owning-thread authorization',async()=>{
 const [thread]=await sql`insert into chat_threads(kind,level,place_key) values ('community','ward','LAG-001-01') returning id`;
 const [message]=await sql`insert into chat_messages(thread_id,sender_id,body) values (${thread.id},${member.id},'photo') returning id`;
 const [media]=await sql`insert into chat_media(message_id,position,mime,data) values (${message.id},0,'image/png','aGVsbG8=') returning id`;
 assert.equal((await chatMedia(req({},'',false),ctx(media.id))).status,401);
 const ok=await chatMedia(req({}),ctx(media.id));assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'private, no-store');
 await sql`update chat_threads set place_key='OTHER-01' where id=${thread.id}`;
 assert.equal((await chatMedia(req({}),ctx(media.id))).status,404);
});
test('post and story media reject unauthenticated requests',async()=>{
 assert.equal((await postMedia(req({},'',false),ctx('00000000-0000-0000-0000-000000000000'))).status,401);
 assert.equal((await storyMedia(req({},'',false),ctx('00000000-0000-0000-0000-000000000000'))).status,401);
});
test('forward message pages contain every message in a backlog; exact-id lookup returns own send',async()=>{
 const [thread]=await sql`insert into chat_threads(kind,level,place_key) values ('community','ward','PAGING') returning id`;
 const rows=await sql`insert into chat_messages(thread_id,sender_id,body) select ${thread.id},${member.id},'message' from generate_series(1,150) returning id`;
 const first=await selectMessages(thread.id,{afterId:String(Number(rows[0].id)-1),limit:100});
 const second=await selectMessages(thread.id,{afterId:String(first.at(-1).id),limit:100});
 assert.deepEqual([...first,...second].map(r=>r.id),rows.map(r=>r.id));
 const exact=await selectMessages(thread.id,{messageId:rows[0].id,limit:1});assert.equal(exact[0].id,rows[0].id);
});
test('JSON limits count bytes and reject chunked oversized input',async()=>{
 const body=JSON.stringify({x:'é'.repeat(50)});
 const request=new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'},body});
 assert.equal(await readJson(request,80),null);
 const valid=await readJson(req({hello:'world'}),100);assert.deepEqual(valid,{hello:'world'});
});
test('unsigned payment webhook is rejected before database writes',async()=>{
 const response=await webhook(req({eventType:'SUCCESSFUL_DISBURSEMENT',eventData:{reference:'unique-test'}}));assert.equal(response.status,401);
});

test('simultaneous same-key payout requests produce one provider submission',async()=>{
 mode='SUCCESS';const before=await balanceOf(member.id), calls=transfers;
 const responses=await Promise.all([withdraw(req(amountBody,'parallel-key-0001')),withdraw(req(amountBody,'parallel-key-0001'))]);
 assert.ok(responses.every(r=>r.status===200));
 assert.equal(transfers,calls+1);assert.equal(await balanceOf(member.id),before-50000);
});
test('signed reversal webhook restores funds once and ignores duplicate delivery',async()=>{
 const {createHmac}=await import('node:crypto');
 const before=await balanceOf(member.id);
 await holdWithdrawal(member.id,{amountKobo:50000,reference:'webhook-reversal',detail:{}});
 await settleWithdrawal('webhook-reversal','success');
 const raw=JSON.stringify({eventType:'REVERSED_DISBURSEMENT',eventData:{reference:'webhook-reversal'}});
 const signed=()=>new Request('http://localhost',{method:'POST',headers:{'monnify-signature':createHmac('sha512','test').update(raw).digest('hex')},body:raw});
 assert.equal((await webhook(signed())).status,200);assert.equal((await webhook(signed())).status,200);
 assert.equal(await balanceOf(member.id),before);
});
test('reconciliation refuses mismatched provider amount without changing balance',async()=>{
 const {reconcilePayout}=await import('../lib/payout-reconciliation.js');
 const row={reference:'mismatch',amount_kobo:-50000,detail:{accountNumber:'1234567890',bankCode:'001'}};
 transferResult={reference:'mismatch',currency:'NGN',amount:999,destinationAccountNumber:'1234567890',destinationBankCode:'001',status:'SUCCESS'};
 await assert.rejects(reconcilePayout(row),/do not match/);
});
test('OTP resend cannot reset a consumed challenge and parallel resends claim once',async()=>{
 const {resendChallenge}=await import('../lib/member-auth.js');
 process.env.REVIEW_PHONE='+2348000000001';process.env.REVIEW_CODE='123456';
 const [c]=await sql`insert into otp_challenges(purpose,phone,code_hash,expires_at,sent_at) values ('signin',${process.env.REVIEW_PHONE},'pending',now()+interval '10 minutes',now()-interval '2 minutes') returning id`;
 const results=await Promise.all([resendChallenge(c.id),resendChallenge(c.id)]);
 assert.equal(results.filter(r=>r.ok).length,1);
 await sql`update otp_challenges set consumed_at=now(),sent_at=now()-interval '2 minutes' where id=${c.id}`;
 assert.equal((await resendChallenge(c.id)).ok,false);
});
