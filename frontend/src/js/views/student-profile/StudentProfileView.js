import { apiClient } from '../../core/api/ApiClient.js';
import { subscribeStudentChanges, affectedStudentSections } from '../../core/realtime/StudentChanges.js';
import { readStudentCached, clearStudentReadCache } from '../../core/realtime/StudentReadCache.js';
/**
 * Student Profile View
 * Expediente del estudiante con pestañas
 */

import Component from '../../components/Component.js';
import { renderQrDataUrl } from '../../lib/qrcodeRealLocal.js';
import { subscribeRealtime } from '../../core/realtime/RealtimeClient.js';
import SidebarLayout from '../../layouts/SidebarLayout.js';
import StudentService from '../../services/StudentService.js';
import ApiService from '../../core/api/apiService.js';
import PaymentService from '../../services/PaymentService.js?v=voucher-pago-20260824';
import ScheduleService from '../../services/ScheduleService.js';
import NotificationService from '../../services/NotificationService.js';
import DateHelper from '../../helpers/DateHelper.js';
import StringHelper from '../../helpers/StringHelper.js';
import { authService } from '../../core/auth/AuthService.js';
import { openScannerDeviceDialog } from '../../components/ScannerDeviceDialog.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

class StudentProfileView extends Component {
  renderEnrollmentCourses(enrollments = []) {
    if (enrollments.length < 2) return '';
    const dateLabel = value => value
      ? DateHelper.format(`${String(value).slice(0, 10)}T12:00:00`, 'DD/MM/YYYY')
      : 'Sin fecha asignada';
    return `<div class="card">
      <div class="card-header"><h3 class="card-title">Cursos del estudiante</h3></div>
      <div class="card-body additional-practices-list">
        ${enrollments.map(enrollment => `<article class="additional-practice-profile-item">
          <div class="additional-practice-profile-heading"><strong>${escapeHtml(enrollment.course_name || 'Curso sin identificar')}</strong><span class="badge badge-info">${escapeHtml(enrollment.status || 'Sin estado')}</span></div>
          <div class="info-grid">
            <div class="info-item"><span class="info-label">Instructor</span><span class="info-value">${escapeHtml(enrollment.instructor_name || 'Sin instructor asignado')}</span></div>
            <div class="info-item"><span class="info-label">Inicio de clases</span><span class="info-value">${dateLabel(enrollment.practical_start_date)}</span></div>
            <div class="info-item"><span class="info-label">Fin de clases</span><span class="info-value">${dateLabel(enrollment.practical_end_date)}</span></div>
            <div class="info-item"><span class="info-label">Hora</span><span class="info-value">${escapeHtml(enrollment.time || 'Sin horario asignado')}</span></div>
          </div>
        </article>`).join('')}
      </div>
    </div>`;
  }

