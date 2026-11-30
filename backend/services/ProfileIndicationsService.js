const db=require('../config/database');
const {createError}=require('../middleware/errorHandler');
const {createEmailService}=require('./EmailService');
const {buildRegistrationScheduleEmail}=require('./RegistrationScheduleEmailTemplate');
const ReceiptService=require('./ReceiptService');

class RegistrationIndicationsService {
  static async send(studentId,enrollmentId,actor,options={profile:true}) {
    const valid=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id||''));
    if(!valid(studentId)||!valid(enrollmentId)) throw createError(422,'Estudiante o matrícula no válidos');
    const result=await db.query(`SELECT s.id,s.email,s.registration_type,TRIM(CONCAT(s.first_name,' ',s.last_name)) AS "studentName",
      e.id enrollment_id,c.name AS "courseName",b.name AS "branchName"
      FROM students s JOIN enrollments e ON e.student_id=s.id JOIN courses c ON c.id=e.course_id JOIN branches b ON b.id=e.branch_id
      WHERE s.id=$1 AND e.id=$2 AND ($4::boolean OR (s.created_by=$3 AND s.created_at>NOW()-INTERVAL '1 hour'))
      AND s.registration_type='REGULAR' AND s.status<>'inhabilitado'`,[studentId,enrollmentId,actor.id,options.profile===true]);
    const student=result.rows[0];
    if(!student) throw createError(404,'Registro reciente no disponible para este usuario');
    if(!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(String(student.email||'').trim())) throw createError(422,'El estudiante no tiene un correo válido');
    const schedule=await ReceiptService.getSchedule(enrollmentId);
    if(!schedule.practices?.length) throw createError(422,'Todavía no hay horarios prácticos asignados');
    const claim=await db.query(`INSERT INTO registration_indications_email(enrollment_id,student_id,requested_by,status)
      VALUES($1,$2,$3,'PROCESSING') ON CONFLICT(enrollment_id) DO UPDATE
      SET status='PROCESSING',requested_by=EXCLUDED.requested_by,created_at=NOW(),completed_at=NULL
      WHERE $4::boolean AND registration_indications_email.status IN ('SENT','FAILED')
        AND registration_indications_email.created_at<NOW()-INTERVAL '5 minutes'
      RETURNING enrollment_id`,[enrollmentId,studentId,actor.id,options.profile===true]);
    if(!claim.rows.length) {
      const existing=(await db.query('SELECT status FROM registration_indications_email WHERE enrollment_id=$1',[enrollmentId])).rows[0];
      if(existing?.status==='SENT' && !options.profile) return {alreadySent:true};
      throw createError(409,'El correo está en proceso, requiere revisión o debes esperar 5 minutos desde la última solicitud');
    }
    let attempted=false;
    try {
      if(options.profile) await this.audit(studentId,enrollmentId,actor,student.email.trim(),'PROCESSING');
      const message=buildRegistrationScheduleEmail(student,schedule);
      const mail=createEmailService();
      try {attempted=true;await mail.sendSchedule(student.email.trim(),message);} finally {mail.close();}
      await db.query("UPDATE registration_indications_email SET status='SENT',completed_at=NOW() WHERE enrollment_id=$1",[enrollmentId]);
      if(options.profile) await this.audit(studentId,enrollmentId,actor,student.email.trim(),'SENT');
      return {alreadySent:false};
    } catch(error) {
      await db.query("UPDATE registration_indications_email SET status=$2,completed_at=NOW() WHERE enrollment_id=$1",[enrollmentId,attempted?'UNKNOWN':'FAILED']);
      if(options.profile) await this.audit(studentId,enrollmentId,actor,student.email.trim(),attempted?'UNKNOWN':'FAILED');
      throw createError(503,'No se pudo confirmar el envío; revisa su estado antes de intentar nuevamente');
    }
  }
  static audit(studentId,enrollmentId,actor,recipient,status) {
    return require('./AuditService').log({userId:actor.id,role:actor.role,action:'STUDENT_EMAIL',module:'ESTUDIANTES',
      entityType:'STUDENT',entityId:studentId,description:'Envío de horarios e indicaciones desde Credenciales',
      metadata:{enrollmentId,recipient,status}});
  }
}
module.exports=RegistrationIndicationsService;
