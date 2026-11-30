const nodemailer = require('nodemailer');
const {buildVerificationEmail}=require('./VerificationEmailTemplate');

function createEmailService(env = process.env, createTransport = nodemailer.createTransport) {
  for (const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','SMTP_FROM']) {
    if (!env[key]?.trim()) throw new Error(`Falta configurar ${key}`);
  }
  if (env.SMTP_HOST !== 'smtp.gmail.com' || env.SMTP_PORT !== '465' || env.SMTP_SECURE !== 'true') {
    throw new Error('El correo Google requiere smtp.gmail.com:465 con SMTP_SECURE=true');
  }
  const email = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
  if (!email.test(env.SMTP_USER) || /[\r\n]/.test(env.SMTP_FROM)) throw new Error('Configuracion de correo invalida');
  const senderAddress = env.SMTP_FROM.match(/<([^<>]+)>$/)?.[1] || env.SMTP_FROM;
  if (senderAddress.toLowerCase() !== env.SMTP_USER.toLowerCase()) throw new Error('SMTP_FROM debe corresponder a SMTP_USER');
  const transport = createTransport({
    host:env.SMTP_HOST,port:465,secure:true,
    auth:{user:env.SMTP_USER,pass:env.SMTP_PASS},
    tls:{minVersion:'TLSv1.2',rejectUnauthorized:true,servername:'smtp.gmail.com'},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,
    logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true,
  });
  const send=async(to,subject,text,html,attachments)=>{
      if (!email.test(to) || /[\r\n]/.test(subject) || typeof text !== 'string') throw new Error('Mensaje de correo invalido');
      const result = await transport.sendMail({from:env.SMTP_FROM,to,subject,text,...(html?{html}:{}),
        ...(attachments?{attachments}:{}),
        disableFileAccess:true,disableUrlAccess:true});
      if (!result.accepted?.length || result.rejected?.length) throw new Error('El servidor de correo no acepto el destinatario');
      return {accepted:true};
    };
  return {
    verify:()=>transport.verify(),
    sendText:(to,subject,text)=>send(to,subject,text),
    sendSchedule(to,message) { return send(to,message.subject,message.text,message.html); },
    sendReceipt(to,message,pdf) {
      if (!Buffer.isBuffer(pdf) || !pdf.subarray(0,5).equals(Buffer.from('%PDF-'))) throw new Error('Comprobante PDF invalido');
      return send(to,message.subject,message.text,message.html,[{filename:'comprobante.pdf',content:pdf,contentType:'application/pdf'}]);
    },
    sendVerification(to,data) {
      const message=buildVerificationEmail(data);
      return send(to,message.subject,message.text,message.html);
    },
    close:()=>transport.close(),
  };
}

module.exports = {createEmailService};
