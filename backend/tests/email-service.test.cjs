const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createEmailService}=require('../services/EmailService');
const env={SMTP_HOST:'smtp.gmail.com',SMTP_PORT:'465',SMTP_SECURE:'true',SMTP_USER:'test@example.com',SMTP_PASS:'test-only',SMTP_FROM:'ERP <test@example.com>'};
test('mail enforces TLS certificate validation and no debug output',async()=>{
  let sent;
  const service=createEmailService(env,options=>{
    assert.equal(options.secure,true);assert.equal(options.tls.rejectUnauthorized,true);
    assert.equal(options.tls.minVersion,'TLSv1.2');assert.equal(options.debug,false);
    assert.equal(options.disableFileAccess,true);assert.equal(options.disableUrlAccess,true);
    return {verify:async()=>true,sendMail:async message=>{sent=message;return {accepted:['test@example.com'],rejected:[]};},close(){}};
  });
  await service.verify();assert.deepEqual(await service.sendText('test@example.com','Prueba','Texto'),{accepted:true});
  assert.equal(sent.text,'Texto');assert.equal(sent.disableUrlAccess,true);
});
test('missing settings, insecure transport and forged sender rejected',()=>{
  for(const patch of [{SMTP_PASS:''},{SMTP_SECURE:'false'},{SMTP_PORT:'25'},{SMTP_HOST:'attacker.example.com'},{SMTP_FROM:'other@example.com'},{SMTP_FROM:'ERP\r\nBcc: other@example.com'}]) {
    assert.throws(()=>createEmailService({...env,...patch},()=>{throw new Error('must not connect');}));
  }
});
test('header injection and rejected recipient do not succeed',async()=>{
  const service=createEmailService(env,()=>({sendMail:async()=>({accepted:[],rejected:['test@example.com']}),close(){}}));
  await assert.rejects(service.sendText('test@example.com\r\nBcc: other@example.com','Test','text'));
  await assert.rejects(service.sendText('test@example.com','Test\r\nBcc: other@example.com','text'));
  await assert.rejects(service.sendText('test@example.com','Test','text'));
});

test('comprobante se adjunta como PDF y no admite rutas de archivos',async()=>{
  let sent;
  const service=createEmailService(env,()=>({sendMail:async m=>{sent=m;return {accepted:['student@example.com'],rejected:[]};},close(){}}));
  await service.sendReceipt('student@example.com',{subject:'Comprobante',text:'Texto',html:'<p>Texto</p>'},Buffer.from('%PDF-example'));
  assert.equal(sent.attachments[0].contentType,'application/pdf');
  assert.equal(sent.disableFileAccess,true);
  assert.throws(()=>service.sendReceipt('student@example.com',{subject:'X',text:'X'},Buffer.from('not pdf')));
});

test('verification email sends matching HTML and plain text for each purpose',async()=>{
  const sent=[];
  const service=createEmailService(env,()=>({sendMail:async message=>{sent.push(message);return {accepted:['test@example.com'],rejected:[]};},close(){}}));
  for(const data of [{purpose:'email',code:'ABC234'},{purpose:'password',code:'DEF567'},{purpose:'email',code:'GHJ789',previous:true},{purpose:'login',code:'JKL234'}]){
    await service.sendVerification('test@example.com',data);
    const message=sent.at(-1);
    assert(message.html.includes(data.code));assert(message.text.includes(data.code));
    assert(message.html.includes('5 minutos'));assert(message.text.includes('5 minutos'));
    assert(message.html.includes('Sportmancar'));assert(message.text.includes('SportmancarERP'));
    assert.equal(message.disableFileAccess,true);assert.equal(message.disableUrlAccess,true);
    assert.equal(message.html.includes('<script'),false);
    assert.match(message.subject,data.previous?/Autoriza/:data.purpose==='email'?/Verifica/:/Confirma/);
    if(data.purpose==='login') {
      assert.match(message.subject,/inicio de sesion/);
      assert.match(message.html,/Si no intentaste iniciar sesion/);
      assert.match(message.text,/Si no intentaste iniciar sesion/);
    }
  }
  const count=sent.length;
  assert.throws(()=>service.sendVerification('test@example.com',{purpose:'email',code:'<img>'}));
  assert.throws(()=>service.sendVerification('test@example.com',{purpose:'unknown',code:'ABC234'}));
  assert.equal(sent.length,count);
});
