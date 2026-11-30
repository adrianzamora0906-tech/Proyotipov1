function buildVerificationEmail({purpose,code,previous=false}) {
  if (!['email','password','login'].includes(purpose) || !/^[A-Z0-9]{6}$/.test(String(code || '')) || (previous && purpose!=='email')) {
    throw new Error('Datos de verificacion de correo invalidos');
  }
  const title=previous?'Autoriza el cambio de correo':purpose==='login'?'Confirma tu inicio de sesion':purpose==='email'?'Verifica tu correo':'Confirma el cambio de clave';
  const description=previous
    ? 'Recibimos una solicitud para reemplazar el correo de seguridad de tu cuenta. Usa este codigo para autorizar el cambio desde tu correo actual.'
    : purpose==='login'
      ? 'Recibimos un intento de acceso a tu cuenta. Ingresa este codigo en SportmancarERP para confirmar tu identidad e iniciar sesion.'
    : purpose==='email'
      ? 'Ingresa este codigo en SportmancarERP para confirmar tu correo y continuar con la actualizacion de tu cuenta.'
      : 'Recibimos una solicitud para cambiar tu contrasena. Ingresa este codigo en SportmancarERP para continuar.';
  const subject=`SportmancarERP - ${title}`;
  const warning=purpose==='login'?'Si no intentaste iniciar sesion, no compartas el codigo, cambia tu contrasena y contacta al administrador.':'Si no solicitaste este cambio, no ingreses el codigo y contacta al administrador.';
  const text=`SPORTMANCAR\n${title}\n\n${description}\n\nTu codigo: ${code}\n\nValido por 5 minutos y para una sola operacion.\nNo compartas este codigo ni tu contrasena.\n${warning}\n\nEste es un mensaje automatico de SportmancarERP.`;
  const html=`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#182230;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${title} en SportmancarERP. Tu codigo vence en 5 minutos.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f5f9;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e3e7ef;border-radius:8px;overflow:hidden;">
<tr><td style="padding:26px 28px;background:#25236c;border-bottom:4px solid #f2bd24;">
<p style="margin:0;color:#ffffff;font-size:25px;font-weight:800;line-height:1.2;">Sportmancar</p>
<p style="margin:7px 0 0;color:#e3e4fa;font-size:12px;line-height:1.5;">ESCUELA DE CONDUCCION</p></td></tr>
<tr><td style="padding:30px 28px;">
<h1 style="margin:0 0 14px;color:#182230;font-size:24px;line-height:1.3;font-weight:700;">${title}</h1>
<p style="margin:0 0 24px;color:#596579;font-size:15px;line-height:1.7;">${description}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:22px 12px;background:#f1f3ff;border:1px solid #dce0fa;border-radius:6px;">
<p style="margin:0 0 10px;color:#525d78;font-size:12px;line-height:1.5;">TU CODIGO DE VERIFICACION</p>
<p style="margin:0;color:#25236c;font-family:Consolas,Monaco,monospace;font-size:34px;font-weight:700;line-height:1.3;letter-spacing:0;white-space:nowrap;">${code}</p>
<p style="margin:12px 0 0;color:#336c59;font-size:13px;line-height:1.5;">Vence en 5 minutos</p></td></tr></table>
<p style="margin:22px 0 8px;color:#344054;font-size:14px;font-weight:700;line-height:1.6;">No compartas este codigo ni tu contrasena.</p>
<p style="margin:0;color:#667085;font-size:13px;line-height:1.7;">${warning}</p>
</td></tr>
<tr><td style="padding:20px 28px;border-top:1px solid #eaecf0;background:#fafbfc;">
<p style="margin:0;color:#475467;font-size:12px;font-weight:700;line-height:1.6;">SportmancarERP &middot; Seguridad de tu cuenta</p>
<p style="margin:5px 0 0;color:#798294;font-size:12px;line-height:1.6;">Mensaje automatico. El codigo es valido para una sola operacion.</p>
</td></tr></table></td></tr></table></body></html>`;
  return {subject,text,html};
}
module.exports={buildVerificationEmail};