  async render() {
    const studentId = this.props.studentId;
    try {
      await authService.refreshAuthorization();
    } catch (error) {
      console.warn('No se pudieron actualizar los permisos del perfil:', error.message);
    }
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(studentId);
    if (!isUuid) {
      return `
        <div class="error-page">
          <h1>Registro temporal no disponible</h1>
          <p>Vuelve al listado y registra nuevamente el estudiante.</p>
          <button class="btn btn-primary" onclick="window.history.pushState(null, null, '/students'); window.dispatchEvent(new PopStateEvent('popstate'))">Volver a estudiantes</button>
        </div>
      `;
    }

    const student = await this.readSection('detail', () => StudentService.getStudent(studentId));
    this.student = student;

    if (!student) {
      return `<div class="error-page"><h1>Estudiante no encontrado</h1></div>`;
    }

    const isBranchAdmin = (authService.getCurrentUser()?.roles || []).includes('BRANCH_ADMIN');
    this.documentsLoaded = false;
    this.documentsLoadPromise = null;
    this.historyLoaded = false;
    this.historyLoadPromise = null;
    this.financialPage = 1;
    this.historyPage = 1;
    this.financialLoaded = false;
    this.financialLoadPromise = null;
    const [attendanceResult, scheduleResult] = await Promise.allSettled([
      isBranchAdmin ? ApiService.getBranchAdminAttendance(studentId) : Promise.resolve(null),
      this.readSection('schedule', () => ApiService.getStudentSchedule(studentId)),
    ]);
    const branchAdminAttendance = attendanceResult.status === 'fulfilled' && attendanceResult.value?.success
      ? attendanceResult.value.data : null;
    const schedule = scheduleResult.status === 'fulfilled' && scheduleResult.value?.success
      ? scheduleResult.value.data : ScheduleService.getStudentSchedule(studentId);
    this.studentSchedule = schedule;
    const history = [];
    const activeEnrollment = (student.enrollments || []).find(enrollment => enrollment.status === 'activo') || (student.enrollments || [])[0] || null;
    const classStartDate = activeEnrollment?.practical_start_date
      || activeEnrollment?.practicalStartDate
      || activeEnrollment?.start_date
      || activeEnrollment?.startDate
      || student.assignment_start_date
      || student.assignmentStartDate
      || schedule?.startDate
      || null;
    const classEndDate = activeEnrollment?.practical_end_date
      || activeEnrollment?.practicalEndDate
      || activeEnrollment?.end_date
      || activeEnrollment?.endDate
      || student.assignment_end_date
      || student.assignmentEndDate
      || schedule?.endDate
      || null;
    const classStartDateLabel = classStartDate
      ? DateHelper.format(`${String(classStartDate).slice(0, 10)}T12:00:00`, 'DD/MM/YYYY')
      : 'Sin fecha asignada';
    const classEndDateLabel = classEndDate
      ? DateHelper.format(`${String(classEndDate).slice(0, 10)}T12:00:00`, 'DD/MM/YYYY')
      : 'Sin fecha asignada';
    const isExamOnly = schedule?.type === 'exam_only' || schedule?.appointmentType === 'EXAM_ONLY';
    const isAdditionalPracticeOnly = (student.registrationType === 'ADDITIONAL_PRACTICE' && !(student.enrollments || []).length)
      || ((student.additionalPractices || []).length > 0 && !(student.enrollments || []).length);
    const accessAccount = student.accessAccount;
    const canResetStudentAccess = authService.can('STUDENT_UPDATE');
    const canManageStudentRecord = authService.can('STUDENT_UPDATE');

    const profileContent = `
      <div class="student-profile">
        <div class="profile-back-row">
          <button type="button" class="btn btn-secondary profile-back-btn" data-route="/students">
            <span aria-hidden="true">←</span> Regresar a estudiantes
          </button>
        </div>
        <!-- Header -->
        <div class="profile-header">
          <div class="profile-header-content">
            <div class="profile-avatar">${StringHelper.getInitials(student.firstName + ' ' + student.lastName)}</div>
            <div>
              <h1>${student.firstName} ${student.lastName}</h1>
              <p>Cédula: <strong>${StringHelper.normalizeCedula(student.cedula)}</strong></p>
              ${student.disabilityPercentage ? `<p>Discapacidad: <strong>${Number(student.disabilityPercentage)}%</strong></p>` : ''}
              <span class="badge ${isAdditionalPracticeOnly ? 'badge-info' : this.getStatusBadgeClass(student.status)}">${isAdditionalPracticeOnly ? 'Prácticas adicionales' : this.getStatusLabel(student.status)}</span>
              ${isExamOnly ? '<span class="badge badge-info student-exam-badge">Formaci&oacute;n intensiva</span>' : ''}
            </div>
          </div>
          <div class="profile-header-actions">
            ${isBranchAdmin ? `<button class="btn btn-primary" id="register-branch-admin-attendance" ${branchAdminAttendance?.canRegister?'':'disabled'} data-phase="${branchAdminAttendance?.phase || 'ENTRY'}" title="${escapeHtml(branchAdminAttendance?.message || 'No se pudo comprobar la clase programada')}">${branchAdminAttendance?.completed?'Asistencia completa':branchAdminAttendance?.phase==='EXIT'?'Registrar salida':'Registrar entrada'}</button>` : ''}
            <button class="btn btn-secondary" id="edit-student-btn">Editar</button>
            ${canManageStudentRecord ? `
              <button type="button" class="btn btn-secondary" id="disable-student-btn" data-disabled="${student.status === 'inhabilitado'}">${student.status === 'inhabilitado' ? 'Habilitar' : 'Inhabilitar'}</button>
              <button type="button" class="btn btn-danger" id="delete-student-btn">Eliminar</button>
            ` : ''}
          </div>
        </div>

        <!-- Tabs -->
        <div class="tabs">
          <button class="tab-button active" data-tab="personal">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
              <circle cx="12" cy="7" r="4"></circle>
            </svg>
            Información Personal
          </button>

          <button class="tab-button" data-tab="documents">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
            </svg>
            Documentación
          </button>

          <button class="tab-button" data-tab="financial">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect>
              <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>
            </svg>
            Estado Financiero
          </button>

          <button class="tab-button" data-tab="access">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="11" width="18" height="10" rx="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
            Credenciales
          </button>

          <button class="tab-button" data-tab="schedule">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="16" y1="2" x2="16" y2="6"></line>
              <line x1="8" y1="2" x2="8" y2="6"></line>
              <line x1="3" y1="10" x2="21" y2="10"></line>
            </svg>
            Horario
          </button>

          <button class="tab-button" data-tab="history">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
            Historial
          </button>

          <button class="tab-button" data-tab="notes">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
            Observaciones
          </button>
        </div>

        <!-- Tab Content -->
        <div class="tab-content">
          <!-- Personal Info -->
          <div class="tab-pane active" data-tab="personal">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Información Personal</h3>
              </div>
              <div class="card-body">
                <div class="info-grid personal-info-grid">
                  <div class="info-item">
                    <span class="info-label">Inscrito por</span>
                    <span class="info-value">${escapeHtml(student.createdByName || 'Sin registrar')}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Fecha y hora de registro</span>
                    <span class="info-value">${student.createdAt && !Number.isNaN(Date.parse(student.createdAt)) ? new Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(student.createdAt)) : 'Sin registrar'}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Nombre Completo</span>
                    <span class="info-value">${student.firstName} ${student.lastName}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Cédula</span>
                    <span class="info-value">${StringHelper.normalizeCedula(student.cedula)}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Fecha de Nacimiento</span>
                    <span class="info-value">${DateHelper.format(student.birthDate, 'DD/MM/YYYY')}</span>
                  </div>
                  <div class="info-item info-item-wide">
                    <span class="info-label">Email</span>
                    <span class="info-value info-value-email">${student.email || 'N/A'}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Teléfono</span>
                    <span class="info-value">${student.phone || 'N/A'}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Tipo de Sangre</span>
                    <span class="info-value">${student.bloodType}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Nacionalidad</span>
                    <span class="info-value">${String(student.nationality || 'Sin registrar').replace(/[&<>"']/g, value => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[value]))}</span>
                  </div>
                  <div class="info-item">
                    <span class="info-label">Dirección</span>
                    <span class="info-value">${student.address || 'N/A'}</span>
                  </div>
                  ${isAdditionalPracticeOnly ? `
                    <div class="info-item">
                      <span class="info-label">Tipo de registro</span>
                      <span class="info-value">Solo prácticas adicionales</span>
                    </div>
                  ` : (student.enrollments || []).length > 1 ? `
                    <div class="info-item"><span class="info-label">Cursos</span><span class="info-value">${student.enrollments.length} matrículas · detalle abajo</span></div>
                  ` : `
                    <div class="info-item"><span class="info-label">Curso</span><span class="info-value">${student.course || 'Sin curso asignado'}</span></div>
                    <div class="info-item"><span class="info-label">Instructor</span><span class="info-value">${student.instructorName || schedule?.instructor || 'Sin instructor asignado'}${isExamOnly ? ' <span class="student-exam-inline">Intensivo</span>' : ''}</span></div>
                    <div class="info-item"><span class="info-label">Inicio de clases</span><span class="info-value">${classStartDateLabel}</span></div>
                    <div class="info-item"><span class="info-label">Fin de clases</span><span class="info-value">${classEndDateLabel}</span></div>
                    <div class="info-item"><span class="info-label">Hora</span><span class="info-value">${schedule?.time || 'Sin horario asignado'}</span></div>
                  `}
                  <div class="info-item">
                    <span class="info-label">Estado</span>
                    <span class="badge ${isAdditionalPracticeOnly ? 'badge-info' : this.getStatusBadgeClass(student.status)}">${isAdditionalPracticeOnly ? 'Prácticas adicionales' : this.getStatusLabel(student.status)}</span>
                  </div>
                </div>
              </div>
            </div>
            ${this.renderEnrollmentCourses(student.enrollments || [])}
            ${(student.additionalPractices || []).length ? `
              <div class="card additional-practices-card">
                <div class="card-header">
                  <div>
                    <h3 class="card-title">Prácticas adicionales</h3>
                    <p class="card-subtitle">Horas prácticas contratadas fuera del curso regular.</p>
                  </div>
                  <span class="badge badge-info">${student.additionalPractices.length} registro${student.additionalPractices.length === 1 ? '' : 's'}</span>
                </div>
                <div class="card-body additional-practices-list">
                  ${student.additionalPractices.map(practice => `
                    <article class="additional-practice-profile-item">
                      <div class="additional-practice-profile-heading">
                        <div>
                          <strong>${practice.instructor_name || 'Instructor sin asignar'}</strong>
                          <span>${practice.branch_name || student.branch || ''}</span>
                        </div>
                        <span class="badge ${this.getAdditionalPracticeBadgeClass(practice.status)}">${this.getAdditionalPracticeStatusLabel(practice.status)}</span>
                      </div>
                      <div class="info-grid additional-practice-profile-grid">
                        <div class="info-item"><span class="info-label">Periodo</span><span class="info-value">${DateHelper.format(practice.start_date, 'DD/MM/YYYY')} al ${DateHelper.format(practice.end_date, 'DD/MM/YYYY')}</span></div>
                        <div class="info-item"><span class="info-label">Horario diario</span><span class="info-value">${this.formatAdditionalPracticeTime(practice.daily_start_time)}</span></div>
                        <div class="info-item"><span class="info-label">Duración</span><span class="info-value">${practice.number_of_days} días · 1 h 40 min por día</span></div>
                        <div class="info-item"><span class="info-label">Avance</span><span class="info-value">${practice.completed_days || 0} de ${practice.number_of_days} días</span></div>
                        <div class="info-item"><span class="info-label">Valor</span><span class="info-value">$${Number(practice.total_amount || 0).toFixed(2)}</span></div>
                        ${practice.referred_by_name ? `<div class="info-item"><span class="info-label">Referido por</span><span class="info-value">${escapeHtml(practice.referred_by_name)}</span></div>` : ''}
                      </div>
                    </article>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>

          <!-- Access credentials -->
          <div class="tab-pane" data-tab="access">
            <div class="card student-access-card">
              <div class="card-header student-access-header">
                <div>
                  <h3 class="card-title">Credenciales de acceso</h3>
                  <p class="card-subtitle">Cuenta para que el estudiante ingrese a su portal.</p>
                </div>
                ${accessAccount && canResetStudentAccess ? '<button type="button" class="btn btn-secondary" id="reset-student-access-btn">Nueva contraseña temporal</button>' : ''}
              </div>
              <div class="card-body">
                ${accessAccount ? `
                  <div class="info-grid student-access-grid">
                    <div class="info-item"><span class="info-label">Usuario</span><span class="info-value credential-username">${accessAccount.username}</span></div>
                    <div class="info-item"><span class="info-label">Estado</span><span class="badge ${accessAccount.active ? 'badge-success' : 'badge-danger'}">${accessAccount.active ? 'Activo' : 'Inactivo'}</span></div>
                    <div class="info-item"><span class="info-label">Contraseña</span><span class="info-value">${accessAccount.must_change_password ? 'Cambio obligatorio al ingresar' : 'Definida por el estudiante'}</span></div>
                    <div class="info-item"><span class="info-label">Último acceso</span><span class="info-value">${accessAccount.last_login_at ? DateHelper.format(accessAccount.last_login_at, 'DD/MM/YYYY') : 'Aún no ha ingresado'}</span></div>
                  </div>
                  <p class="credential-security-note">Por seguridad, la contraseña actual no se almacena ni se puede consultar. Una nueva contraseña temporal se muestra una sola vez al restablecerla.</p>
                ` : '<p class="empty-state-text">Este estudiante todavía no tiene una cuenta de acceso creada.</p>'}
                ${canResetStudentAccess && (student.enrollments || []).some(e => e.status === 'activo') ? `
                  <div class="student-indications">
                    <h4>Horarios e indicaciones por correo</h4>
                    <p>Destino: ${escapeHtml(student.email || 'Sin correo registrado')}. Incluye los horarios actuales; no incluye contraseñas ni comprobantes.</p>
                    <label for="indications-enrollment">Matrícula</label>
                    <select id="indications-enrollment" class="form-input">${student.enrollments.filter(e => e.status === 'activo').map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.course_name || 'Curso')} · ${escapeHtml(e.enrollment_date ? DateHelper.format(e.enrollment_date,'DD/MM/YYYY') : '')}</option>`).join('')}</select>
                    <p id="indications-status" role="status" aria-live="polite">Consultando último envío…</p>
                    <button type="button" class="btn btn-secondary" id="send-student-indications" disabled>Enviar horarios e indicaciones</button>
                  </div>
                ` : ''}
              </div>
            </div>
          </div>

          <!-- Documents load only when their tab is opened. -->
          <div class="tab-pane" data-tab="documents"></div>

          <div class="tab-pane" data-tab="financial"><p>Preparando estado financiero...</p></div>

          <!-- Schedule -->
          <div class="tab-pane" data-tab="schedule">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Horario</h3>
              </div>
              <div class="card-body">
                ${isAdditionalPracticeOnly && (student.additionalPractices || []).length ? `
                  <div class="additional-practices-list">
                    ${student.additionalPractices.map(practice => `
                      <article class="additional-practice-profile-item">
                        <div class="additional-practice-profile-heading"><div><strong>${practice.instructor_name}</strong><span>${practice.branch_name}</span></div><span class="badge ${this.getAdditionalPracticeBadgeClass(practice.status)}">${this.getAdditionalPracticeStatusLabel(practice.status)}</span></div>
                        <div class="info-grid additional-practice-profile-grid">
                          <div class="info-item"><span class="info-label">Desde</span><span class="info-value">${DateHelper.format(practice.start_date, 'DD/MM/YYYY')}</span></div>
                          <div class="info-item"><span class="info-label">Hasta</span><span class="info-value">${DateHelper.format(practice.end_date, 'DD/MM/YYYY')}</span></div>
                          <div class="info-item"><span class="info-label">Horario diario</span><span class="info-value">${this.formatAdditionalPracticeTime(practice.daily_start_time)}</span></div>
                          <div class="info-item"><span class="info-label">Duración</span><span class="info-value">${practice.number_of_days} días</span></div>
                        </div>
                      </article>
                    `).join('')}
                  </div>
                ` : schedule ? `
                  <div class="schedule-info">
                    ${isExamOnly ? '<div class="student-exam-schedule-heading"><span class="badge badge-info">Formaci&oacute;n intensiva</span><strong>Jornada intensiva programada</strong></div>' : ''}
                    <div class="student-profile-schedule-heading"><strong>Pr&aacute;cticas</strong></div>
                    <div class="info-grid">
                      <div class="info-item">
                        <span class="info-label">${isExamOnly ? 'Fecha de formación intensiva' : 'Día'}</span>
                        <span class="info-value">${schedule.day}</span>
                      </div>
                      <div class="info-item">
                        <span class="info-label">Hora</span>
                        <span class="info-value">${schedule.time}</span>
                      </div>
                      <div class="info-item">
                        <span class="info-label">Instructor</span>
                        <span class="info-value">${schedule.instructor}</span>
                      </div>
                      <div class="info-item">
                        <span class="info-label">Curso</span>
                        <span class="info-value">${schedule.course}</span>
                      </div>
                      <div class="info-item">
                        <span class="info-label">Inicio del curso</span>
                        <span class="info-value">${classStartDateLabel}</span>
                      </div>
                      <div class="info-item">
                        <span class="info-label">Fin del curso</span>
                        <span class="info-value">${classEndDateLabel}</span>
                      </div>
                    </div>
                    ${isExamOnly ? '' : '<button class="btn btn-secondary" id="change-schedule-btn">Cambiar pr&aacute;cticas</button>'}
                    ${this.renderTheorySchedule(schedule.theory)}
                  </div>
                ` : `
                  <p style="color: var(--gray-500); margin-bottom: 1rem;">No tiene horario asignado</p>
                  <button class="btn btn-primary" id="select-schedule-btn">Seleccionar Horario</button>
                `}
                ${!isAdditionalPracticeOnly && !activeEnrollment ? '<div class="alert alert-warning mt-4">Este estudiante aun no tiene una matricula activa para seleccionar horario.</div>' : ''}
              </div>
            </div>
          </div>

          <!-- History -->
          <div class="tab-pane" data-tab="history">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Historial</h3>
              </div>
              <div class="card-body">
                ${history.length > 0 ? `
                  <div class="timeline">
                    ${history.map(item => `
                      <div class="timeline-item">
                        <div class="timeline-time">${DateHelper.format(item.timestamp, 'HH:MM')}</div>
                        <div class="timeline-content">${item.action}</div>
                        <div class="timeline-date">${DateHelper.format(item.timestamp, 'DD/MM/YYYY')}</div>
                      </div>
                    `).join('')}
                  </div>
                ` : `
                  <p style="color: var(--gray-500); text-align: center;">Sin historial</p>
                `}
              </div>
            </div>
          </div>

          <!-- Notes -->
          <div class="tab-pane" data-tab="notes">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Observaciones</h3>
              </div>
              <div class="card-body">
                <textarea class="form-textarea" id="notes-textarea" placeholder="Añade observaciones sobre este estudiante...">${student.notes || ''}</textarea>
                <button class="btn btn-primary mt-4" id="save-notes-btn">Guardar Observaciones</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="profile-action-modal" class="modal-overlay"></div>
    `;

    const layout = await SidebarLayout.render(profileContent);
    setTimeout(() => SidebarLayout.attachEventListeners(), 0);
    return layout;
  }

  renderTheorySchedule(theory) {
    const modalityLabels = {
      presencial_regular: 'Presencial · lunes a viernes',
      presencial_intensivo: Number(String(theory?.startTime || '').slice(0, 2)) >= 13
        ? 'Intensivo · turno de tarde'
        : 'Intensivo · turno de mañana',
      virtual: 'Teoría virtual',
    };
    const modality = modalityLabels[theory?.modality] || 'Por confirmar';
    const period = theory?.startDate && theory?.endDate
      ? `${DateHelper.format(theory.startDate, 'DD/MM/YYYY')} al ${DateHelper.format(theory.endDate, 'DD/MM/YYYY')}`
      : theory?.modality === 'virtual' ? 'Sin fechas presenciales' : 'Pendiente de asignación';
    const time = theory?.startTime && theory?.endTime
      ? `${theory.startTime}–${theory.endTime}`
      : theory?.modality === 'virtual' ? 'Sin horario fijo' : 'Por confirmar';
    return `
      <section class="student-profile-theory-schedule">
        <div class="student-profile-schedule-heading"><strong>Teor&iacute;a</strong></div>
        <div class="info-grid">
          <div class="info-item"><span class="info-label">Modalidad</span><span class="info-value">${modality}</span></div>
          <div class="info-item"><span class="info-label">Fechas</span><span class="info-value">${period}</span></div>
          <div class="info-item"><span class="info-label">Hora</span><span class="info-value">${time}</span></div>
          <div class="info-item"><span class="info-label">Instructor</span><span class="info-value">${theory?.instructor || 'Por asignar'}</span></div>
        </div>
        <button type="button" class="btn btn-secondary" id="change-theory-schedule-btn">Cambiar teor&iacute;a</button>
      </section>`;
  }

  async mount() {
    const studentId = this.props.studentId;

    // Tabs
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabPanes = document.querySelectorAll('.tab-pane');

    tabButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const tabName = btn.dataset.tab;

        tabButtons.forEach(b => b.classList.remove('active'));
        tabPanes.forEach(p => p.classList.remove('active'));

        btn.classList.add('active');
        document.querySelector(`.tab-pane[data-tab="${tabName}"]`)?.classList.add('active');
        if (tabName === 'documents') this.loadDocumentsTab();
        if (tabName === 'history') this.loadHistoryTab();
        if (tabName === 'financial') this.loadFinancialTab();
      });
    });

    // Buttons
    document.getElementById('edit-student-btn')?.addEventListener('click', () => {
      this.openEditStudentModal(studentId);
    });
    if (new URLSearchParams(window.location.search).get('changeSchedule')==='1' && authService.can('SCHEDULE_CHANGE')) {
      this.openScheduleModal(studentId,{allowInitial:false});
    }

    document.getElementById('register-branch-admin-attendance')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      const phase = button.dataset.phase === 'EXIT' ? 'salida' : 'entrada';
      if (!window.confirm(`¿Confirmas la ${phase} del estudiante en este momento?`)) return;
      try {
        button.disabled = true;
        button.textContent = 'Registrando...';
        await ApiService.registerBranchAdminAttendance(studentId);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch (error) {
        button.disabled = false;
        button.textContent = phase === 'salida' ? 'Registrar salida' : 'Registrar entrada';
        window.alert(error.message || 'No se pudo registrar la asistencia.');
      }
    });

    this.bindIndicationsEmail(studentId);
    document.getElementById('reset-student-access-btn')?.addEventListener('click', () => {
      this.openResetStudentAccessModal(studentId);
    });

    document.getElementById('disable-student-btn')?.addEventListener('click', async event => {
      if (event.currentTarget.dataset.disabled !== 'true') return this.openDisableStudentModal(studentId);
      if (this.student?.registrationType === 'REGULAR') {
        return this.openEditStudentModal(studentId);
      }
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await StudentService.enableStudent(studentId);
        if (!result.success) return window.alert(result.error || 'No se pudo habilitar el estudiante.');
        window.dispatchEvent(new PopStateEvent('popstate'));
      } finally { button.disabled = false; }
    });

    document.getElementById('delete-student-btn')?.addEventListener('click', () => {
      this.openDeleteStudentModal(studentId);
    });

    document.getElementById('save-notes-btn')?.addEventListener('click', () => {
      const notes = document.getElementById('notes-textarea').value;
      StudentService.updateStudent(studentId, { notes });
      alert('Observaciones guardadas');
    });

    document.getElementById('select-schedule-btn')?.addEventListener('click', () => this.openScheduleModal(studentId, { allowInitial: true }));
    document.getElementById('change-schedule-btn')?.addEventListener('click', () => this.openScheduleModal(studentId, { allowInitial: false }));
    document.getElementById('change-theory-schedule-btn')?.addEventListener('click', () => this.openTheoryScheduleModal(studentId));

    this.updateNotificationBadge();
    const root = document.querySelector('.student-profile');
    this.stopProfileChanges?.();
    this.stopProfileChanges = subscribeStudentChanges(studentId, topics => {
      if (!root?.isConnected) return;
      const sections = affectedStudentSections(topics);
      clearStudentReadCache(studentId, sections);
      if (!sections || sections.includes('detail')) {
        void this.refreshVisibleProfile(root);
        return;
      }
      if (sections.includes('payments') || sections.includes('balance')) void this.queueProfileRead(async () => { await this.financialLoadPromise; if (!root.isConnected) return; clearStudentReadCache(studentId, ['payments','balance']); this.financialLoaded = false; await this.loadFinancialTab(); });
      if (sections.includes('documents') && authService.can('DOCUMENT_VIEW')) void this.queueProfileRead(async () => { await this.documentsLoadPromise; if (!root.isConnected) return; clearStudentReadCache(studentId, ['documents']); this.documentsLoaded = false; await this.loadDocumentsTab(); });
      if (sections.includes('history')) void this.queueProfileRead(async () => { await this.historyLoadPromise; if (!root.isConnected) return; clearStudentReadCache(studentId, ['history']); this.historyLoaded = false; await this.loadHistoryTab(); });
    });
    window.clearTimeout(this.backgroundTimer);
    this.backgroundTimer = window.setTimeout(async () => {
      for (const load of [() => authService.can('PAYMENT_VIEW') && this.loadFinancialTab(),
        () => this.loadHistoryTab(), () => authService.can('DOCUMENT_VIEW') && this.loadDocumentsTab()]) {
        if (!root?.isConnected) return;
        await this.queueProfileRead(() => root?.isConnected && load());
      }
    }, 600);
  }

  unmount() {
    this.bloodCardScanner?.dispose(); this.bloodCardScanner=null;
    this.bloodCardPreviewRequest=(this.bloodCardPreviewRequest||0)+1;
    if (this.bloodCardPreviewUrl) URL.revokeObjectURL(this.bloodCardPreviewUrl);
    this.bloodCardPreviewUrl=null;
    this.stopProfileChanges?.();
    window.clearTimeout(this.backgroundTimer);
    super.unmount();
  }

  appendReadPagination(pane,page,hasMore,onChange) {
    const navigation=document.createElement('nav');navigation.className='student-pagination';
    const previous=document.createElement('button');previous.type='button';previous.className='btn btn-secondary';previous.textContent='Anterior';previous.disabled=page<=1;previous.onclick=()=>onChange(page-1);
    const label=document.createElement('span');label.textContent='Pagina '+page;
    const next=document.createElement('button');next.type='button';next.className='btn btn-secondary';next.textContent='Siguiente';next.disabled=!hasMore;next.onclick=()=>onChange(page+1);
    navigation.append(previous,label,next);pane.append(navigation);
  }

  queueProfileRead(load) {
    this.backgroundWork = (this.backgroundWork || Promise.resolve()).catch(() => {}).then(load);
    return this.backgroundWork;
  }

  readSection(section, load) {
    const user = authService.getCurrentUser();
    const scope = [apiClient.getToken(), user?.branch_id, user?.scope, user?.roles, user?.permissions];
    return readStudentCached(scope, this.props.studentId, section, load);
  }

  async refreshVisibleProfile(root) {
    if (this.refreshingProfile) { this.refreshAgain = true; return; }
    this.refreshingProfile = true;
    const tab = root.querySelector('.tab-button.active')?.dataset.tab || 'personal';
    const draftNotes = root.querySelector('#notes-textarea')?.value;
    try {
      const html = await this.render();
      if (!root.isConnected) return;
      const template = document.createElement('template'); template.innerHTML = html;
      const replacement = template.content.querySelector('.student-profile');
      if (!replacement) return;
      root.replaceWith(replacement);
      await this.mount();
      if (draftNotes !== undefined && replacement.querySelector('#notes-textarea')) replacement.querySelector('#notes-textarea').value = draftNotes;
      replacement.querySelector(`.tab-button[data-tab="${tab}"]`)?.click();
    } catch (error) { console.warn('No se pudo actualizar el expediente:', error.message); }
    finally {
      this.refreshingProfile = false;
      if (this.refreshAgain) { this.refreshAgain = false; const current = document.querySelector('.student-profile'); if (current?.isConnected) void this.refreshVisibleProfile(current); }
    }
  }

  setupFinancialListeners(studentId) {
    document.querySelectorAll('[data-transfer-constancy]').forEach(button => button.addEventListener('click', async () => {
      const { showTransferReceipt } = await import('../../services/TransferReceipt.js');
      await showTransferReceipt(button.dataset.transferConstancy);
    }));
    document.getElementById('record-payment-btn')?.addEventListener('click', event => {
      if (this.paymentEnrollments?.length>1) {
        window.history.pushState(null,null,`/cash/pending?search=${encodeURIComponent(this.student.cedula)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        return;
      }
      this.openPaymentModal({
        studentId,
        cedula: event.currentTarget.dataset.cedula,
        balance: Number(event.currentTarget.dataset.balance || 0),
      });
    });

    document.querySelectorAll('.void-payment-btn').forEach(button => {
      button.addEventListener('click', () => this.openVoidPaymentModal({
        paymentId: button.dataset.paymentId,
        amount: Number(button.dataset.paymentAmount || 0),
      }));
    });

  }

  renderFinancialPane(payments, balanceInfo) {
    const student = this.student;
    const totalPaid = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const pendingBalance = Math.max(0, Number(balanceInfo?.balance || 0));
    const pendingVerification = Math.max(0, Number(balanceInfo?.pendingVerification || 0));
    const pendingTransfers = balanceInfo?.pendingTransfers || [];
    const paidAmount = Number(balanceInfo?.paid ?? totalPaid);
    this.paymentEnrollments = balanceInfo?.enrollments || [];
    const canProcessPayments = authService.can('PAYMENT_CREATE');
    const canVoidPayments = authService.can('PAYMENT_VOID');
    return `          <!-- Financial -->
          <div class="tab-pane" data-tab="financial">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Estado Financiero</h3>
              </div>
              <div class="card-body">
                <div class="financial-info">
                  <div class="financial-item">
                    <span>Total Pagado</span>
                    <span class="financial-value" style="color: var(--success);">$${paidAmount.toFixed(2)}</span>
                  </div>
                  <div class="financial-item">
                    <span>Estado</span>
                    <span class="badge ${this.getStatusBadgeClass(student.status)}">
                      ${this.getStatusLabel(student.status)}
                    </span>
                  </div>
                </div>

                ${pendingVerification > 0 ? `<div class="financial-info mt-4">
                  <div class="financial-item"><span>Transferencias pendientes de aprobaci&oacute;n</span><strong class="financial-value">$${pendingVerification.toFixed(2)}</strong></div>
                  <div class="financial-item"><span>Saldo contable</span><strong class="financial-value">$${pendingBalance.toFixed(2)}</strong></div>
                  <div class="financial-item"><span>Saldo si se aprueban</span><strong class="financial-value">$${Math.max(0,pendingBalance-pendingVerification).toFixed(2)}</strong></div>
                </div><div class="mt-4">${pendingTransfers.map(transfer=>`<p><strong>$${Number(transfer.amount).toFixed(2)}</strong> &middot; ${transfer.status==='AWAITING_APPROVAL'?'Pendiente de aprobaci&oacute;n':'Pendiente de verificaci&oacute;n'}${transfer.reference ? ` &middot; Referencia: ${escapeHtml(transfer.reference)}` : ''} &middot; Registrada por: ${escapeHtml(transfer.created_by_name || 'No registrado')} <button type="button" class="btn btn-small btn-secondary" data-transfer-constancy="${escapeHtml(transfer.id)}">Ver constancia</button></p>`).join('')}</div>` : ''}

                ${this.paymentEnrollments.length>1 ? `<div class="cash-table-wrap mt-4"><table class="table"><thead><tr><th>Curso</th><th>Pagado</th><th>Saldo</th></tr></thead><tbody>${this.paymentEnrollments.map(enrollment=>`<tr><td>${escapeHtml(enrollment.course)}</td><td>$${Number(enrollment.paid).toFixed(2)}</td><td>$${Number(enrollment.balance).toFixed(2)}</td></tr>`).join('')}</tbody></table></div>` : ''}
                ${pendingBalance > 0 && canProcessPayments ? `
                  <button class="btn btn-primary mt-4" id="record-payment-btn"
                    data-cedula="${student.cedula}" data-balance="${pendingBalance}">
                    Procesar pago ($${pendingBalance.toFixed(2)} pendiente)
                  </button>
                ` : pendingBalance === 0 ? `
                  <p class="mt-4" style="color: var(--success); font-weight: 600;">Pago completado. No existen valores pendientes.</p>
                ` : `
                  <p class="mt-4" style="color: var(--gray-500);">Saldo pendiente: $${pendingBalance.toFixed(2)}. Debe procesarlo el personal de caja.</p>
                `}

                ${payments.length > 0 ? `
                  <div class="payments-history mt-4">
                    <h4>Historial de Pagos</h4>
                    ${payments.map(payment => `
                      <div class="payment-item">
                        <div>
                          <div class="payment-concept">${escapeHtml(payment.concept || 'Pago registrado')}</div>
                          ${payment.course_name ? `<div class="payment-date">${escapeHtml(payment.course_name)}</div>` : ''}
                          ${this.renderPaymentMethod(payment)}
                          <div class="payment-date">Cobrado por: ${escapeHtml(payment.received_by_name || 'No registrado')}</div>
                          ${String(payment.status || '').toUpperCase()==='VOIDED' ? `<div class="payment-date">Anulado por: ${escapeHtml(payment.voided_by_name || 'No registrado')}</div>` : ''}
                          <div class="payment-date">${DateHelper.format(payment.created_at || payment.date, 'DD/MM/YYYY HH:MM')}</div>
                        </div>
                        <div style="display:flex; align-items:center; gap:.75rem;">
                          <div style="font-weight: 600; color: var(--success);">$${Number(payment.amount || 0).toFixed(2)}</div>
                          ${payment.void_pending ? '<span class="badge badge-warning">Anulación pendiente</span>' : canVoidPayments && String(payment.status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? `
                            <button type="button" class="btn btn-small btn-danger void-payment-btn"
                              data-payment-id="${payment.id}" data-payment-amount="${Number(payment.amount || 0).toFixed(2)}">
                              Anular
                            </button>
                          ` : ''}
                        </div>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            </div>
          </div>

`;
  }

  async loadFinancialTab() {
    if (!authService.can('PAYMENT_VIEW')) return;
    if (this.financialLoaded || this.financialLoadPromise) return this.financialLoadPromise;
    const pane = document.querySelector('.tab-pane[data-tab="financial"]');
    if (!pane) return;
    pane.setAttribute('aria-busy', 'true');
    pane.textContent = 'Cargando estado financiero...';
    this.financialLoadPromise = (async () => {
      try {
        // Sequential reads keep background work bounded. Do not replace failures with a zero balance.
        const paymentsResult = await this.readSection('payments:' + this.financialPage, () => apiClient.get('/students/' + encodeURIComponent(this.props.studentId) + '/payments?paginated=true&page=' + this.financialPage));
        if (!pane.isConnected) return;
        if (!paymentsResult.success) throw new Error('No se pudieron cargar los pagos.');
        const balanceResult = await this.readSection('balance', () => ApiService.getStudentBalance(this.props.studentId));
        if (!balanceResult.success) throw new Error('No se pudo cargar el saldo.');
        if (!pane.isConnected) return;
        const template = document.createElement('template');
        template.innerHTML = this.renderFinancialPane(paymentsResult.data.items, balanceResult.data);
        pane.replaceChildren(...template.content.querySelector('[data-tab="financial"]').childNodes);
        this.setupFinancialListeners(this.props.studentId);
        this.appendReadPagination(pane,this.financialPage,paymentsResult.data.hasMore,page=>{this.financialPage=page;this.financialLoaded=false;void this.loadFinancialTab();});
        this.financialLoaded = true;
      } catch (error) {
        if (!pane.isConnected) return;
        pane.textContent = error.message || 'No se pudo cargar el estado financiero.';
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary'; retry.textContent = 'Reintentar';
        retry.onclick = () => this.loadFinancialTab(); pane.append(retry);
      } finally {
        this.financialLoadPromise = null;
        if (pane.isConnected) pane.removeAttribute('aria-busy');
      }
    })();
    return this.financialLoadPromise;
  }

  renderDocumentsPane(documents) {
    const complete = ['cedula', 'carnet_tipo_sangre', 'certificado_bachiller']
      .every(type => documents.some(document => document.type === type && document.file_url));
    return `
          <!-- Documents -->
          <div class="tab-pane" data-tab="documents">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Documentación</h3>
              </div>
              <div class="card-body">
                ${!complete ? `<div class="form-row" style="margin-bottom: 1.5rem;">
                  ${authService.can('DOCUMENT_CREATE') ? '<button type="button" class="btn btn-secondary" data-scanner-test>Escanear cédula y carnet</button>' : ''}
                  ${this.renderCedulaPdfUpload(documents)}
                  <div style="flex:1; min-width:min(100%,220px);" id="profile-study-document">
                    <label class="registration-bachiller-check">
                      <input type="checkbox" id="profile-cedula-bachiller"
                        ${documents.some(doc => doc.type === 'certificado_bachiller' && doc.file_url && doc.observations === 'La cedula indica bachiller. No requiere certificado de estudio.') ? 'checked disabled' : ''}>
                      La cédula indica bachiller
                    </label>
                    <div id="profile-study-document-status" role="status">
                      ${this.renderDocumentUpload('certificado_bachiller', 'Certificado de estudio', 'application/pdf,image/*', documents)}
                    </div>
                  </div>
                </div>` : ''}
                ${documents.length > 0 ? `
                  <div class="documents-list">
                    ${documents.map(doc => `
                      <div class="document-item">
                        <div class="document-info">
                          <div class="document-name">${doc.name}</div>
                        </div>
                        <div class="document-actions">
                          ${doc.file_url ? `<a class="btn btn-small btn-secondary view-document-btn" href="#" data-file-url="${doc.file_url}">Ver archivo</a>` : ''}
                          <label class="btn btn-small btn-secondary" style="cursor:pointer;">
                            Editar
                            <input type="file" class="replace-document-input" data-document-type="${doc.type}"
                              accept="application/pdf,image/jpeg,image/png" hidden>
                          </label>
                          <button type="button" class="btn btn-small btn-danger delete-document-btn"
                            data-document-id="${doc.id}" data-document-name="${doc.name}">
                            Eliminar
                          </button>
                        </div>
                      </div>
                    `).join('')}
                  </div>
                ` : `
                  <p style="color: var(--gray-500); text-align: center;">No hay documentos</p>
                `}
              </div>
            </div>
          </div>
    `;
  }

  async loadHistoryTab() {
    if (this.historyLoaded || this.historyLoadPromise) return this.historyLoadPromise;
    const pane = document.querySelector('.tab-pane[data-tab="history"] .card-body');
    if (!pane) return;
    pane.setAttribute('aria-busy','true');
    pane.textContent = 'Cargando historial...';
    this.historyLoadPromise = (async () => {
      try {
        const result = await this.readSection('history:' + this.historyPage, () => apiClient.get('/students/' + encodeURIComponent(this.props.studentId) + '/history?paginated=true&page=' + this.historyPage));
        if (!result.success) throw new Error('No se pudo cargar el historial');
        const history = result.data.items;
        if (!pane.isConnected) return;
        pane.innerHTML = history.length ? `<div class="timeline">${history.map(item =>
          `<div class="timeline-item"><div class="timeline-time">${DateHelper.format(item.timestamp,'HH:MM')}</div><div class="timeline-content">${escapeHtml(item.action)}</div><div class="timeline-date">${DateHelper.format(item.timestamp,'DD/MM/YYYY')}</div></div>`).join('')}</div>` : '<p>Sin historial</p>';
        this.appendReadPagination(pane,this.historyPage,result.data.hasMore,page=>{this.historyPage=page;this.historyLoaded=false;void this.loadHistoryTab();});
        this.historyLoaded = true;
        import('../../services/InstructorChangeFeedback.js').then(module=>module.renderAdminInstructorFeedback(this.props.studentId,pane)).catch(error=>console.warn('Seguimiento:',error.message));
      } catch (error) {
        if (!pane.isConnected) return;
        pane.textContent = 'No se pudo cargar el historial. ';
        const retry = document.createElement('button');
        retry.className = 'btn btn-secondary'; retry.textContent = 'Reintentar';
        retry.onclick = () => this.loadHistoryTab(); pane.appendChild(retry);
      } finally {
        this.historyLoadPromise = null;
        if (pane.isConnected) pane.removeAttribute('aria-busy');
      }
    })();
    return this.historyLoadPromise;
  }

  async loadDocumentsTab() {
    if (this.documentsLoaded || this.documentsLoadPromise) return this.documentsLoadPromise;
    this.bloodCardScanner?.dispose(); this.bloodCardScanner=null;
    this.bloodCardPreviewRequest=(this.bloodCardPreviewRequest||0)+1;
    if (this.bloodCardPreviewUrl) URL.revokeObjectURL(this.bloodCardPreviewUrl);
    this.bloodCardPreviewUrl=null;
    const pane = document.querySelector('.tab-pane[data-tab="documents"]');
    if (!pane) return;
    pane.setAttribute('aria-busy','true');
    pane.textContent = 'Cargando documentos...';
    this.documentsLoadPromise = (async () => {
      try {
        const result = await this.readSection('documents', () => apiClient.get('/students/' + encodeURIComponent(this.props.studentId) + '/documents?metadata=true'));
        if (!result.success) throw new Error(result.error || 'No se pudieron cargar los documentos.');
        if (!pane.isConnected) return;
        const template = document.createElement('template');
        template.innerHTML = this.renderDocumentsPane(result.data.filter(document => document.type !== 'foto'));
        pane.replaceChildren(...template.content.querySelector('[data-tab="documents"]').childNodes);
        this.setupDocumentListeners(this.props.studentId);
        this.documentsLoaded = true;
      } catch (error) {
        if (!pane.isConnected) return;
        pane.textContent = error.message || 'No se pudieron cargar los documentos.';
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary'; retry.textContent = 'Reintentar';
        retry.addEventListener('click', () => this.loadDocumentsTab());
        pane.append(retry);
      } finally {
        pane.removeAttribute('aria-busy');
        this.documentsLoadPromise = null;
      }
    })();
    return this.documentsLoadPromise;
  }

  setupDocumentListeners(studentId) {
    document.getElementById('profile-scan-missing-blood-card')?.addEventListener('click', () => {
      if (!authService.can('DOCUMENT_UPDATE')) return;
      const host = document.getElementById('profile-blood-card-scanner');
      if (!host || host.querySelector('[data-local-scanner-dialog]')) return;
      this.bloodCardScanner = openScannerDeviceDialog({ container:host,photos:true,bloodOnly:true,
        onBloodCard:fileUrl => this.previewBloodCardAppend(studentId,fileUrl),
        onInvalidate:() => { this.bloodCardPreviewRequest=(this.bloodCardPreviewRequest||0)+1; this.bloodCardPreviewUrl && URL.revokeObjectURL(this.bloodCardPreviewUrl); this.bloodCardPreviewUrl=null; document.querySelector('[data-profile-card-preview]')?.remove(); },
      });
    });
    document.querySelector('[data-scanner-test]')?.addEventListener('click', () => {
      if (authService.can('DOCUMENT_CREATE')) openScannerDeviceDialog({photos:true});
    });
    document.getElementById('profile-cedula-bachiller')?.addEventListener('change', async event => {
      const checkbox = event.currentTarget;
      if (!checkbox.checked) return;
      checkbox.disabled = true;
      try {
        const response = await ApiService.createDocument(studentId, {
          type: 'certificado_bachiller', cedulaIndicatesBachiller: true,
        });
        if (!response.success) throw new Error(response.error || 'No se pudo guardar la confirmacion.');
        const status = document.getElementById('profile-study-document-status');
        if (status) status.innerHTML = this.renderDocumentUpload(
          'certificado_bachiller', 'Certificado de estudio', 'application/pdf,image/*',
          [{ ...response.data, type: 'certificado_bachiller' }],
        );
        window.dispatchEvent(new CustomEvent('erp:dataChanged', {
          detail: { collection: 'documents', action: 'upload' },
        }));
      } catch (error) {
        checkbox.checked = false;
        checkbox.disabled = false;
        alert(error.message || 'No se pudo guardar la confirmacion.');
      }
    });

    document.querySelectorAll('.document-upload-input').forEach(input => {
      input.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          alert('El archivo no puede superar 5 MB.');
          event.target.value = '';
          return;
        }
        try {
          const fileUrl = await this.readFileAsDataUrl(file);
          const response = await ApiService.createDocument(studentId, {
            type: event.target.dataset.documentType,
            name: file.name,
            fileUrl,
          });
          if (!response.success) throw new Error('No se pudo guardar el documento');
          window.dispatchEvent(new CustomEvent('erp:dataChanged', { detail: { collection: 'documents', action: 'upload' } }));
        } catch (error) {
          alert(error.message || 'No se pudo cargar el documento.');
        }
      });
    });

    document.querySelectorAll('.replace-document-input').forEach(input => {
      input.addEventListener('change', async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          alert('El archivo no puede superar 5 MB.');
          event.target.value = '';
          return;
        }
        try {
          event.target.disabled = true;
          const fileUrl = await this.readFileAsDataUrl(file);
          const response = await ApiService.createDocument(studentId, {
            type: event.target.dataset.documentType,
            name: file.name,
            fileUrl,
          });
          if (!response.success) throw new Error('No se pudo reemplazar el documento.');
          window.history.replaceState(null, null, `/student-profile/${studentId}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch (error) {
          event.target.disabled = false;
          alert(error.message || 'No se pudo reemplazar el documento.');
        }
      });
    });

    document.querySelectorAll('.delete-document-btn').forEach(button => {
      button.addEventListener('click', async () => {
        const name = button.dataset.documentName || 'este documento';
        if (!window.confirm(`¿Eliminar ${name} del expediente?`)) return;
        try {
          button.disabled = true;
          const response = await ApiService.deleteDocument(button.dataset.documentId);
          if (!response.success) throw new Error('No se pudo eliminar el documento.');
          window.history.replaceState(null, null, `/student-profile/${studentId}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch (error) {
          button.disabled = false;
          alert(error.message || 'No se pudo eliminar el documento.');
        }
      });
    });

    document.querySelector('.append-blood-card-input')?.addEventListener('change', async event => {
      const file = event.target.files?.[0];
      const status = document.querySelector('.append-blood-card-status');
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        if (status) status.textContent = 'El archivo no puede superar 5 MB.';
        event.target.value = '';
        return;
      }
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
        if (status) status.textContent = 'Selecciona un PDF, JPG o PNG.';
        event.target.value = '';
        return;
      }
      try {
        event.target.disabled = true;
        if (status) status.textContent = 'Actualizando el PDF consolidado...';
        const fileUrl = await this.readFileAsDataUrl(file);
        await this.previewBloodCardAppend(studentId,fileUrl);
        if (status) status.textContent = 'Vista previa lista. Guarda el documento combinado para completar el expediente.';
        event.target.disabled = false;
      } catch (error) {
        event.target.disabled = false;
        if (status) status.textContent = error.message || 'No se pudo agregar el carnet.';
      }
    });

    this.setupDocumentPreviews();
    this.setupCedulaPdfUpload(studentId);
    document.getElementById('mobile-blood-card-capture')?.addEventListener('click', () => {
      this.openBloodCardCompletionCapture(studentId);
    });
  }

  closeProfileModal(refresh = false) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.classList.remove('active');
    modal.innerHTML = '';
    if (refresh) {
      window.dispatchEvent(new CustomEvent('erp:dataChanged', {
        detail: { collection: 'student-profile', action: 'updated' },
      }));
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }

  openDisableStudentModal(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    const studentName = `${this.student?.firstName || ''} ${this.student?.lastName || ''}`.trim() || 'este estudiante';
    modal.innerHTML = `
      <div class="modal student-danger-modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div><h2>Inhabilitar estudiante</h2><p>${studentName}</p></div>
          <button type="button" class="modal-close" data-close-student-action>&times;</button>
        </div>
        <div class="modal-body">
          <p>El estudiante se oculta de los listados operativos y del instructor. Sus horarios se liberan y su acceso se desactiva. El expediente se conserva para habilitarlo desde el filtro Inhabilitados.</p>
          <div class="credential-error" id="student-action-error" hidden></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-student-action>Cancelar</button>
          <button type="button" class="btn btn-warning" id="confirm-disable-student">Inhabilitar estudiante</button>
        </div>
      </div>`;
    modal.classList.add('active');
    modal.querySelectorAll('[data-close-student-action]').forEach(button => button.addEventListener('click', () => this.closeProfileModal(false)));
    modal.querySelector('#confirm-disable-student')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      const errorBox = modal.querySelector('#student-action-error');
      button.disabled = true;
      button.textContent = 'Inhabilitando...';
      const result = await StudentService.disableStudent(studentId);
      if (!result.success) {
        button.disabled = false;
        button.textContent = 'Inhabilitar estudiante';
        if (errorBox) {
          errorBox.hidden = false;
          errorBox.textContent = result.error || 'No se pudo inhabilitar el estudiante.';
        }
        return;
      }
      this.closeProfileModal(true);
    });
  }

  openDeleteStudentModal(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    const studentName = `${this.student?.firstName || ''} ${this.student?.lastName || ''}`.trim() || 'este estudiante';
    const cedula = this.student?.cedula || this.student?.identification || '';
    modal.innerHTML = `
      <div class="modal student-danger-modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div><h2>Eliminar estudiante</h2><p>${studentName}</p></div>
          <button type="button" class="modal-close" data-close-student-action>&times;</button>
        </div>
        <div class="modal-body">
          <p>Esta accion elimina el expediente, matriculas, pagos, horarios, sesiones practicas y cuenta de portal asociada.</p>
          <label class="form-group">
            <span>Para confirmar escribe la cedula del estudiante</span>
            <input class="form-input" id="delete-student-confirmation" autocomplete="off" placeholder="${cedula}">
          </label>
          <div class="credential-error" id="student-action-error" hidden></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-student-action>Cancelar</button>
          <button type="button" class="btn btn-danger" id="confirm-delete-student" disabled>Eliminar definitivamente</button>
        </div>
      </div>`;
    modal.classList.add('active');
    modal.querySelectorAll('[data-close-student-action]').forEach(button => button.addEventListener('click', () => this.closeProfileModal(false)));
    const input = modal.querySelector('#delete-student-confirmation');
    const confirmButton = modal.querySelector('#confirm-delete-student');
    input?.addEventListener('input', () => {
      confirmButton.disabled = String(input.value || '').replace(/\D/g, '') !== String(cedula || '').replace(/\D/g, '');
    });
    confirmButton?.addEventListener('click', async event => {
      const button = event.currentTarget;
      const errorBox = modal.querySelector('#student-action-error');
      button.disabled = true;
      button.textContent = 'Eliminando...';
      const result = await StudentService.deleteStudent(studentId);
      if (!result.success) {
        button.disabled = false;
        button.textContent = 'Eliminar definitivamente';
        if (errorBox) {
          errorBox.hidden = false;
          errorBox.textContent = result.error || 'No se pudo eliminar el estudiante.';
        }
        return;
      }
      window.history.pushState(null, null, '/students');
      window.dispatchEvent(new CustomEvent('erp:dataChanged', { detail: { collection: 'students', action: 'deleted' } }));
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  }

  async bindIndicationsEmail(studentId) {
    const button=document.getElementById('send-student-indications');
    const select=document.getElementById('indications-enrollment');
    const status=document.getElementById('indications-status');
    if(!button || !select || !status) return;
    let records=[],busy=false,available=false,cooldownTimer;
    const update=()=>{
      const record=records.find(row=>row.enrollment_id===select.value);
      const blocked=['PROCESSING','UNKNOWN'].includes(record?.status);
      const cooldown=record && Date.now()-new Date(record.created_at).getTime()<300000;
      clearTimeout(cooldownTimer);
      if(cooldown) cooldownTimer=setTimeout(()=>{if(button.isConnected) update();},Math.max(1,300001-(Date.now()-new Date(record.created_at).getTime())));
      button.disabled=busy || !available || !this.student.email || blocked || Boolean(cooldown);
      button.textContent=busy?'Enviando…':record?.status==='SENT'?'Reenviar horarios e indicaciones':'Enviar horarios e indicaciones';
      status.textContent=blocked?'Envío pendiente de revisión. No se repetirá automáticamente.':record?.status==='SENT'?`Último envío: ${new Date(record.completed_at).toLocaleString('es-EC')}.${cooldown?' Espera 5 minutos desde la última solicitud para reenviar.':''}`:cooldown?'Espera 5 minutos desde la última solicitud.':'Sin envío confirmado para esta matrícula.';
    };
    const load=async()=>{
      const result=await ApiService.getProfileIndications(studentId);
      if(!result.success) throw new Error(result.error || 'No se pudo consultar el estado del correo.');
      records=result.data || [];available=true;update();
    };
    select.addEventListener('change',update);
    button.addEventListener('click',async()=>{
      if(button.disabled || busy) return;
      busy=true;select.disabled=true;update();
      let message;
      try {
        const result=await ApiService.sendProfileIndications(studentId,select.value);
        if(!result.success) throw new Error(result.error || 'No se pudo confirmar el envío.');
        message='Correo aceptado para envío. Revisa también la carpeta de spam.';
      } catch(error) { message=error.message; }
      finally {
        busy=false;select.disabled=false;
        try { await load();status.textContent+=` ${message}`; }
        catch(error) { available=false;update();status.textContent=`${message} No se pudo actualizar el estado; vuelve a abrir el perfil antes de reintentar.`; }
      }
    });
    try { await load(); } catch(error) { status.textContent=error.message; }
  }

  async openResetStudentAccessModal(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.innerHTML = `
      <div class="modal student-access-modal" role="dialog" aria-modal="true" aria-labelledby="student-access-title">
        <div class="modal-header">
          <div><h2 id="student-access-title">Nueva contraseña temporal</h2><p>La sesión actual del estudiante se cerrará.</p></div>
          <button type="button" class="modal-close" data-close-student-access>&times;</button>
        </div>
        <div class="modal-body">
          <p>Genera una clave nueva y entrégasela únicamente al estudiante. Tendrá que cambiarla al iniciar sesión.</p>
          <div id="student-access-result"></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-student-access>Cancelar</button>
          <button type="button" class="btn btn-primary" id="confirm-reset-student-access">Generar contraseña</button>
        </div>
      </div>`;
    modal.classList.add('active');
    modal.querySelectorAll('[data-close-student-access]').forEach(button => button.addEventListener('click', () => this.closeProfileModal(false)));
    modal.querySelector('#confirm-reset-student-access')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = 'Generando...';
      const response = await StudentService.resetStudentAccess(studentId);
      if (!response.success) {
        button.disabled = false;
        button.textContent = 'Generar contraseña';
        modal.querySelector('#student-access-result').innerHTML = `<div class="credential-error">${response.error || 'No se pudo generar la contraseña.'}</div>`;
        return;
      }
      const credentials = response.data;
      modal.querySelector('#student-access-result').innerHTML = `
        <div class="credential-result">
          <span>Usuario</span><strong>${credentials.username}</strong>
          <span>Contraseña temporal</span><strong id="temporary-student-password">${credentials.temporaryPassword}</strong>
          <button type="button" class="btn btn-secondary" id="copy-student-credentials">Copiar credenciales</button>
        </div>`;
      button.remove();
      const cancel = modal.querySelector('.modal-footer [data-close-student-access]');
      if (cancel) cancel.textContent = 'Cerrar';
      modal.querySelector('#copy-student-credentials')?.addEventListener('click', async copyEvent => {
        await navigator.clipboard.writeText(`Usuario: ${credentials.username}\nContraseña temporal: ${credentials.temporaryPassword}`);
        copyEvent.currentTarget.textContent = 'Credenciales copiadas';
      });
    });
  }

  async openEditStudentModal(studentId) {
    if (!authService.can('STUDENT_UPDATE')) return;
    const editData = () => { window.history.pushState(null, null, `/students/new?edit=${encodeURIComponent(studentId)}`); window.dispatchEvent(new PopStateEvent('popstate')); };
    if (!authService.can('SCHEDULE_CHANGE')) { editData(); return; }
    const modal=document.getElementById('profile-action-modal');
    if (!modal) { editData(); return; }
    const name=`${this.student?.firstName || ''} ${this.student?.lastName || ''}`.trim();
    modal.innerHTML=`<section class="modal profile-edit-choice-modal" role="dialog" aria-modal="true" aria-labelledby="profile-edit-choice-title"><header class="modal-header"><div><h3 class="modal-title" id="profile-edit-choice-title">Editar estudiante</h3>${name?`<p class="profile-edit-choice-name">${escapeHtml(name)}</p>`:''}</div><button type="button" class="modal-close" data-close-modal aria-label="Cerrar">&times;</button></header><div class="modal-body profile-edit-choices"><button type="button" class="profile-edit-choice" data-edit-personal><span class="profile-edit-choice-icon"><i data-lucide="user-round-pen" aria-hidden="true"></i></span><span class="profile-edit-choice-label">Datos del estudiante</span><i data-lucide="chevron-right" aria-hidden="true"></i></button><button type="button" class="profile-edit-choice profile-edit-choice--schedule" data-edit-pending><span class="profile-edit-choice-icon"><i data-lucide="calendar-clock" aria-hidden="true"></i></span><span class="profile-edit-choice-label">Clases pendientes<small>Horario e instructor</small></span><i data-lucide="chevron-right" aria-hidden="true"></i></button></div><footer class="modal-footer"><button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button></footer></section>`;
    modal.classList.add('active');this.bindProfileModalClose(modal);
    modal.querySelector('[data-edit-personal]').onclick=editData;
    modal.querySelector('[data-edit-pending]').onclick=()=>this.openScheduleModal(studentId,{allowInitial:false,allowInstructorFeedback:true});
    window.lucide?.createIcons();
    modal.querySelector('[data-edit-personal]').focus();
  }

  async openCourseRescheduleModal(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.innerHTML = '<div class="modal profile-reschedule-modal"><div class="modal-body">Consultando cursos e instructores disponibles…</div></div>';
    try {
      const currentResult = await ApiService.getStudentScheduleChangeOptions(studentId);
      const current = currentResult.success ? currentResult.data : null;
      if (!current) throw new Error(currentResult.error || 'No se encontró el curso actual.');
      if (!current.canRescheduleCourse) throw new Error('Este curso solo puede reagendarse hasta dos dias habiles despues de su inicio.');
      const optionsResult = await ApiService.getCourseEnrollmentOptions({
        branch_id: current.branchId,
        course_id: current.courseId,
        modality: current.modality || 'normal',
        reschedule_from_start_date: current.startDate,
      });
      const currentInstructorIds = new Set((current.currentAssignments || []).map(assignment => String(assignment.instructorId)));
      const cycles = (optionsResult.success ? optionsResult.data : [])
        .filter(cycle => cycle.startDate >= current.startDate
          && (String(cycle.id) !== String(current.id)
            || (cycle.instructors || []).some(instructor => !currentInstructorIds.has(String(instructor.id)))))
        .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
      modal.innerHTML = `
        <div class="modal profile-reschedule-modal">
          <div class="modal-header"><div><h3 class="modal-title">Reagendar curso</h3><p class="card-subtitle">Curso actual: ${current.code} · inicia ${current.startDate}</p></div><button class="modal-close" data-close-modal>×</button></div>
          <div class="modal-body">
            ${cycles.length ? `<div class="profile-reschedule-fields">
              <label class="form-group"><span class="form-label">Nuevo curso *</span><select class="form-input" id="reschedule-cycle-select">${cycles.map(cycle => `<option value="${cycle.id}">${cycle.code} · ${cycle.startDate} al ${cycle.endDate}</option>`).join('')}</select></label>
              <label class="form-group"><span class="form-label">Instructor *</span><select class="form-input" id="reschedule-instructor-select"></select></label>
            </div><div id="reschedule-schedule-options"></div>
            <label class="form-group"><span class="form-label">Motivo del reagendamiento *</span><textarea class="form-textarea" id="reschedule-reason" rows="3" maxlength="1000" placeholder="Ejemplo: emergencia familiar; no podrá iniciar en la fecha prevista."></textarea></label>` : '<div class="alert alert-warning">No existen cursos próximos con disponibilidad para reagendar.</div>'}
            <div class="form-error" id="reschedule-error"></div>
          </div>
          <div class="modal-footer"><button class="btn btn-secondary" data-close-modal>Cancelar</button><button class="btn btn-primary" id="confirm-course-reschedule" ${cycles.length ? '' : 'disabled'}>Confirmar reagendamiento</button></div>
        </div>`;
      this.bindProfileModalClose(modal);
      if (!cycles.length) return;
      const cycleSelect = modal.querySelector('#reschedule-cycle-select');
      const instructorSelect = modal.querySelector('#reschedule-instructor-select');
      const optionsHost = modal.querySelector('#reschedule-schedule-options');
      let selectedCycle = null;
      const renderInstructors = async () => {
        selectedCycle = cycles.find(cycle => String(cycle.id) === cycleSelect.value) || cycles[0];
        instructorSelect.innerHTML = (selectedCycle.instructors || []).map(instructor => `<option value="${instructor.id}">${instructor.name}</option>`).join('');
        instructorSelect.disabled = !instructorSelect.options.length;
        await renderAvailability();
      };
      const renderAvailability = async () => {
        optionsHost.innerHTML = '<div class="schedule-empty">Consultando disponibilidad…</div>';
        const instructorId = instructorSelect.value;
        if (!instructorId) { optionsHost.innerHTML = '<div class="schedule-empty">Este curso no tiene instructores disponibles.</div>'; return; }
        const result = await ApiService.getCourseEnrollmentOptions({branch_id:current.branchId,course_id:current.courseId,modality:current.modality||'normal',instructor_id:instructorId,reschedule_from_start_date:current.startDate});
        const availableCycle = (result.success ? result.data : []).find(cycle => String(cycle.id) === String(selectedCycle.id));
        const slots = (availableCycle?.slots || []).map(slot => {
          const dates = Object.entries(slot.occupancyByDate || {});
          const available = dates.length >= Number(availableCycle.durationBusinessDays || dates.length) && dates.every(([,day]) => Number(day.available || 0) > 0);
          return {slot,dates,available};
        });
        optionsHost.innerHTML = `<section class="profile-reschedule-availability"><h4>Horarios disponibles</h4><p>Solo se habilitan filas libres durante todos los días del nuevo curso.</p><div class="profile-initial-slot-grid">${slots.map(({slot,dates,available}) => `<button type="button" class="schedule-option reschedule-slot ${available?'':'disabled'}" ${available?'':'disabled'} data-slot='${JSON.stringify({startTime:slot.startTime,endTime:slot.endTime,dates:dates.map(([date])=>date)}).replace(/'/g,'&#39;')}'><strong>${slot.startTime} - ${slot.endTime}</strong><span class="schedule-option-status ${available?'available':'full'}">${available?'Disponible':'Ocupado'}</span></button>`).join('') || '<div class="schedule-empty">No hay horarios configurados.</div>'}</div></section>`;
        optionsHost.querySelectorAll('.reschedule-slot:not(.disabled)').forEach(button => button.addEventListener('click',()=>{optionsHost.querySelectorAll('.reschedule-slot').forEach(item=>item.classList.remove('selected'));button.classList.add('selected');}));
      };
      cycleSelect.addEventListener('change', renderInstructors);
      instructorSelect.addEventListener('change', renderAvailability);
      await renderInstructors();
      modal.querySelector('#confirm-course-reschedule')?.addEventListener('click', async event => {
        const selected = optionsHost.querySelector('.reschedule-slot.selected');
        const reason = modal.querySelector('#reschedule-reason')?.value.trim() || '';
        const errorHost = modal.querySelector('#reschedule-error');
        if (!selected) { errorHost.textContent='Selecciona un horario disponible.'; return; }
        if (!reason) { errorHost.textContent='Escribe el motivo del reagendamiento.'; return; }
        const slot = JSON.parse(selected.dataset.slot);
        const button = event.currentTarget;
        try {
          button.disabled=true;button.textContent='Reagendando…';errorHost.textContent='';
          const response = await ApiService.reserveCourseCycleSchedule({studentId,preferredInstructorId:instructorSelect.value,rescheduleFromCycleId:current.id,rescheduleReason:reason,schedulePlan:{rotation:false,practicalMode:'classes',theorySchedule:current.theorySchedule,selections:slot.dates.map(date=>({cycleId:selectedCycle.id,date,time:`${slot.startTime} - ${slot.endTime}`}))}});
          if(!response.success)throw new Error(response.error||'No se pudo reagendar el curso.');
          this.closeProfileModal(true);
        } catch(error) { button.disabled=false;button.textContent='Confirmar reagendamiento';errorHost.textContent=error.message||'No se pudo reagendar el curso.'; }
      });
    } catch (error) {
      modal.innerHTML = `<div class="modal profile-reschedule-modal"><div class="modal-header"><h3 class="modal-title">Reagendar curso</h3><button class="modal-close" data-close-modal>×</button></div><div class="modal-body"><div class="form-error">${error.message}</div></div><div class="modal-footer"><button class="btn btn-secondary" data-close-modal>Cerrar</button></div></div>`;
      this.bindProfileModalClose(modal);
    }
  }

  openPaymentModal({ studentId, cedula, balance }) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal || balance <= 0) return;
    modal.innerHTML = `
      <div class="modal" style="max-width: 520px;">
        <div class="modal-header">
          <h3 class="modal-title">Procesar pago</h3>
          <button class="modal-close" data-close-modal>×</button>
        </div>
        <div class="modal-body">
          <p style="margin-top:0">Saldo pendiente: <strong>$${balance.toFixed(2)}</strong></p>
          <form id="profile-payment-form">
            <div class="form-group">
              <label class="form-label">Monto a cobrar</label>
              <input class="form-input" name="amount" type="number" min="0.01" max="${balance}" step="0.01" value="${balance.toFixed(2)}" required>
            </div>
            <div class="form-group">
              <label class="form-label">Método de pago</label>
              <select class="form-input" name="method" required>
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="tarjeta">Tarjeta</option>
              </select>
            </div>
            <div class="form-group" id="profile-payment-reference-group" hidden>
              <label class="form-label required">N&uacute;mero de comprobante / transferencia</label>
              <input class="form-input" name="reference" maxlength="120" placeholder="N&uacute;mero del comprobante">
            </div>
            <div class="form-group" id="profile-payment-card-batch-group" hidden>
              <label class="form-label required">Lote de tarjeta</label>
              <input class="form-input" name="cardBatch" maxlength="80" placeholder="Ej. 000123">
            </div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button class="btn btn-primary" id="profile-pay-submit">Registrar pago</button>
        </div>
      </div>
    `;
    modal.classList.add('active');
    this.bindProfileModalClose(modal);
    const form = modal.querySelector('#profile-payment-form');
    const methodInput = form?.elements.method;
    const referenceGroup = modal.querySelector('#profile-payment-reference-group');
    const referenceInput = form?.elements.reference;
    const cardBatchGroup = modal.querySelector('#profile-payment-card-batch-group');
    const cardBatchInput = form?.elements.cardBatch;
    const updatePaymentFields = () => {
      const method = String(methodInput?.value || '').toLowerCase();
      const isTransfer = method === 'transferencia';
      const isCard = method === 'tarjeta';
      referenceGroup.hidden = !isTransfer;
      referenceInput.required = isTransfer;
      cardBatchGroup.hidden = !isCard;
      cardBatchInput.required = isCard;
      if (!isTransfer) referenceInput.value = '';
      if (!isCard) cardBatchInput.value = '';
    };
    methodInput?.addEventListener('change', updatePaymentFields);
    updatePaymentFields();

    modal.querySelector('#profile-pay-submit')?.addEventListener('click', async () => {
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      const amount = Number(values.get('amount'));
      if (amount > balance) {
        alert(`El monto no puede superar el saldo pendiente de $${balance.toFixed(2)}.`);
        return;
      }
      const submit = modal.querySelector('#profile-pay-submit');
      submit.disabled = true;
      submit.textContent = 'Registrando…';
      const result = await PaymentService.registerPayment({
        studentId,
        cedula,
        amount,
        method: values.get('method'),
        reference: values.get('reference'),
        cardBatch: values.get('cardBatch'),
        cashier: JSON.parse(sessionStorage.getItem('erp_session') || '{}').username || 'caja',
        notify: false,
      });
      if (!result.success) {
        submit.disabled = false;
        submit.textContent = 'Registrar pago';
        alert(result.error || 'No se pudo registrar el pago.');
        return;
      }
      if (result.pendingTransfer) {
        alert('La transferencia se registro y permanecera pendiente hasta su verificacion.');
        this.closeProfileModal(true);
        return;
      }
      await this.showReceiptInProfileModal(result.receipt?.id);
    });
  }

  openVoidPaymentModal({ paymentId, amount }) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal || !paymentId) return;
    modal.innerHTML = `
      <div class="modal" style="max-width: 520px;">
        <div class="modal-header">
          <h3 class="modal-title">Anular pago</h3>
          <button type="button" class="modal-close" data-close-modal>&times;</button>
        </div>
        <div class="modal-body">
          <p style="margin-top:0">Solicitarás anular el movimiento de <strong>$${amount.toFixed(2)}</strong>. El saldo no cambiará hasta que el Administrador de Sucursal lo apruebe.</p>
          <form id="void-payment-form">
            <div class="form-group">
              <label class="form-label required">Motivo de la anulación</label>
              <textarea class="form-textarea" name="reason" minlength="5" required
                placeholder="Ej.: valor ingresado incorrectamente"></textarea>
            </div>
          </form>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button type="button" class="btn btn-danger" id="void-payment-submit">Enviar solicitud</button>
        </div>
      </div>
    `;
    modal.classList.add('active');
    this.bindProfileModalClose(modal);
    modal.querySelector('#void-payment-submit')?.addEventListener('click', async () => {
      const form = modal.querySelector('#void-payment-form');
      if (!form.reportValidity()) return;
      const submit = modal.querySelector('#void-payment-submit');
      const reason = String(new FormData(form).get('reason') || '').trim();
      submit.disabled = true;
      submit.textContent = 'Enviando…';
      try {
        const result = await ApiService.cancelPayment(paymentId, reason);
        if (!result.success) throw new Error(result.error || 'No se pudo anular el pago.');
        this.closeProfileModal(true);
      } catch (error) {
        submit.disabled = false;
        submit.textContent = 'Enviar solicitud';
        alert(error.message || 'No se pudo anular el pago.');
      }
    });
  }

  async showReceiptInProfileModal(receiptId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal || !receiptId) {
      this.closeProfileModal(true);
      return;
    }
    try {
      const result = await ApiService.getReceiptPrintHTML(receiptId);
      if (!result.success || !result.html) throw new Error('Comprobante no disponible');
      modal.innerHTML = `
        <div class="modal" style="max-width: 520px;">
          <div class="modal-header"><h3 class="modal-title">Comprobante de pago</h3><button class="modal-close" data-close-modal>×</button></div>
          <div class="modal-body">${result.html}</div>
          <div class="modal-footer">
            <button class="btn btn-secondary" data-close-modal>Cerrar</button>
            <button class="btn btn-primary" id="profile-receipt-print">Imprimir comprobante</button>
          </div>
        </div>
      `;
      this.bindProfileModalClose(modal, true);
      modal.querySelector('#profile-receipt-print')?.addEventListener('click', () => {
        const printWindow = window.open('', '_blank', 'width=460,height=720');
        if (!printWindow) {
          alert('El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e intenta nuevamente.');
          return;
        }
        printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Voucher de pago</title><style>body{margin:0;padding:18px;background:#fff}.receipt{max-width:340px!important}@page{size:80mm auto;margin:5mm}@media print{body{padding:0}}</style></head><body>${result.html}<script>window.onload=()=>{window.print();window.onafterprint=()=>window.close()}<\/script></body></html>`);
        printWindow.document.close();
      });
    } catch (error) {
      alert('El pago fue registrado, pero no se pudo cargar el comprobante.');
      this.closeProfileModal(true);
    }
  }

  bindProfileModalClose(modal, refreshOnClose = false) {
    modal.querySelectorAll('[data-close-modal]').forEach(button => {
      button.addEventListener('click', () => this.closeProfileModal(refreshOnClose));
    });
    modal.onclick = event => {
      if (event.target === modal) this.closeProfileModal(refreshOnClose);
    };
  }

  async openTheoryScheduleModal(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.innerHTML = '<div class="modal"><div class="modal-body">Consultando horarios de teor&iacute;a...</div></div>';
    modal.classList.add('active');
    try {
      const student = this.student || {};
      const enrollment = (student.enrollments || []).find(item => item.status === 'activo')
        || (student.enrollments || [])[0];
      if (!enrollment || !student.branchId) throw new Error('El estudiante no tiene una matrícula activa.');
      const response = await ApiService.getTheoryEnrollmentOptions({
        branch_id: student.branchId,
        course_id: enrollment.course_id,
      });
      const options = response.success ? response.data || [] : [];
      const current = this.studentSchedule?.theory || {};
      const currentSelection = current.modality === 'presencial_intensivo'
        ? (String(current.startTime || '').slice(0, 5) >= '13:00' ? 'presencial_intensivo_13' : 'presencial_intensivo_08')
        : current.modality || 'por_confirmar';
      const dateLabel = value => value ? DateHelper.format(`${String(value).slice(0, 10)}T12:00:00`, 'DD/MM/YYYY') : '';
      const renderOption = option => {
        const startDate = option.full ? option.nextAvailableStartDate : option.startDate;
        const endDate = option.full ? option.nextAvailableEndDate : option.endDate;
        const available = Number(option.full ? option.nextAvailable : option.available);
        return `<label class="enrollment-modality-button ${option.unavailable ? 'theory-capacity-unavailable' : ''}">
          <input type="radio" name="profileTheoryChange" value="${escapeHtml(option.value)}"
            ${option.value === currentSelection ? 'checked' : ''} ${option.unavailable ? 'disabled' : ''}>
          <strong>${escapeHtml(option.value === 'presencial_regular' ? 'Presencial · lunes a viernes' : option.startTime >= '13:00' ? 'Intensivo · turno de tarde' : 'Intensivo · turno de mañana')}</strong>
          <span>${option.unavailable ? escapeHtml(option.message || 'No disponible') : `${dateLabel(startDate)} al ${dateLabel(endDate)} · ${option.startTime}–${option.endTime} · ${available} cupos`}</span>
        </label>`;
      };
      modal.innerHTML = `
        <div class="modal profile-schedule-modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3 class="modal-title">Cambiar horario de teor&iacute;a</h3><button class="modal-close" data-close-modal>&times;</button></div>
          <div class="modal-body">
            <div class="theory-schedule-selector" id="profile-theory-change-options">
              <label class="enrollment-modality-button"><input type="radio" name="profileTheoryChange" value="por_confirmar" ${currentSelection === 'por_confirmar' ? 'checked' : ''}><strong>Por confirmar</strong><span>La modalidad se definir&aacute; despu&eacute;s</span></label>
              ${options.map(renderOption).join('')}
              <label class="enrollment-modality-button"><input type="radio" name="profileTheoryChange" value="virtual" ${currentSelection === 'virtual' ? 'checked' : ''}><strong>Teor&iacute;a virtual</strong><span>Sin horario fijo</span></label>
            </div>
            <div class="form-error" id="profile-theory-change-error"></div>
          </div>
          <div class="modal-footer"><button class="btn btn-secondary" data-close-modal>Cancelar</button><button class="btn btn-primary" id="confirm-profile-theory-change">Guardar teor&iacute;a</button></div>
        </div>`;
      this.bindProfileModalClose(modal);
      const host = modal.querySelector('#profile-theory-change-options');
      host.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
        host.querySelectorAll('.enrollment-modality-button').forEach(label => label.classList.toggle('active', label.contains(input)));
      }));
      host.querySelector('input:checked')?.closest('.enrollment-modality-button')?.classList.add('active');
      modal.querySelector('#confirm-profile-theory-change')?.addEventListener('click', async event => {
        const selection = modal.querySelector('[name="profileTheoryChange"]:checked')?.value;
        const errorHost = modal.querySelector('#profile-theory-change-error');
        if (!selection) { errorHost.textContent = 'Selecciona un horario de teoría.'; return; }
        try {
          event.currentTarget.disabled = true;
          await ApiService.changeStudentTheory(studentId, selection);
          this.closeProfileModal(true);
        } catch (error) {
          event.currentTarget.disabled = false;
          errorHost.textContent = error.message || 'No se pudo cambiar el horario de teoría.';
        }
      });
    } catch (error) {
      modal.innerHTML = `<div class="modal"><div class="modal-header"><h3 class="modal-title">Cambiar horario de teor&iacute;a</h3><button class="modal-close" data-close-modal>&times;</button></div><div class="modal-body"><div class="form-error">${escapeHtml(error.message || 'No se pudieron cargar los horarios.')}</div></div></div>`;
      this.bindProfileModalClose(modal);
    }
  }

  async openScheduleModal(studentId, { allowInitial = false, allowInstructorFeedback = false } = {}) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.innerHTML = '<div class="modal"><div class="modal-body">Cargando horarios disponibles…</div></div>';
    modal.classList.add('active');
    try {
      return await this.openCourseCycleScheduleModal(studentId, modal, '', { allowInstructorFeedback });
      const result = await ApiService.getSchedules();
      const schedules = result.success ? result.data : [];
      const schedulesByDay = this.groupSchedulesByDay(schedules);
      modal.innerHTML = `
        <div class="modal" style="max-width: min(1180px, 94vw); width: 100%;">
          <div class="modal-header"><h3 class="modal-title">Horarios disponibles</h3><button class="modal-close" data-close-modal>×</button></div>
          <div class="modal-body">
            ${schedules.length ? `
              <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:1rem; align-items:start;">
                ${Object.entries(schedulesByDay).map(([day, daySchedules]) => `
                  <section style="border:1px solid var(--gray-200); border-radius:10px; overflow:hidden; background:#fff;">
                    <h4 style="margin:0; padding:.85rem; text-align:center; background:var(--primary); color:#fff; font-size:1rem;">${day}</h4>
                    <div style="padding:.7rem; display:grid; gap:.65rem;">
                      ${daySchedules.map(schedule => `
                        <article style="padding:.75rem; border:1px solid var(--gray-200); border-radius:7px; background:var(--gray-50);">
                          <strong style="display:block; margin-bottom:.35rem;">${schedule.time}</strong>
                          <small style="display:block; color:var(--primary); font-weight:600;">${schedule.course || 'Curso'}</small>
                          <small style="display:block; margin:.25rem 0 .5rem;">${schedule.instructor || 'Instructor por asignar'}</small>
                          <small style="display:block; margin-bottom:.65rem; font-weight:600;">${schedule.available}/${schedule.capacity} cupos</small>
                          <button class="btn btn-primary btn-block select-profile-schedule" data-schedule-id="${schedule.id}" ${Number(schedule.available) <= 0 ? 'disabled' : ''}>${Number(schedule.available) <= 0 ? 'Completo' : 'Seleccionar'}</button>
                        </article>
                      `).join('')}
                    </div>
                  </section>
                `).join('')}
              </div>
            ` : '<p>No hay horarios disponibles.</p>'}
          </div>
          <div class="modal-footer"><button class="btn btn-secondary" data-close-modal>Cerrar</button></div>
        </div>
      `;
      this.bindProfileModalClose(modal);
      modal.querySelectorAll('.select-profile-schedule').forEach(button => {
        button.addEventListener('click', async () => {
          button.disabled = true;
          const selection = await ApiService.selectSchedule(button.dataset.scheduleId, studentId);
          if (!selection.success) {
            button.disabled = false;
            alert(selection.error || 'No se pudo asignar el horario.');
            return;
          }
          this.closeProfileModal(true);
        });
      });
    } catch (error) {
      const hasNoCurrentSchedule = error?.status === 404
        && /horario asignado|curso vigente/i.test(error.message || '');
      if (hasNoCurrentSchedule && allowInitial) {
        return this.openInitialCourseScheduleModal(studentId, modal);
      }
      const message = hasNoCurrentSchedule
        ? 'No se puede cambiar el horario porque el estudiante todav&iacute;a no tiene instructor ni d&iacute;as pr&aacute;cticos asignados.'
        : (error.message || 'No se pudieron cargar los horarios.');
      modal.innerHTML = `<div class="modal"><div class="modal-header"><h3 class="modal-title">Cambiar horarios</h3><button class="modal-close" data-close-modal>&times;</button></div><div class="modal-body"><div class="form-error">${message}</div></div><div class="modal-footer"><button class="btn btn-secondary" data-close-modal>Cerrar</button></div></div>`;
      this.bindProfileModalClose(modal);
    }
  }

  async openInitialCourseScheduleModal(studentId, modal) {
    const student = this.student || {};
    const activeEnrollment = (student.enrollments || []).find(enrollment => enrollment.status === 'activo')
      || (student.enrollments || [])[0];
    if (!activeEnrollment || !student.branchId) {
      throw new Error('El estudiante no tiene una matrícula activa o una sucursal asignada.');
    }

    const courseLabel = String(student.course || '').toLowerCase();
    const vehicleType = /moto|motocicleta|clase a/.test(courseLabel) ? 'moto' : 'carro';
    const filters = { branch_id: student.branchId, vehicle_type: vehicleType };
    const [normalResult, intensiveResult] = await Promise.all([
      ApiService.getCourseEnrollmentOptions({ ...filters, modality: 'normal' }),
      ApiService.getCourseEnrollmentOptions({ ...filters, modality: 'intensivo' }),
    ]);
    const cycles = [
      ...(normalResult.success ? normalResult.data || [] : []),
      ...(intensiveResult.success ? intensiveResult.data || [] : []),
    ];

    modal.innerHTML = `
      <div class="modal profile-schedule-modal">
        <div class="modal-header">
          <div>
            <h3 class="modal-title">Asignar horario inicial</h3>
            <p style="margin:.25rem 0 0;color:var(--gray-600);">${student.firstName || ''} ${student.lastName || ''} · ${student.course || 'Curso'}</p>
          </div>
          <button class="modal-close" data-close-modal>×</button>
        </div>
        <div class="modal-body">
          ${cycles.length ? `
            <p style="margin-top:0;">Selecciona una hora. Se reservará el mismo bloque durante todos los días del curso.</p>
            <div class="profile-initial-cycles">
              ${cycles.map(cycle => this.renderInitialCycleOption(cycle)).join('')}
            </div>
            <div class="form-group" style="margin-top:1rem;">
              <label class="form-label">Horario de teoría *</label>
              <div class="theory-schedule-selector" id="profile-theory-options"></div>
            </div>
            <div class="form-group" style="margin-top:1rem;">
              <label class="form-label" for="profile-initial-schedule-notes">Observaciones <small>(opcional)</small></label>
              <textarea class="form-textarea" id="profile-initial-schedule-notes" rows="3" maxlength="500" placeholder="Ejemplo: detalle especial, referencia interna o novedad del horario.">${escapeHtml(student.notes || '')}</textarea>
            </div>
          ` : '<div class="student-empty">No hay un próximo curso disponible para esta sucursal.</div>'}
          <div class="form-error" id="profile-schedule-error"></div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button class="btn btn-primary" id="confirm-initial-profile-schedule" ${cycles.length ? '' : 'disabled'}>Asignar horario</button>
        </div>
      </div>
    `;
    this.bindProfileModalClose(modal);
    if (!cycles.length) return;

    const theoryHost = modal.querySelector('#profile-theory-options');
    const renderTheoryOptions = cycle => {
      const options = cycle?.theoryOptions || { regular: true, saturday: true, virtual: true };
      const items = [];
      if (options.regular !== false) items.push('<label class="enrollment-modality-button"><input type="radio" name="profileTheorySchedule" value="presencial_regular"><strong>Presencial · lunes a viernes</strong><span>18:00 a 20:00</span></label>');
      if (options.saturday !== false) items.push('<label class="enrollment-modality-button"><input type="radio" name="profileTheorySchedule" value="presencial_intensivo"><strong>Presencial · sábado</strong><span>08:00 a 12:30</span></label>');
      if (options.virtual !== false) items.push('<label class="enrollment-modality-button"><input type="radio" name="profileTheorySchedule" value="virtual"><strong>Teoría virtual</strong><span>Sin horario fijo</span></label>');
      theoryHost.innerHTML = items.join('');
      theoryHost.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
        theoryHost.querySelectorAll('.enrollment-modality-button').forEach(label => label.classList.toggle('active', label.contains(input)));
      }));
    };
    renderTheoryOptions(cycles[0]);

    modal.querySelectorAll('[data-initial-schedule]').forEach(button => {
      button.addEventListener('click', () => {
        this.selectInitialProfileScheduleRow(modal, button);
        const cycle = cycles.find(item => item.id === button.dataset.cycleId);
        renderTheoryOptions(cycle);
        modal.querySelector('#profile-schedule-error').textContent = '';
      });
    });
    modal.querySelectorAll('.calendar-window-btn').forEach(button => {
      button.addEventListener('click', () => this.shiftProfileCalendarWindow(button.closest('.enrollment-calendar'), Number(button.dataset.direction)));
    });
    modal.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateProfileCalendarWindow(calendar));

    modal.querySelector('#confirm-initial-profile-schedule')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      const selected = modal.querySelector('[data-initial-schedule].selected');
      const theorySchedule = modal.querySelector('[name="profileTheorySchedule"]:checked')?.value;
      const errorHost = modal.querySelector('#profile-schedule-error');
      errorHost.textContent = '';
      if (!selected) {
        errorHost.textContent = 'Selecciona una hora disponible.';
        return;
      }
      if (!theorySchedule) {
        errorHost.textContent = 'Selecciona el horario de teoría.';
        return;
      }
      try {
        const cycle = cycles.find(item => item.id === selected.dataset.cycleId);
        const slot = (cycle?.slots || []).find(item => item.startTime === selected.dataset.startTime && item.endTime === selected.dataset.endTime);
        const requiredClasses = Math.max(Number(cycle?.durationBusinessDays) || 0, 1);
        const dates = Object.entries(slot?.occupancyByDate || {})
          .filter(([, availability]) => Number(availability.available) > 0)
          .map(([date]) => date)
          .sort()
          .slice(0, requiredClasses);
        if (dates.length !== requiredClasses) throw new Error('Esa hora ya no tiene cupo durante todos los días del curso.');
        const time = `${slot.startTime} - ${slot.endTime}`;
        const schedulePlan = {
          rotation: false,
          theorySchedule,
          selections: dates.map(date => ({
            id: `cycle:${cycle.id}:${slot.startTime}-${slot.endTime}`,
            cycleId: cycle.id,
            time,
            date,
            course: cycle.vehicleType,
          })),
        };
        button.disabled = true;
        button.textContent = 'Asignando...';
        const notes = modal.querySelector('#profile-initial-schedule-notes')?.value.trim() || '';
        if (notes !== String(student.notes || '').trim()) {
          const notesResponse = await ApiService.updateStudent(studentId, { notes });
          if (!notesResponse.success) throw new Error(notesResponse.error || 'No se pudo guardar la observación.');
          this.student.notes = notes;
        }
        const response = await ApiService.reserveCourseCycleSchedule({ studentId, schedulePlan });
        if (!response.success) throw new Error(response.error || 'No se pudo asignar el horario.');
        this.closeProfileModal(true);
      } catch (error) {
        button.disabled = false;
        button.textContent = 'Asignar horario';
        errorHost.textContent = error.message || 'No se pudo asignar el horario.';
      }
    });
  }

  selectInitialProfileScheduleRow(modal, button) {
    modal.querySelectorAll('[data-initial-schedule]').forEach(item => {
      const sameRow = item.dataset.cycleId === button.dataset.cycleId
        && item.dataset.startTime === button.dataset.startTime
        && item.dataset.endTime === button.dataset.endTime;
      item.classList.toggle('selected', sameRow && !item.disabled);
    });
  }

  renderInitialCycleOption(cycle) {
    const dateKeys = [...new Set((cycle.slots || []).flatMap(slot => Object.keys(slot.occupancyByDate || {})))].sort();
    const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
    const days = dateKeys.map(date => {
      const parsed = new Date(`${date}T12:00:00`);
      return { date, name: dayNames[parsed.getDay()], label: date.slice(5).split('-').reverse().join('/') };
    });
    const slots = [...(cycle.slots || [])].sort((first, second) => String(first.startTime).localeCompare(String(second.startTime)));
    const rows = slots.map(slot => {
      const dates = Object.entries(slot.occupancyByDate || {});
      const required = Math.max(Number(cycle.durationBusinessDays) || 0, 1);
      const availableDates = dates.filter(([, item]) => Number(item.available || 0) > 0);
      const available = availableDates.length >= required
        ? Math.min(...availableDates.map(([, item]) => Number(item.available || 0)))
        : 0;
      return `
        <button type="button" class="enrollment-calendar-time profile-initial-time ${available > 0 ? '' : 'disabled'}"
          data-initial-schedule data-cycle-id="${cycle.id}" data-start-time="${slot.startTime}" data-end-time="${slot.endTime}"
          ${available > 0 ? '' : 'disabled'}>
          ${slot.startTime} - ${slot.endTime}
        </button>
        ${days.map((day, dayIndex) => {
          const occupancy = slot.occupancyByDate?.[day.date] || {};
          const dayAvailable = Number(occupancy.available || 0);
          const selectable = available > 0 && dayAvailable > 0;
          return `<button type="button" class="schedule-option profile-initial-calendar-cell ${selectable ? '' : 'disabled'}"
            data-initial-schedule data-cycle-id="${cycle.id}" data-start-time="${slot.startTime}" data-end-time="${slot.endTime}"
            data-date="${day.date}" data-day-index="${dayIndex}" ${selectable ? '' : 'disabled'}>
            <span class="schedule-option-status ${selectable ? 'available' : 'full'}">${selectable ? `${dayAvailable} cupo${dayAvailable === 1 ? '' : 's'}` : 'Completo'}</span>
          </button>`;
        }).join('')}`;
    }).join('');
    return `
      <section class="profile-initial-cycle enrollment-calendar" data-day-window-start="0" data-day-count="${days.length}">
        <div class="profile-initial-cycle-head enrollment-calendar-head">
          <div><strong>${cycle.modality === 'intensivo' ? 'Intensivo' : 'Normal'} · ${cycle.code}</strong><span>${cycle.startDate} al ${cycle.endDate}</span></div>
          <div class="calendar-window-controls">
            <button type="button" class="calendar-window-btn" data-direction="-1" aria-label="Dias anteriores">&lt;</button>
            <span class="calendar-window-label"></span>
            <button type="button" class="calendar-window-btn" data-direction="1" aria-label="Dias siguientes">&gt;</button>
          </div>
        </div>
        <div class="schedule-rotation-message">Selecciona una hora para aplicarla a todos los d&iacute;as disponibles del curso.</div>
        <div class="enrollment-calendar-grid" style="--cycle-count:${Math.min(days.length, 5)}">
          <div class="enrollment-calendar-heading">Hora</div>
          ${days.map((day, dayIndex) => `<div class="enrollment-calendar-heading" data-day-index="${dayIndex}"><strong>${day.name}</strong><span>${day.label}</span></div>`).join('')}
          ${rows}
        </div>
      </section>`;
  }

  async openCourseCycleScheduleModal(studentId, modal, instructorId = '', { allowInstructorFeedback = false } = {}) {
    const previousObservation=modal.querySelector('#profile-schedule-observation')?.value || '';
    const result = await ApiService.getStudentScheduleChangeOptions(studentId, instructorId);
    if (!modal.isConnected) return;
    const cycle = result.success ? result.data : null;
    if (cycle) {
      const today = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Guayaquil',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      cycle.currentAssignments = (cycle.currentAssignments || []).filter(item => item.canMove !== false && item.date >= today);
    }
    modal.innerHTML = `
      <div class="modal profile-schedule-modal">
        <div class="modal-header">
          <h3 class="modal-title">Cambiar horarios</h3>
          <button class="modal-close" data-close-modal>×</button>
        </div>
        <div class="modal-body">
          ${cycle ? `${this.renderCurrentPracticeAssignments(cycle)}${allowInstructorFeedback ? `<label class="form-group"><span class="form-label">Nuevo instructor para las clases pendientes</span><select class="form-input" id="pending-class-instructor" data-current-instructor-id="${escapeHtml(cycle.currentInstructorId || cycle.instructor?.id || '')}">${(cycle.instructors || [cycle.instructor]).map(item=>`<option value="${escapeHtml(item.id)}" ${String(item.id)===String(cycle.selectedInstructorId)?'selected':''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>` : `<p class="form-group"><span class="form-label">Instructor</span><strong>${escapeHtml(cycle.instructor?.name || cycle.currentAssignments?.find(item=>item.instructorName)?.instructorName || 'Sin instructor asignado')}</strong></p>`}${this.renderProfileScheduleCalendar(cycle)}
            <label class="profile-schedule-observation" for="profile-schedule-observation">
              <span>Observación del cambio <strong>*</strong></span>
              <textarea id="profile-schedule-observation" class="form-textarea" maxlength="1000" rows="3"
                placeholder="Escribe el motivo del cambio de horario..."></textarea>
              <small>Esta observación se guardará en el historial y se mostrará al instructor.</small>
            </label>` : `<p>${result.error || 'El estudiante no tiene un curso vigente con horario asignado.'}</p>`}
          <div class="form-error" id="profile-schedule-error"></div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-close-modal>Cerrar</button>
          <button class="btn btn-primary" id="confirm-profile-schedule" ${cycle ? '' : 'disabled'}>Guardar cambios</button>
        </div>
      </div>
    `;
    if (modal.querySelector('#profile-schedule-observation')) modal.querySelector('#profile-schedule-observation').value=previousObservation;
    this.bindProfileModalClose(modal);
    const destinationCalendar = modal.querySelector('.enrollment-calendar');
    if (destinationCalendar && cycle) destinationCalendar.dataset.pendingAssignments = JSON.stringify(cycle.currentAssignments);
    modal.querySelector('#pending-class-instructor')?.addEventListener('change',async event=>{
      const select=event.currentTarget;select.disabled=true;
      modal.querySelector('#confirm-profile-schedule').disabled=true;
      try {await this.openCourseCycleScheduleModal(studentId,modal,select.value,{allowInstructorFeedback});}
      catch(error){select.disabled=false;modal.querySelector('#profile-schedule-error').textContent=error.message||'No se pudo consultar la disponibilidad. Vuelve a elegir el instructor.';modal.querySelector('#confirm-profile-schedule').disabled=true;}
    });
    if (cycle) this.mountProfileScheduleModal(modal, studentId, { allowInstructorFeedback });
  }

  renderCurrentPracticeAssignments(cycle) {
    const assignments = cycle.currentAssignments || [];
    return `<section class="profile-current-practices"><h3>Próximas clases pendientes (${assignments.length})</h3><div class="profile-pending-calendar">${assignments.map(item => `<article><strong>${escapeHtml(item.date.split('-').reverse().join('/'))}</strong><span>${escapeHtml(item.startTime)} - ${escapeHtml(item.endTime)}</span><small>${escapeHtml(item.instructorName || 'Sin instructor')}</small></article>`).join('') || '<p>No hay clases pendientes para cambiar.</p>'}</div></section>`;
  }

  renderProfileScheduleCalendar(cycle) {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const availableDates = [...new Set([
      ...(cycle.currentAssignments || []).map(item => item.date),
      ...(cycle.slots || []).flatMap(slot => Object.keys(slot.occupancyByDate || {})),
    ])].filter(date => date >= today).sort();
    const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
    const days = availableDates.map(date => {
      const parsed = new Date(`${date}T12:00:00`);
      return { date, name: dayNames[parsed.getDay()], label: date.slice(5).split('-').reverse().join('/') };
    });
    const slots = [...(cycle.slots || [])]
      .sort((first, second) => String(first.startTime || '').localeCompare(String(second.startTime || '')));
    const instructorName = cycle.instructor?.name
      || (cycle.currentAssignments || []).find(item => item.instructorName)?.instructorName
      || '';
    return `
      <div class="enrollment-calendar" data-course="${cycle.vehicleType}" data-cycle-id="${cycle.id}" data-day-window-start="0" data-day-count="${days.length}">
        <div class="enrollment-calendar-head">
          <div>
            <strong>${cycle.course || (cycle.vehicleType === 'moto' ? 'Moto' : 'Automovil')} · ${cycle.code || ''}</strong>
            <span>Inicio ${cycle.startDate} · hasta ${cycle.endDate}</span>
          </div>
          <div class="calendar-toolbar">
            <div class="calendar-window-controls">
              <button type="button" class="calendar-window-btn" data-direction="-1" aria-label="Dias anteriores">&lt;</button>
              <span class="calendar-window-label"></span>
              <button type="button" class="calendar-window-btn" data-direction="1" aria-label="Dias siguientes">&gt;</button>
            </div>
          </div>
        </div>
        <div class="schedule-rotation-message">Instructor: <strong>${escapeHtml(instructorName || 'Sin instructor asignado')}</strong> · <span data-pending-count>0 de ${(cycle.currentAssignments || []).length} clases seleccionadas</span></div>
        <div class="enrollment-calendar-grid" style="--cycle-count: ${Math.min(days.length, 5)};">
          <div class="enrollment-calendar-heading">Hora</div>
          ${days.map((day, dayIndex) => `
            <div class="enrollment-calendar-heading ${day.isExamDay ? 'exam-day' : ''}" data-day-index="${dayIndex}">
              <strong>${day.name}</strong>
              <span>${day.isExamDay ? `${day.label} · Intensivo` : day.label}</span>
            </div>
          `).join('')}
          ${slots.map(slot => {
            const time = `${slot.startTime} - ${slot.endTime}`;
            return `
              <div class="enrollment-calendar-time">${time}</div>
              ${days.map((day, dayIndex) => this.renderProfileScheduleCell(cycle, slot, day, dayIndex)).join('')}
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  renderProfileScheduleCell(cycle, slot, day, dayIndex) {
    const availability = slot.occupancyByDate?.[day.date] || {};
    const available = Number(availability.available ?? slot.available ?? 0);
    const assignments = (cycle.currentAssignments || []).filter(item => item.date === day.date);
    const isCurrent = assignments.some(item => item.startTime === slot.startTime && item.endTime === slot.endTime);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const isPast = day.date < today;
    const source=assignments.find(item=>item.startTime===slot.startTime&&item.endTime===slot.endTime);
    const changingInstructor=Boolean(source&&cycle.selectedInstructorId&&source.instructorId!==cycle.selectedInstructorId);
    const disabled = isPast || (source?.canMove===false) || ((!isCurrent||changingInstructor) && available <= 0);
    const time = `${slot.startTime} - ${slot.endTime}`;
    const payload = JSON.stringify({
      id: `cycle:${cycle.id}:${slot.startTime}-${slot.endTime}`,
      cycleId: cycle.id,
      time,
      date: day.date,
      dayLabel: day.name,
      dayIndex,
      course: cycle.vehicleType,
      assignmentId: isCurrent ? assignments.find(item => item.startTime === slot.startTime && item.endTime === slot.endTime)?.id : null,
      changingInstructor,
    }).replace(/"/g, '&quot;');
    return `
      <button type="button"
        class="schedule-option ${day.isExamDay ? 'exam-day' : ''} ${isCurrent&&!changingInstructor ? 'current' : ''} ${disabled ? 'disabled' : ''}"
        data-schedule="${payload}"
        data-time="${time}"
        data-date="${day.date}"
        data-day-index="${dayIndex}"
        ${disabled ? 'disabled' : ''}>
        <span class="schedule-option-status ${isCurrent&&!changingInstructor ? 'current' : available>0 ? 'available' : 'full'}">${isCurrent&&!changingInstructor ? 'Horario actual' : available>0 ? 'Disponible' : slot.occupancyByDate?.[day.date] ? 'Ocupado / bloqueado' : 'No configurado'}</span>
        <span class="schedule-option-capacity">${source?.canMove===false ? 'Clase iniciada o realizada' : isCurrent&&!changingInstructor ? 'Seleccionado' : `${available} cupo${available === 1 ? '' : 's'} disponible${available === 1 ? '' : 's'}`}</span>
      </button>
    `;
  }

  mountProfileScheduleModal(modal, studentId, { allowInstructorFeedback = false } = {}) {
    modal.querySelectorAll('.schedule-option').forEach(option => {
      option.addEventListener('click', () => this.handleProfileScheduleCellClick(modal, option));
    });
    modal.querySelectorAll('.calendar-window-btn').forEach(button => {
      button.addEventListener('click', () => this.shiftProfileCalendarWindow(button.closest('.enrollment-calendar'), Number(button.dataset.direction)));
    });
    modal.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateProfileCalendarWindow(calendar));
    modal.querySelector('#confirm-profile-schedule')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      const calendar = modal.querySelector('.enrollment-calendar');
      const selections = this.getProfileScheduleSelections(calendar);
      const pending = JSON.parse(calendar?.dataset.pendingAssignments || '[]');
      const observationField = modal.querySelector('#profile-schedule-observation');
      const observation = observationField?.value.trim() || '';
      const error = modal.querySelector('#profile-schedule-error');
      if (error) error.textContent = '';
      if (!pending.length || selections.length !== pending.length) {
        if (error) error.textContent = `Selecciona exactamente ${pending.length} clases para trasladar todas las pendientes.`;
        return;
      }
      if (!selections.length) {
        if (error) error.textContent = 'Debes seleccionar un horario disponible.';
        return;
      }
      if (!observation) {
        if (error) error.textContent = 'Debes escribir una observación para informar al instructor.';
        observationField?.focus();
        return;
      }
      try {
        button.disabled = true;
        button.textContent = 'Guardando...';
        const instructorSelect = modal.querySelector('#pending-class-instructor');
        const selectedInstructorId = instructorSelect?.value;
        const response = await ApiService.changeStudentScheduleDay({
          studentId,
          instructorId: selectedInstructorId && selectedInstructorId !== instructorSelect.dataset.currentInstructorId
            ? selectedInstructorId
            : undefined,
          allowInstructorFeedback,
          allowInstructorChange: allowInstructorFeedback,
          cycleId: selections[0].cycleId,
          replaceAllPending: true,
          changes: selections.map(selection => ({
            date: selection.date,
            time: selection.time,
            assignmentId: selection.assignmentId,
          })),
          observation,
        });
        if (!response.success) throw new Error(response.error || 'No se pudo cambiar el horario.');
        this.closeProfileModal(true);
      } catch (error) {
        button.disabled = false;
        button.textContent = 'Guardar cambios';
        if (error) modal.querySelector('#profile-schedule-error').textContent = error.message || 'No se pudo cambiar el horario.';
      }
    });
  }

  handleProfileScheduleCellClick(modal, option) {
    if (!option || option.classList.contains('disabled')) return;
    const calendar = option.closest('.enrollment-calendar');
    const error = modal.querySelector('#profile-schedule-error');
    if (error) error.textContent = '';
    if (calendar.dataset.pendingAssignments) {
      const pending = JSON.parse(calendar.dataset.pendingAssignments);
      if (option.classList.contains('selected')) option.classList.remove('selected');
      else {
        const sameDate = calendar.querySelector(`.schedule-option.selected[data-date="${option.dataset.date}"]`);
        if (!sameDate && calendar.querySelectorAll('.schedule-option.selected').length >= pending.length) {
          if (error) error.textContent = `Solo faltan ${pending.length} clases. Quita una selección para cambiarla.`;
          return;
        }
        sameDate?.classList.remove('selected');
        option.classList.add('selected');
      }
      const selected = [...calendar.querySelectorAll('.schedule-option.selected')].sort((a,b) => a.dataset.date.localeCompare(b.dataset.date));
      const remaining = [...pending];
      const pairs = selected.map(cell => {
        const index = remaining.findIndex(source => source.date === cell.dataset.date);
        return {cell, source:index >= 0 ? remaining.splice(index,1)[0] : null};
      });
      pairs.forEach(pair => {
        const source = pair.source || remaining.shift();
        pair.cell.dataset.schedule = JSON.stringify({...JSON.parse(pair.cell.dataset.schedule), assignmentId:source.id});
      });
      calendar.querySelector('[data-pending-count]').textContent = `${selected.length} de ${pending.length} clases seleccionadas`;
      return;
    }
    const destination=JSON.parse(option.dataset.schedule || '{}');
    if(destination.changingInstructor&&destination.assignmentId&&!calendar.dataset.moveOrigin){option.classList.toggle('selected');return;}
    if (option.classList.contains('current') && !calendar.dataset.moveOrigin) {
      const source = JSON.parse(option.dataset.schedule || '{}');
      if (source.changingInstructor) { option.classList.toggle('selected'); return; }
      if (!source.assignmentId) {
        if (error) error.textContent = 'Vuelve a abrir el calendario para cargar la clase actual';
        return;
      }
      calendar.querySelectorAll('.move-origin').forEach(cell => cell.classList.remove('move-origin'));
      option.classList.add('move-origin');
      calendar.dataset.moveOrigin = JSON.stringify(source);
      if (error) error.textContent = `Clase seleccionada: ${source.date} ${source.time}. Selecciona su nuevo cupo.`;
      return;
    }
    if (option.classList.contains('selected')) {
      option.classList.remove('selected');
      return;
    }
    let source;
    try { source = JSON.parse(calendar.dataset.moveOrigin || 'null'); } catch (_) { source = null; }
    if (!source) {
      const currentCells = [...calendar.querySelectorAll(`.schedule-option.current[data-date="${option.dataset.date}"]`)];
      if (currentCells.length === 1) source = JSON.parse(currentCells[0].dataset.schedule || '{}');
    }
    if (!source?.assignmentId) {
      if (error) error.textContent = 'Selecciona primero la clase actual en rojo que deseas trasladar';
      return;
    }
    calendar.querySelectorAll('.schedule-option.selected').forEach(cell => {
      const selection = JSON.parse(cell.dataset.schedule || '{}');
      if (selection.assignmentId === source.assignmentId) cell.classList.remove('selected');
    });
    option.dataset.schedule = JSON.stringify({ ...JSON.parse(option.dataset.schedule || '{}'), assignmentId: source.assignmentId });
    delete calendar.dataset.moveOrigin;
    calendar.querySelectorAll('.move-origin').forEach(cell => cell.classList.remove('move-origin'));
    calendar.querySelectorAll(`.schedule-option.selected[data-date="${option.dataset.date}"]`)
      .forEach(cell => cell.classList.remove('selected'));
    option.classList.add('selected');
  }

  getProfileScheduleSelections(calendar) {
    return [...(calendar?.querySelectorAll('.schedule-option.selected') || [])].map(option => JSON.parse(option.dataset.schedule || '{}'));
  }

  shiftProfileCalendarWindow(calendar, direction) {
    const dayCount = Number(calendar?.dataset.dayCount || 0);
    const maximumStart = Math.max(0, dayCount - 5);
    const currentStart = Number(calendar?.dataset.dayWindowStart || 0);
    calendar.dataset.dayWindowStart = String(Math.max(0, Math.min(maximumStart, currentStart + direction)));
    this.updateProfileCalendarWindow(calendar);
  }

  updateProfileCalendarWindow(calendar) {
    if (!calendar) return;
    const dayCount = Number(calendar.dataset.dayCount || 0);
    const start = Number(calendar.dataset.dayWindowStart || 0);
    const end = Math.min(dayCount, start + 5);
    calendar.querySelectorAll('[data-day-index]').forEach(element => {
      const dayIndex = Number(element.dataset.dayIndex);
      element.classList.toggle('calendar-day-hidden', dayIndex < start || dayIndex >= end);
    });
    const label = calendar.querySelector('.calendar-window-label');
    if (label) label.textContent = dayCount > 5 ? `${start + 1}-${end} de ${dayCount}` : `${dayCount} dias`;
    const previous = calendar.querySelector('.calendar-window-btn[data-direction="-1"]');
    const next = calendar.querySelector('.calendar-window-btn[data-direction="1"]');
    if (previous) previous.disabled = start <= 0;
    if (next) next.disabled = end >= dayCount;
  }

  getProfileBusinessDays(startDate, endDate) {
    const days = [];
    const names = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
    const cursor = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    while (cursor <= end) {
      const day = cursor.getDay();
      if (day !== 0 && day !== 6) {
        const date = cursor.toISOString().slice(0, 10);
        days.push({ date, name: names[day], label: date.slice(5) });
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    if (days.length) days[days.length - 1].isExamDay = true;
    return days;
  }

  getStudentVehicleType(student) {
    const text = JSON.stringify(student || {}).toLowerCase();
    return text.includes('moto') || text.includes('clase-a') || text.includes('clase a') ? 'moto' : 'carro';
  }

  groupSchedulesByDay(schedules) {
    const order = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
    const grouped = schedules.reduce((groups, schedule) => {
      const day = schedule.day || 'Sin día';
      if (!groups[day]) groups[day] = [];
      groups[day].push(schedule);
      return groups;
    }, {});
    return Object.fromEntries(
      Object.entries(grouped).sort(([firstDay], [secondDay]) => {
        const firstIndex = order.indexOf(firstDay);
        const secondIndex = order.indexOf(secondDay);
        return (firstIndex === -1 ? 99 : firstIndex) - (secondIndex === -1 ? 99 : secondIndex);
      })
    );
  }

  renderDocumentUpload(type, label, accept, documents) {
    const uploaded = documents.find(document => document.type === type && document.file_url);
    if (uploaded && type === 'certificado_bachiller' && uploaded.observations === 'La cedula indica bachiller. No requiere certificado de estudio.') {
      return `
        <div class="form-group" style="flex: 1; min-width: 220px;">
          <label class="form-label">${label}</label>
          <small style="display:block; color:#047857; font-weight:700;">Cumplido: la cédula indica bachiller</small>
          <small>No requiere certificado de estudio.</small>
        </div>
      `;
    }
    if (uploaded) {
      return `
        <div class="form-group" style="flex: 1; min-width: 220px;">
          <label class="form-label">${label}</label>
          <small style="display:block; color:#047857; font-weight:700;">Documento cargado</small>
        </div>
      `;
    }
    return `
      <div class="form-group" style="flex: 1; min-width: 220px;">
        <label class="form-label">${label}</label>
        <input type="file" class="form-input document-upload-input"
          data-document-type="${type}" accept="${accept}">
        <small style="color: var(--gray-500);">${uploaded ? `Archivo cargado: ${uploaded.name}` : 'Pendiente de carga'}</small>
      </div>
    `;
  }

  async previewBloodCardAppend(studentId,fileUrl) {
    if (!authService.can('DOCUMENT_UPDATE')) throw new Error('No tienes permiso para completar documentos.');
    const request = this.bloodCardPreviewRequest = (this.bloodCardPreviewRequest||0)+1;
    const pane = document.querySelector('.tab-pane[data-tab="documents"] .card-body');
    const response = await ApiService.appendBloodCardToRegistrationPdf(studentId,{fileUrl,preview:true});
    if (!response.success) throw new Error(response.error || 'No se pudo preparar el PDF combinado.');
    if (request !== this.bloodCardPreviewRequest || !pane?.isConnected) return;
    if (!/^data:application\/pdf;base64,/.test(response.data?.fileUrl||'')) throw new Error('Vista previa no valida.');
    const blob = await (await fetch(response.data.fileUrl)).blob();
    if (request !== this.bloodCardPreviewRequest || !pane.isConnected) return;
    if (this.bloodCardPreviewUrl) URL.revokeObjectURL(this.bloodCardPreviewUrl);
    this.bloodCardPreviewUrl = URL.createObjectURL(blob);
    document.querySelector('[data-profile-card-preview]')?.remove();
    const preview = document.createElement('section'); preview.dataset.profileCardPreview='';
    preview.innerHTML = '<h3>Vista previa: cedula y carnet en una hoja A4</h3><p>Comprueba que los textos de ambos documentos se lean antes de guardar. El expediente todavia no se ha modificado.</p><iframe title="Documento combinado" style="width:100%;height:500px;border:1px solid #ddd"></iframe><button type="button" class="btn btn-primary" data-save-card>Guardar documento combinado</button><button type="button" class="btn btn-secondary" data-cancel-card>Cancelar</button><p role="status"></p>';
    preview.querySelector('iframe').src = this.bloodCardPreviewUrl; pane.append(preview);
    preview.querySelector('[data-cancel-card]').onclick=()=>{ this.bloodCardPreviewRequest++; URL.revokeObjectURL(this.bloodCardPreviewUrl); this.bloodCardPreviewUrl=null; preview.remove(); };
    preview.querySelector('[data-save-card]').onclick=async event=>{
      if (!authService.can('DOCUMENT_UPDATE') || request!==this.bloodCardPreviewRequest) return;
      if (!window.confirm('Se actualizara el PDF de cedula con el carnet en una sola hoja. ¿Deseas guardarlo?')) return;
      const button=event.currentTarget, cancel=preview.querySelector('[data-cancel-card]'); button.disabled=cancel.disabled=true;
      try {
        const saved=await ApiService.appendBloodCardToRegistrationPdf(studentId,{fileUrl,expectedSourceHash:response.data.sourceHash});
        if (!saved.success) throw new Error(saved.error||'No se pudo guardar el documento.');
        preview.querySelector('[role=status]').textContent='Carnet agregado. Expediente actualizado.';
        this.bloodCardScanner?.dispose(); this.bloodCardScanner=null;
        clearStudentReadCache(studentId,['documents']); this.documentsLoaded=false;
        await this.loadDocumentsTab();
      } catch(error) { preview.querySelector('[role=status]').textContent=error.message;button.disabled=cancel.disabled=false; }
    };
    preview.scrollIntoView({block:'nearest',behavior:'smooth'});
  }

  renderCedulaPdfUpload(documents) {
    const uploaded = documents.find(document => document.type === 'cedula' && document.file_url);
    const bloodCard = documents.find(document => document.type === 'carnet_tipo_sangre' && document.file_url);
    if (uploaded) {
      return `
        <div class="form-group" style="flex: 1 1 100%;">
          <label class="form-label">Cedula de identidad y carnet de tipo sanguineo</label>
          <small style="display:block; color:#047857; font-weight:700;">
            ${bloodCard ? 'Cedula y carnet cargados' : 'Cedula cargada; falta agregar el carnet'}
          </small>
          ${uploaded.file_url ? `<a class="btn btn-small btn-secondary view-document-btn" style="margin-top:.5rem; display:inline-block" href="#" data-file-url="${uploaded.file_url}">Ver PDF actual</a>` : ''}
          ${!bloodCard && authService.can('DOCUMENT_UPDATE') ? `
            <label class="form-label" style="display:block; margin-top:1rem;">Agregar carnet al PDF existente</label>
            <input type="file" class="form-input append-blood-card-input" accept="application/pdf,image/jpeg,image/png">
            <button type="button" class="btn btn-primary" id="profile-scan-missing-blood-card" style="margin-top:.65rem;">Escanear carnet y completar PDF</button>
            <div id="profile-blood-card-scanner"></div>
            <button type="button" class="btn btn-primary" id="mobile-blood-card-capture" style="margin-top:.65rem;">
              Capturar carnet desde telefono
            </button>
            <small class="append-blood-card-status" style="display:block; margin-top:.4rem; color:var(--gray-500);">
              Sube el carnet en PDF, JPG o PNG. Se anexara al PDF de cedula ya guardado.
            </small>
          ` : ''}
        </div>
      `;
    }
    return `
      <div class="form-group" style="flex: 1 1 100%;">
        <label class="form-label">Cédula de identidad (PDF escaneado)</label>
        <input type="file" class="form-input" id="cedula-pdf-file" accept="application/pdf,.pdf">
        ${!bloodCard ? `<label class="form-label" style="display:flex;align-items:center;gap:.6rem;margin-top:.75rem;"><input type="checkbox" id="cedula-pdf-includes-blood-card">Este PDF incluye la c&eacute;dula y el carnet de tipo de sangre</label>` : ''}
        <button type="button" class="btn btn-primary" id="upload-cedula-pdf" style="margin-top:.65rem;">Subir PDF de c&eacute;dula</button>
        <small id="cedula-pdf-status" style="display:block; margin-top:.5rem; color:var(--gray-500);">
          Selecciona el PDF escaneado de la c&eacute;dula.
        </small>
        ${uploaded ? `<a class="btn btn-small btn-secondary view-document-btn" style="margin-top:.5rem; display:inline-block" href="#" data-file-url="${uploaded.file_url}">Ver PDF actual</a>` : ''}
      </div>
    `;
  }

  setupCedulaPdfUpload(studentId) {
    const fileInput = document.getElementById('cedula-pdf-file');
    const button = document.getElementById('upload-cedula-pdf');
    const status = document.getElementById('cedula-pdf-status');
    if (!fileInput || !button || !status) return;

    const combined = document.getElementById('cedula-pdf-includes-blood-card');
    combined?.addEventListener('change', () => {
      button.textContent = combined.checked ? 'Subir PDF de cedula y carnet' : 'Subir PDF de cedula';
    });

    button.addEventListener('click', async () => {
      const file = fileInput.files?.[0];
      if (!file) {
        status.textContent = 'Selecciona el PDF de la cedula.';
        return;
      }
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        status.textContent = 'El documento debe ser un archivo PDF.';
        return;
      }
      if (file.size > 9 * 1024 * 1024) {
        status.textContent = 'El PDF no puede superar 9 MB.';
        return;
      }
      try {
        button.disabled = true;
        const includesBloodCard = Boolean(combined?.checked);
        status.textContent = 'Subiendo PDF de cedula...';
        const fileUrl = await this.readFileAsDataUrl(file);
        const response = await ApiService.createDocument(studentId, {
          type: includesBloodCard ? 'registro_documentos' : 'cedula', name: file.name, fileUrl,
          includesBloodCard,
        });
        if (!response.success) throw new Error('No se pudo guardar el PDF de cedula.');
        status.textContent = includesBloodCard ? 'Cedula y carnet guardados con el mismo PDF.' : 'PDF de cedula cargado correctamente.';
        window.dispatchEvent(new CustomEvent('erp:dataChanged', { detail: { collection: 'documents', action: 'cedula-pdf-uploaded' } }));
      } catch (error) {
        status.textContent = error.message || 'No se pudo subir el PDF.';
      } finally {
        button.disabled = false;
      }
    });
  }

  async openBloodCardCompletionCapture(studentId) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    modal.classList.add('active');
    modal.innerHTML = '<div class="modal"><div class="modal-body">Generando QR para este estudiante...</div></div>';
    let timer = null;
    const close = (refresh = false) => {
      timer?.();
      this.closeProfileModal(refresh);
    };

    try {
      const response = await ApiService.createMobileDocumentUploadToken({ studentId, type: 'completar_carnet' });
      if (!response.success) throw new Error(response.error || 'No se pudo crear el enlace.');
      const token = response.data;
      const localOrigin = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      const uploadUrl = localOrigin && token.localUploadUrl
        ? token.localUploadUrl
        : `${window.location.origin}/mobile-upload/${token.token}`;
      const qrUrl = await renderQrDataUrl(uploadUrl, { width: 220, margin: 12 });

      modal.innerHTML = `
        <div class="modal mobile-capture-modal">
          <div class="modal-header">
            <h3 class="modal-title">Capturar carnet desde telefono</h3>
            <button type="button" class="modal-close" data-close-blood-card>&times;</button>
          </div>
          <div class="modal-body">
            <div class="mobile-capture-content">
              <div class="mobile-capture-qr"><img src="${qrUrl}" alt="QR para capturar el carnet"></div>
              <div class="mobile-capture-instructions">
                <strong>${token.studentName}</strong>
                <span>QR exclusivo para este estudiante</span>
                <p>Escanea el QR y toma una foto del carnet de tipo sanguineo. Al recibirla podras agregarla al PDF de cedula.</p>
                <small id="blood-card-capture-status">Esperando la foto desde el telefono...</small>
                <div id="blood-card-capture-preview" class="mobile-capture-preview" hidden></div>
              </div>
            </div>
          </div>
          <div class="modal-footer" data-blood-card-footer>
            <button type="button" class="btn btn-secondary" data-close-blood-card>Cancelar</button>
          </div>
        </div>
      `;
      modal.querySelectorAll('[data-close-blood-card]').forEach(button => button.addEventListener('click', () => close(false)));

      timer = subscribeRealtime(['documents'],async () => {
        try {
          const result = await ApiService.getMobileDocumentUploadResult(token.token);
          if (!result.success || !result.data?.completed) return;
          timer?.();
          timer = null;
          const fileUrl = result.data.fileUrl;
          const status = modal.querySelector('#blood-card-capture-status');
          if (status) status.textContent = 'Foto recibida. Revisala y agregala al PDF.';
          const preview = modal.querySelector('#blood-card-capture-preview');
          if (preview) {
            preview.hidden = false;
            preview.innerHTML = `<img src="${fileUrl}" alt="Carnet recibido" style="max-width:100%; border-radius:8px;">`;
          }
          const footer = modal.querySelector('[data-blood-card-footer]');
          if (footer) {
            footer.innerHTML = `
              <button type="button" class="btn btn-secondary" data-cancel-blood-card>Cancelar</button>
              <button type="button" class="btn btn-primary" data-save-blood-card>Agregar al PDF</button>
            `;
            footer.querySelector('[data-cancel-blood-card]')?.addEventListener('click', () => close(false));
            footer.querySelector('[data-save-blood-card]')?.addEventListener('click', async event => {
              const button = event.currentTarget;
              button.disabled = true;
              button.textContent = 'Actualizando PDF...';
              try {
                const merged = await ApiService.appendBloodCardToRegistrationPdf(studentId, { fileUrl });
                if (!merged.success) throw new Error('No se pudo actualizar el PDF.');
                close(true);
              } catch (error) {
                button.disabled = false;
                button.textContent = 'Agregar al PDF';
                if (status) status.textContent = error.message || 'No se pudo actualizar el PDF.';
              }
            });
          }
        } catch (error) {
          const status = modal.querySelector('#blood-card-capture-status');
          if (status) status.textContent = error.message || 'No se pudo consultar la captura.';
        }
      }, () => modal.isConnected && modal.classList.contains('active'));
    } catch (error) {
      modal.innerHTML = `
        <div class="modal">
          <div class="modal-header"><h3 class="modal-title">Capturar carnet</h3></div>
          <div class="modal-body"><div class="form-error">${error.message || 'No se pudo generar el QR.'}</div></div>
          <div class="modal-footer"><button class="btn btn-secondary" data-close-blood-card>Cerrar</button></div>
        </div>`;
      modal.querySelector('[data-close-blood-card]')?.addEventListener('click', () => close(false));
    }
  }

  async openMobileDocumentCaptureModal(studentId, type) {
    const modal = document.getElementById('profile-action-modal');
    if (!modal) return;
    let resultTimer = null;

    modal.classList.add('active');
    modal.innerHTML = `
      <div class="modal mobile-capture-modal">
        <div class="modal-header">
          <h3 class="modal-title">Capturar desde telefono</h3>
          <button class="modal-close" data-close-modal>×</button>
        </div>
        <div class="modal-body">
          <p>Generando enlace temporal...</p>
        </div>
      </div>
    `;
    this.bindProfileModalClose(modal);

    try {
      const response = await ApiService.createMobileDocumentUploadToken({ studentId, type });
      if (!response.success) throw new Error(response.error || 'No se pudo crear el enlace.');

      const token = response.data;
      const localOrigin = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      const uploadUrl = localOrigin && token.localUploadUrl
        ? token.localUploadUrl
        : `${window.location.origin}/mobile-upload/${token.token}`;
      const qrUrl = await renderQrDataUrl(uploadUrl, { width: 220, margin: 12 });

      modal.innerHTML = `
        <div class="modal mobile-capture-modal">
          <div class="modal-header">
            <h3 class="modal-title">Capturar desde telefono</h3>
            <button class="modal-close" data-close-modal>×</button>
          </div>
          <div class="modal-body">
            <div class="mobile-capture-content">
              <div class="mobile-capture-qr">
                <img src="${qrUrl}" alt="QR para capturar documento">
              </div>
              <div class="mobile-capture-instructions">
                <strong>${token.studentName}</strong>
                <span>${token.documentName || 'Documento'}</span>
                <p>Escanea el QR con el telefono, toma ambas fotos y guarda el PDF. El enlace vence en 15 minutos.</p>
                <a href="${uploadUrl}" target="_blank" rel="noopener">${uploadUrl}</a>
                <small id="individual-document-capture-status" style="display:block;margin-top:.75rem;">Esperando el documento desde el teléfono...</small>
                <div id="individual-document-capture-preview" class="mobile-capture-preview" hidden></div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" data-close-modal>Cerrar y actualizar</button>
          </div>
        </div>
      `;
      this.bindProfileModalClose(modal, true);
      resultTimer = subscribeRealtime(['documents'],async () => {
        if (!modal.classList.contains('active')) {
          resultTimer?.();
          resultTimer = null;
          return;
        }
        try {
          const result = await ApiService.getMobileDocumentUploadResult(token.token);
          if (!result.success || !result.data?.completed || !result.data.fileUrl) return;
          resultTimer?.();
          resultTimer = null;
          const status = modal.querySelector('#individual-document-capture-status');
          if (status) status.textContent = 'Documento recibido. Revisa la vista previa antes de cerrar.';
          const preview = modal.querySelector('#individual-document-capture-preview');
          if (preview) {
            const fileResponse = await fetch(result.data.fileUrl);
            const pdfBlob = await fileResponse.blob();
            const previewUrl = URL.createObjectURL(pdfBlob);
            preview.hidden = false;
            preview.innerHTML = `
              <iframe src="${previewUrl}" title="Vista previa del documento recibido"></iframe>
              <div class="mobile-capture-preview-actions">
                <a class="btn btn-small btn-secondary" href="${previewUrl}" target="_blank" rel="noopener">Abrir PDF completo</a>
                <button type="button" class="btn btn-small btn-primary" data-retake-document>Volver a tomar fotos</button>
              </div>
            `;
            preview.querySelector('[data-retake-document]')?.addEventListener('click', () => {
              URL.revokeObjectURL(previewUrl);
              preview.hidden = true;
              preview.innerHTML = '';
              if (status) status.textContent = 'Generando un nuevo enlace para repetir la captura...';
              this.openMobileDocumentCaptureModal(studentId, type);
            });
            window.setTimeout(() => URL.revokeObjectURL(previewUrl), 120000);
          }
        } catch (pollError) {
          const status = modal.querySelector('#individual-document-capture-status');
          if (status) status.textContent = pollError.message || 'No se pudo consultar el documento recibido.';
        }
      }, () => modal.isConnected && modal.classList.contains('active'));
    } catch (error) {
      resultTimer?.();
      modal.innerHTML = `
        <div class="modal mobile-capture-modal">
          <div class="modal-header">
            <h3 class="modal-title">Capturar desde telefono</h3>
            <button class="modal-close" data-close-modal>×</button>
          </div>
          <div class="modal-body">
            <div class="form-error">${error.message || 'No se pudo crear el enlace.'}</div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" data-close-modal>Cerrar</button>
          </div>
        </div>
      `;
      this.bindProfileModalClose(modal);
    }
  }

  setupDocumentPreviews() {
    document.querySelectorAll('.view-document-btn').forEach(link => {
      link.addEventListener('click', async event => {
        event.preventDefault();
        let dataUrl = link.dataset.fileUrl;
        if (!dataUrl) return;

        const preview = window.open('', '_blank');
        try {
          if (/^\/api\/students\/[^/]+\/documents\/[^/]+\/content$/.test(dataUrl)) {
            const result = await apiClient.get(dataUrl.replace(/^\/api/,''));
            if (!result.success || !result.data?.file_url) throw new Error('Archivo no disponible');
            dataUrl = result.data.file_url;
          }
          if (!/^data:(application\/pdf|image\/(jpeg|png));base64,/i.test(dataUrl) && !/^https?:\/\//i.test(dataUrl)) throw new Error('Archivo no valido');
          const response = await fetch(dataUrl);
          const file = await response.blob();
          const fileUrl = URL.createObjectURL(file);
          if (preview) preview.location.replace(fileUrl);
          else window.location.assign(fileUrl);
          setTimeout(() => URL.revokeObjectURL(fileUrl), 120000);
        } catch (error) {
          if (preview) preview.close();
          alert('No se pudo abrir el documento. Intenta descargarlo nuevamente.');
        }
      });
    });
  }

  async createCedulaPdf(frontFile, backFile) {
    const [front, back] = await Promise.all([
      this.prepareImageForPdf(frontFile),
      this.prepareImageForPdf(backFile),
    ]);

    const pageWidth = 595;
    const pageHeight = 842;
    const margin = 48;
    const maxImageWidth = pageWidth - (margin * 2);
    const maxImageHeight = 290;
    const frontBox = this.fitImageInBox(front.width, front.height, maxImageWidth, maxImageHeight);
    const backBox = this.fitImageInBox(back.width, back.height, maxImageWidth, maxImageHeight);
    const frontX = (pageWidth - frontBox.width) / 2;
    const backX = (pageWidth - backBox.width) / 2;
    const frontY = 455;
    const backY = 95;
    const content = [
      'BT /F1 18 Tf 48 805 Td (Cedula de identidad) Tj ET',
      'BT /F1 10 Tf 48 785 Td (Documento generado desde fotografias del anverso y reverso.) Tj ET',
      'BT /F1 12 Tf 48 755 Td (Anverso) Tj ET',
      `q ${frontBox.width.toFixed(2)} 0 0 ${frontBox.height.toFixed(2)} ${frontX.toFixed(2)} ${frontY.toFixed(2)} cm /Im1 Do Q`,
      'BT /F1 12 Tf 48 420 Td (Reverso) Tj ET',
      `q ${backBox.width.toFixed(2)} 0 0 ${backBox.height.toFixed(2)} ${backX.toFixed(2)} ${backY.toFixed(2)} cm /Im2 Do Q`,
    ].join('\n');

    const encoder = new TextEncoder();
    const objects = [
      encoder.encode('<< /Type /Catalog /Pages 2 0 R >>'),
      encoder.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
      encoder.encode('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R /Im2 5 0 R >> /Font << /F1 6 0 R >> >> /Contents 7 0 R >>'),
      this.buildPdfImageObject(front),
      this.buildPdfImageObject(back),
      encoder.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
      this.buildPdfStreamObject(encoder.encode(content)),
    ];

    const chunks = [encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
    const offsets = [0];
    let position = chunks[0].length;
    objects.forEach((object, index) => {
      offsets.push(position);
      const header = encoder.encode(`${index + 1} 0 obj\n`);
      const footer = encoder.encode('\nendobj\n');
      chunks.push(header, object, footer);
      position += header.length + object.length + footer.length;
    });
    const xrefPosition = position;
    const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f ']
      .concat(offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n `))
      .concat(['trailer', `<< /Size ${objects.length + 1} /Root 1 0 R >>`, 'startxref', String(xrefPosition), '%%EOF', ''])
      .join('\n');
    chunks.push(encoder.encode(xref));
    return new Blob(chunks, { type: 'application/pdf' });
  }

  async prepareImageForPdf(file) {
    const imageUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Una de las fotos no es una imagen válida.'));
        element.src = imageUrl;
      });
      const maximumSide = 1600;
      const scale = Math.min(1, maximumSide / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.88);
      return { width, height, bytes: this.base64ToBytes(jpegDataUrl.split(',')[1]) };
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  }

  fitImageInBox(width, height, maxWidth, maxHeight) {
    const scale = Math.min(maxWidth / width, maxHeight / height);
    return { width: width * scale, height: height * scale };
  }

  buildPdfImageObject(image) {
    const encoder = new TextEncoder();
    const header = encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`);
    const footer = encoder.encode('\nendstream');
    return this.concatBytes([header, image.bytes, footer]);
  }

  buildPdfStreamObject(bytes) {
    const encoder = new TextEncoder();
    return this.concatBytes([
      encoder.encode(`<< /Length ${bytes.length} >>\nstream\n`),
      bytes,
      encoder.encode('\nendstream'),
    ]);
  }

  base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  concatBytes(chunks) {
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    chunks.forEach(chunk => {
      result.set(chunk, offset);
      offset += chunk.length;
    });
    return result;
  }

  readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
      reader.readAsDataURL(file);
    });
  }

  renderPaymentMethod(payment) {
    const method = String(payment.payment_method || payment.method || '').trim().toLowerCase();
    const labels = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', cheque: 'Cheque', deposito: 'Depósito' };
    const batch = payment.card_batch || payment.cardBatch;
    const reference = payment.reference || payment.payment_reference;
    return `<div class="payment-date">Método de pago: ${escapeHtml(labels[method] || method || 'Sin registro')}${batch ? ` · Lote: ${escapeHtml(batch)}` : ''}${reference ? ` · Referencia: ${escapeHtml(reference)}` : ''}</div>`;
  }

  getStatusLabel(status) {
    const labels = {
      pendiente_documentacion: 'Pendiente Documentación',
      pendiente_pago: 'Pendiente Pago',
      pago_parcial: 'Pago Parcial',
      pago_confirmado: 'Pago Confirmado',
      horario_seleccionado: 'Horario Seleccionado',
      matriculado: 'Matriculado',
      en_curso: 'En Curso',
      inhabilitado: 'Inhabilitado',
    };
    return labels[status] || status;
  }

  getStatusBadgeClass(status) {
    const classes = {
      pendiente_documentacion: 'badge-warning',
      pendiente_pago: 'badge-danger',
      pago_parcial: 'badge-warning',
      pago_confirmado: 'badge-info',
      horario_seleccionado: 'badge-info',
      matriculado: 'badge-success',
      en_curso: 'badge-success',
      inhabilitado: 'badge-danger',
    };
    return classes[status] || 'badge-primary';
  }

  getAdditionalPracticeStatusLabel(status) {
    return ({
      SCHEDULED: 'Programada',
      IN_PROGRESS: 'En prácticas',
      COMPLETED: 'Finalizada',
      CANCELLED: 'Cancelada',
    })[String(status || '').toUpperCase()] || status || 'Sin estado';
  }

  getAdditionalPracticeBadgeClass(status) {
    return ({
      SCHEDULED: 'badge-info',
      IN_PROGRESS: 'badge-success',
      COMPLETED: 'badge-primary',
      CANCELLED: 'badge-danger',
    })[String(status || '').toUpperCase()] || 'badge-primary';
  }

  formatAdditionalPracticeTime(value) {
    const match = String(value || '').match(/^(\d{2}):(\d{2})/);
    if (!match) return 'Sin horario';
    const startMinutes = Number(match[1]) * 60 + Number(match[2]);
    const endMinutes = startMinutes + 100;
    const format = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return `${format(startMinutes)} – ${format(endMinutes)}`;
  }

  updateNotificationBadge() {
    return SidebarLayout.updateNotificationBadge();
  }
}

export default StudentProfileView;
