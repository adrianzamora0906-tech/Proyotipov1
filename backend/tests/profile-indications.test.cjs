const test=require('node:test');
const assert=require('node:assert/strict');
const dbPath=require.resolve('../config/database');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:async()=>{throw Error('Unexpected database access');},pool:{end:async()=>{}}}};
const db=require('../config/database');
const receipts=require('../services/ReceiptService');
const service=require('../services/ProfileIndicationsService');
const student='11111111-1111-4111-8111-111111111111';
const enrollment='22222222-2222-4222-8222-222222222222';
const originalQuery=db.query,originalSchedule=receipts.getSchedule;
test.afterEach(()=>{db.query=originalQuery;receipts.getSchedule=originalSchedule;});
test.after(()=>db.pool.end());
test('perfil no envía cuando la reclamación atómica bloquea reenvío',async()=>{
  const queries=[];
  receipts.getSchedule=async()=>({practices:[{}]});
  db.query=async(sql,params)=>{
    queries.push(sql);
    if(sql.includes('FROM students s JOIN enrollments')) {
      assert.equal(params[3],true);
      return {rows:[{email:'student@example.com'}]};
    }
    if(sql.includes('INSERT INTO registration_indications_email')) {
      assert.match(sql,/status IN \('SENT','FAILED'\)/);
      assert.match(sql,/INTERVAL '5 minutes'/);
      assert.equal(params[3],true);
      return {rows:[]};
    }
    if(sql.includes('SELECT status'))return {rows:[{status:'UNKNOWN'}]};
    throw Error('Consulta inesperada');
  };
  await assert.rejects(()=>service.send(student,enrollment,{id:student},{profile:true}),/revisión/);
  assert.equal(queries.some(sql=>sql.includes('transfer_payment_verifications')),false);
});
test('perfil exige horarios antes de reclamar o enviar correo',async()=>{
  receipts.getSchedule=async()=>({practices:[]});
  db.query=async(sql)=>{
    assert.match(sql,/FROM students s JOIN enrollments/);
    return {rows:[{email:'student@example.com'}]};
  };
  await assert.rejects(()=>service.send(student,enrollment,{id:student},{profile:true}),/horarios/);
});
