const test=require('node:test');
const assert=require('node:assert/strict');
const {buildRegistrationScheduleEmail}=require('../services/RegistrationScheduleEmailTemplate');
const {createEmailService}=require('../services/EmailService');
test('correo de horarios incluye datos sin pago, instructor ni comprobante',()=>{
 const message=buildRegistrationScheduleEmail({studentName:'Ana <Test>',courseName:'Automóvil',branchName:'Manta'}, {practices:[{date:'2026-11-23',start_time:'14:00',end_time:'15:40'}],theory:{modality:'virtual'}});
 assert.match(message.text,/23\/11\/2026.*14:00.*15:40/);assert.match(message.text,/viernes a las 9:00 p\. m\./i);
 assert.match(message.html,/Ana &lt;Test&gt;/);assert.doesNotMatch(message.text,/comprobante|pago|instructor/i);
});
test('envío de horarios no adjunta archivos',async()=>{
 let sent;const env={SMTP_HOST:'smtp.gmail.com',SMTP_PORT:'465',SMTP_SECURE:'true',SMTP_USER:'sender@example.com',SMTP_PASS:'test',SMTP_FROM:'sender@example.com'};
 const mail=createEmailService(env,()=>({sendMail:async m=>{sent=m;return {accepted:['recipient@example.com'],rejected:[]}},close(){}}));
 await mail.sendSchedule('recipient@example.com',buildRegistrationScheduleEmail({studentName:'Ana'}));assert.equal(sent.attachments,undefined);assert.match(sent.html,/Tus clases prácticas/);
});
