/**
 * Students List View
 * Pantalla de listado de estudiantes
 */

import Component from '../../components/Component.js';
import { bindStudentIdentityFields } from '../../helpers/StudentIdentityFields.js';
import { renderQrDataUrl } from '../../lib/qrcodeRealLocal.js';
import { subscribeRealtime } from '../../core/realtime/RealtimeClient.js';
import { holdScheduleSelection, confirmScheduleSelection } from '../../core/realtime/ScheduleSelectionHolds.js';
import SidebarLayout from '../../layouts/SidebarLayout.js';
import StudentService from '../../services/StudentService.js?v=registro-sin-fallback-20260820';
import ScheduleService from '../../services/ScheduleService.js';
import PaymentService from '../../services/PaymentService.js';
import DocumentService from '../../services/DocumentService.js';
import NotificationService from '../../services/NotificationService.js';
import Validator from '../../helpers/Validator.js';
import DateHelper from '../../helpers/DateHelper.js';
import { BLACK_FRIDAY_PRICES, isBlackFridayPromotionActive } from '../../helpers/BlackFridayPromotion.js';
import { isHalloweenPromotionActive } from '../../helpers/HalloweenPromotion.js';
import StringHelper from '../../helpers/StringHelper.js';
import { authService } from '../../core/auth/AuthService.js';
import ApiService from '../../core/api/apiService.js?v=registro-documentos-agil-20261118';
import { createDocumentImageSheet } from '../../services/DocumentImageSheet.js';
import { registrationUploadQueue } from '../../services/RegistrationUploadQueue.js';
import { isCedulaOcrPilotUser } from '../../services/CedulaOcrPilot.js';
import { openScannerDeviceDialog } from '../../components/ScannerDeviceDialog.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

class StudentsView extends Component {
  async render() {
    const isRegistrationPage = ['/students/new', '/student-form'].includes(window.location.pathname);
    const queryParams = new URLSearchParams(window.location.search);
    const currentUser = authService.getCurrentUser();
    const isBranchAdmin = (currentUser?.roles || []).includes('BRANCH_ADMIN');
    const currentPage = Math.max(Number(queryParams.get('page')) || 1, 1);
    const searchQuery = queryParams.get('search') || queryParams.get('q') || '';
    const identificationSearch = /^\d{10}$/.test(searchQuery.trim());
    const identityResult=identificationSearch?await ApiService.globalStudentIdentification(searchQuery.trim()):null;
    const matchedIdentity=identityResult?.data?.find(row=>row.kind==='reservation'&&row.status==='reservado')||identityResult?.data?.find(row=>row.kind==='student');
    const identityStatus=this.identityCardStatus(matchedIdentity);
    const selectedRegistrationType = queryParams.get('registration_type') || 'REGULAR';
    this.registrationType = selectedRegistrationType;
    const listParams = {};
    // REGLA PROTEGIDA: el listado inicia mostrando todo el cantón; la
    // sucursal de la sesión solo se usa si el usuario la selecciona.
    if (queryParams.get('scope')) listParams.scope = queryParams.get('scope');
    else if (!queryParams.get('branch_id')) listParams.scope = 'all';
    if (queryParams.get('branch_id')) listParams.branch_id = queryParams.get('branch_id');
    if (searchQuery) listParams.search = searchQuery;
    const selectedStatus = identificationSearch ? identityStatus : queryParams.has('status') ? queryParams.get('status') : (isBranchAdmin ? 'active' : '');
    const statusFilterOptions = [
      ['', 'Todos los estados'],
      ['active', 'Matriculados o en curso'],
      ['payment_pending', 'Con deuda pendiente'],
      ['documents_pending', 'Con documentos pendientes'],
      ['pendiente_pago', 'Pendiente pago'],
      ['pago_parcial', 'Pago parcial'],
      ['matriculado', 'Matriculado'],
      ['reservado', 'Reservado'],
      ['en_curso', 'En curso'],
      ['completado', 'Curso completado'],
      ['inhabilitado', 'Inhabilitados'],
    ];
    const statusFilterOptionsHtml = statusFilterOptions
      .map(([value, label]) => `<option value="${value}" ${selectedStatus === value ? 'selected' : ''}>${label}</option>`)
      .join('');
    if (selectedStatus) listParams.status = selectedStatus;
    listParams.registration_type = selectedRegistrationType;
    if (queryParams.get('province')) listParams.province = queryParams.get('province');
    if (queryParams.get('city')) listParams.city = queryParams.get('city');
    if (queryParams.get('created_date')) listParams.created_date = queryParams.get('created_date');
    if (queryParams.get('course_type')) listParams.course_type = queryParams.get('course_type');
    this.groupBy = queryParams.get('group') || '';
    this.listParams = { ...listParams };

    const showingReservations = selectedStatus === 'reservado';
    const paginatedListParams = { ...listParams, paginated: true, page: currentPage, group: this.groupBy };
    const studentsPromise = !isRegistrationPage && !showingReservations
      ? StudentService.getAllStudents(paginatedListParams)
      : Promise.resolve({ students: [], total: 0, page: currentPage });
    const reservationsPromise = !isRegistrationPage && showingReservations
      ? StudentService.getActiveReservations({ ...listParams, paginated: true, page: currentPage })
      : Promise.resolve([]);
    const summaryPromise = !isRegistrationPage
      ? StudentService.getStudentListSummary(listParams).catch(error => {
        console.warn('No se pudo cargar el resumen completo de estudiantes:', error.message);
        return null;
      })
      : Promise.resolve(null);
    const [studentPage, branches, reservationPage, listSummary] = await Promise.all([
      studentsPromise,
      StudentService.getBranches(),
      reservationsPromise,
      summaryPromise,
    ]);
    const students = Array.isArray(studentPage) ? studentPage : (studentPage?.students || []);
    const totalStudents = Array.isArray(studentPage) ? students.length : (studentPage?.total ?? students.length);
    const page = Array.isArray(studentPage) ? currentPage : (studentPage?.page ?? currentPage);
    const reservations = Array.isArray(reservationPage) ? reservationPage : (reservationPage?.reservations || []);
    const totalReservations = Array.isArray(reservationPage) ? reservations.length : (reservationPage?.total ?? reservations.length);
    const totalPages = Math.max(Math.ceil((showingReservations ? totalReservations : totalStudents) / 10), 1);
    const pageSummaryCounts = showingReservations ? [] : students.map(student => ({
      status: student.status,
      registration_type: student.registrationType || student.registration_type || 'REGULAR',
      active: Boolean(student.hasActiveEnrollment || student.active || ['matriculado', 'en_curso', 'activo'].includes(String(student.status || '').toLowerCase())),
      has_collectible_debt: Boolean(student.hasCollectibleDebt ?? student.has_collectible_debt),
      count: 1,
    }));
    const summaryModel = listSummary || { counts: pageSummaryCounts, reservations: totalReservations };
    this.disabledStudentCount = this.getCountByStatus(summaryModel.counts, 'inhabilitado');
    this.visibleReservations = reservations;
    const currentBranch = currentUser?.branch || '';
    const currentBranchId = currentUser?.branch_id || '';
    const currentBranchRecord = branches.find(branch => branch.id === currentBranchId)
      || branches.find(branch => branch.name === currentBranch)
      || (currentBranchId && currentBranch ? { id: currentBranchId, name: currentBranch } : null);
    this.currentBranchRecord = currentBranchRecord;
    const cantonBranches = branches.filter(branch => currentBranchRecord?.city_id
      ? branch.city_id === currentBranchRecord.city_id
      : branch.city === currentBranchRecord?.city);
    // La sucursal de la sesión siempre debe estar disponible en el filtro,
    // incluso si el catálogo de sucursales no pudo cargarse temporalmente.
    if (currentBranchRecord && !cantonBranches.some(branch => branch.id === currentBranchRecord.id)) {
      cantonBranches.unshift(currentBranchRecord);
    }
    // Aunque el alcance inicial sea todo el cantón, la sede de la sesión se
    // presenta primero tanto en el selector como en los resultados.
    cantonBranches.sort((first, second) => {
      const firstCurrent = String(first.id) === String(currentBranchRecord?.id) ? 0 : 1;
      const secondCurrent = String(second.id) === String(currentBranchRecord?.id) ? 0 : 1;
      return firstCurrent - secondCurrent || String(first.name || '').localeCompare(String(second.name || ''), 'es');
    });
    const activeStudentFilter = queryParams.get('scope') === 'authored' ? 'authored' : !queryParams.get('branch_id') && queryParams.get('scope') !== 'created'
      ? 'all'
      : queryParams.get('scope') === 'created'
        ? 'created'
        : `branch:${queryParams.get('branch_id') || currentBranchRecord?.id || ''}`;
    const provinceOptions = [...new Set(cantonBranches.map(branch => branch.province).filter(Boolean))];
    const cantonOptions = [...new Set(cantonBranches.map(branch => branch.city).filter(Boolean))];
    const orderedStudents = students;
    this.studentsSnapshot = this.createSnapshot(orderedStudents);
    this.reservationsSnapshot = this.createReservationsSnapshot(reservations);

    // El registro completo vive en esta vista para conservar documentos,
    // horarios, pagos, QR y sus validaciones. En esta ruta se presenta como
    // página, no como diálogo superpuesto al listado.
    const displayedRecords = showingReservations ? reservations : orderedStudents;
    const pagedStudents = orderedStudents;
    const pagedReservations = reservations;

    const studentsContent = `
      <div class="students">
        <div class="page-header">
          <div>
            <h1>Estudiantes</h1>
            <p>Gestión del registro de estudiantes</p>
          </div>
          <button class="btn btn-primary" id="new-student-btn">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
            Nuevo Estudiante
          </button>
        </div>

        <section class="students-summary" id="students-summary" aria-label="Resumen de estudiantes">
          ${this.renderStudentSummary(summaryModel, [], selectedStatus)}
        </section>

        <form class="student-filter-bar" id="student-filter-form">
          <label>Buscar<input class="form-input" name="search" value="${searchQuery}" placeholder="Buscar por nombre o cédula..."></label>
          <label>Sucursal de venta<select class="form-select" name="studentScope">
            ${cantonBranches.map(branch => `<option value="branch:${branch.id}" ${activeStudentFilter === `branch:${branch.id}` ? 'selected' : ''}>${branch.name}</option>`).join('')}
            <option value="all" ${activeStudentFilter === 'all' ? 'selected' : ''}>Todas las sucursales del cantón</option>
            <option value="authored" ${activeStudentFilter === 'authored' ? 'selected' : ''}>Creados por mí</option>
            <option value="created" ${activeStudentFilter === 'created' ? 'selected' : ''}>Creados o modificados por mí</option>
          </select></label>
          <label>Estado<select class="form-select" name="status">
            ${statusFilterOptionsHtml}
          </select></label>
          <label>Tipo de curso<select class="form-select" name="course_type">
            <option value="">Todos</option>
            <option value="carro" ${queryParams.get('course_type') === 'carro' ? 'selected' : ''}>Carro</option>
            <option value="moto" ${queryParams.get('course_type') === 'moto' ? 'selected' : ''}>Moto</option>
            <option value="tipo-f" ${queryParams.get('course_type') === 'tipo-f' ? 'selected' : ''}>Tipo F</option>
          </select></label>
          <label>Provincia<select class="form-select" name="province"><option value="">Todas</option>${provinceOptions.map(value => `<option value="${value}" ${queryParams.get('province') === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
          <label>Cantón<select class="form-select" name="city"><option value="">Todos</option>${cantonOptions.map(value => `<option value="${value}" ${queryParams.get('city') === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
          <label>Fecha de creación<input class="form-input" type="date" name="created_date" value="${queryParams.get('created_date') || ''}"></label>
          <button class="btn btn-secondary" type="button" id="clear-student-filters">Limpiar filtros</button>
        </form>

        <div class="card students-list-card">
          <div class="card-header students-list-header">
            <div>
              <h3 class="card-title" id="students-list-title">${showingReservations ? 'Cupos reservados' : 'Estudiantes registrados'}</h3>
              <p id="students-list-description">${showingReservations ? 'Personas con un lugar protegido que todavía no tienen matrícula.' : 'Selecciona una fila para abrir el expediente.'}</p>
            </div>
            <span class="students-result-count" id="students-result-count">${this.getResultCountLabel(showingReservations ? totalReservations : totalStudents, showingReservations)}</span>
          </div>

          <nav class="student-registration-tabs" id="student-registration-tabs" aria-label="Tipos de registro">
            ${this.renderRegistrationTabs(summaryModel, selectedRegistrationType)}
          </nav>

          <div id="students-list-content">
          ${displayedRecords.length > 0 ? `
            <div class="card-body">
              <div class="students-table ${showingReservations ? 'students-table--reservations' : 'students-table--with-created-date'}">
                <div class="table-head">
                  <div class="table-row">
                    ${showingReservations ? `
                    <div class="table-cell">Nombre</div><div class="table-cell">Cédula / teléfono</div><div class="table-cell">Instructor</div><div class="table-cell">Curso</div><div class="table-cell">Fecha de inicio</div><div class="table-cell">Horario</div><div class="table-cell">Estado</div><div class="table-cell">Acción</div>
                    ` : `
                    <div class="table-cell">Nombre</div>
                    <div class="table-cell">Cédula</div>
                    <div class="table-cell">Inscrito por</div>
                    <div class="table-cell">Sucursal</div>
                    <div class="table-cell">
                      <button type="button" class="btn btn-link" id="group-by-instructor-btn" style="padding:0; font-size:inherit;">Instructor</button>
                      ${this.groupBy === 'instructor' ? '<span class="badge badge-secondary">Agrupado</span>' : ''}
                    </div>
                    <div class="table-cell">Fecha de creación</div>
                    <div class="table-cell table-status-filter"><span>Estado</span><select id="student-status-column-filter" aria-label="Filtrar la columna Estado" title="Filtrar por estado">${statusFilterOptionsHtml}</select></div>`}
                  </div>
                </div>
                <div class="table-body">
                  ${showingReservations ? this.renderReservationRows(pagedReservations) : this.renderStudentRows(pagedStudents)}
                </div>
              </div>
            </div>
            <div class="student-pagination">
              <span>Página ${page} de ${totalPages}</span>
              <div>
                <button type="button" class="btn btn-secondary" data-page="${Math.max(page - 1, 1)}" ${page <= 1 ? 'disabled' : ''}>Anterior</button>
                <button type="button" class="btn btn-primary" data-page="${Math.min(page + 1, totalPages)}" ${page >= totalPages ? 'disabled' : ''}>Siguiente</button>
              </div>
            </div>
          ` : `
            <div class="card-body" style="text-align: center; padding: 3rem;">
              <p style="color: var(--gray-500); margin-bottom: 1rem;">${showingReservations ? 'No hay cupos reservados' : 'No hay estudiantes registrados'}</p>
              ${showingReservations ? '' : '<button class="btn btn-primary" id="create-first-student">Registrar Primer Estudiante</button>'}
            </div>
          `}
          </div>
        </div>

        ${await this.renderStudentModal()}
      </div>
    `;

    const layout = await SidebarLayout.render(studentsContent);
    setTimeout(() => SidebarLayout.attachEventListeners(), 0);
    return layout;
  }

  async mount() {
    const isRegistrationPage = ['/students/new', '/student-form'].includes(window.location.pathname);
    if (isRegistrationPage) {
      await this.mountStudentModalEvents();
      const editStudentId = new URLSearchParams(window.location.search).get('edit');
      if (editStudentId) await this.openStudentRecordEdit(editStudentId);
      else this.openStudentModal();
      return;
    }
    const studentFilterForm = document.getElementById('student-filter-form');
    const applyStudentFilters = async () => {
      const data = Object.fromEntries(new FormData(studentFilterForm));
      const next = new URLSearchParams();
      if (data.studentScope === 'all') next.set('scope', 'all');
      else if (data.studentScope === 'created') next.set('scope', 'created');
      else if (data.studentScope === 'authored') next.set('scope', 'authored');
      else if (data.studentScope?.startsWith('branch:')) next.set('branch_id', data.studentScope.slice(7));
      for (const key of ['search', 'status', 'course_type', 'province', 'city', 'created_date']) {
        if (data[key]) next.set(key, data[key]);
      }
      if (this.registrationType) next.set('registration_type', this.registrationType);
      if (this.groupBy) next.set('group', this.groupBy);
      const url = `/students${next.toString() ? `?${next}` : ''}`;
      window.history.replaceState(null, null, url);
      await this.refreshStudentTable(this.getStudentListParams(data), 1);
    };
    studentFilterForm?.addEventListener('submit', event => event.preventDefault());
    studentFilterForm?.querySelectorAll('select').forEach(field => field.addEventListener('change', applyStudentFilters));
    studentFilterForm?.elements.created_date?.addEventListener('change', applyStudentFilters);
    this.bindStudentTableEvents(studentFilterForm, applyStudentFilters);
    this.bindSummaryCardEvents(studentFilterForm, applyStudentFilters);
    this.bindRegistrationTabEvents(studentFilterForm);
    let studentFilterTimer;
    studentFilterForm?.elements.search?.addEventListener('input', () => { clearTimeout(studentFilterTimer); studentFilterTimer = setTimeout(applyStudentFilters, 350); });
    document.getElementById('clear-student-filters')?.addEventListener('click', async () => {
      studentFilterForm.reset();
      this.groupBy = '';
      this.registrationType = 'REGULAR';
      window.history.replaceState(null, null, '/students');
      await this.refreshStudentTable(this.getStudentListParams(Object.fromEntries(new FormData(studentFilterForm))), 1);
    });
    const newStudentBtn = document.getElementById('new-student-btn');
    if (newStudentBtn) {
      newStudentBtn.addEventListener('click', () => this.goToRegistrationPage());
    }

    const createFirstBtn = document.getElementById('create-first-student');
    if (createFirstBtn) {
      createFirstBtn.addEventListener('click', () => this.goToRegistrationPage());
    }

    await this.mountStudentModalEvents();
    this.updateNotificationBadge();
    this.startAutomaticRefresh();
  }

  identityCardStatus(row) {
    if(row?.status==='reservado')return 'reservado';
    if(row?.status==='inhabilitado')return 'inhabilitado';
    if(['pendiente_pago','pago_parcial'].includes(row?.status))return 'payment_pending';
    if(['pendiente_documentacion','pendiente_documentos','pendiente_doc','pending_documents'].includes(row?.status))return 'documents_pending';
    if(['activo','matriculado','en_curso'].includes(row?.status))return 'active';
    return '';
  }

  goToRegistrationPage() {
    this.openStudentModal();
  }

  getStudentListParams(formData) {
    const params = {};
    if (formData.studentScope === 'all') params.scope = 'all';
    else if (formData.studentScope === 'created') params.scope = 'created';
    else if (formData.studentScope === 'authored') params.scope = 'authored';
    else if (formData.studentScope?.startsWith('branch:')) params.branch_id = formData.studentScope.slice(7);
    for (const key of ['search', 'status', 'course_type', 'province', 'city', 'created_date']) {
      if (formData[key]) params[key] = formData[key];
    }
    if (this.registrationType) params.registration_type = this.registrationType;
    if (/^\d{10}$/.test(String(params.search || '').trim())) {
      delete params.status;
      delete params.registration_type;
    }
    return params;
  }

  async refreshStudentTable(params, requestedPage = 1, prefetched = {}) {
    if (/^\d{10}$/.test(String(params.search || '').trim())) {
      params = { ...params };
      delete params.status;
      delete params.registration_type;
      const status = document.querySelector('#student-filter-form [name="status"]');
      if (status) status.value = '';
    }
    const container = document.getElementById('students-list-content');
    if (!container) return;
    const requestId = this.studentListRequestId = (this.studentListRequestId || 0) + 1;
    container.setAttribute('aria-busy', 'true');
    container.style.opacity = '0.55';

    try {
      const exactIdentification=String(params.search||'').trim();
      if(/^\d{10}$/.test(exactIdentification)){
        const result=await ApiService.globalStudentIdentification(exactIdentification);
        if(requestId!==this.studentListRequestId)return;
        if(!result.success)throw Error('No se pudo consultar la cédula.');
        const rows=result.data||[];
        const match=rows.find(row=>row.kind==='reservation'&&row.status==='reservado')||rows.find(row=>row.kind==='student');
        params={...params,status:this.identityCardStatus(match)};
        const status=document.querySelector('#student-filter-form [name="status"]');
        if(status)status.value=params.status;
      }
      document.getElementById('student-registration-tabs').hidden=false;
      const paginatedParams = { ...params, paginated: true, page: requestedPage, group: this.groupBy };
      const showingReservations = params.status === 'reservado';
      const studentsPromise = showingReservations ? Promise.resolve({ students: [], total: 0, page: requestedPage })
        : prefetched.students ? Promise.resolve(prefetched.students)
          : StudentService.getAllStudents(paginatedParams);
      const reservationsPromise = showingReservations
        ? prefetched.reservations ? Promise.resolve(prefetched.reservations)
          : StudentService.getActiveReservations({ ...params, paginated: true, page: requestedPage })
        : Promise.resolve([]);
      const summaryPromise = StudentService.getStudentListSummary(params).catch(error => {
        console.warn('No se pudo actualizar el resumen completo de estudiantes:', error.message);
        return null;
      });
      const [studentPage, reservationPage, listSummary] = await Promise.all([
        studentsPromise,
        reservationsPromise,
        summaryPromise,
      ]);
      if (requestId !== this.studentListRequestId) return;
      const students = Array.isArray(studentPage) ? studentPage : (studentPage?.students || []);
      const totalStudents = Array.isArray(studentPage) ? students.length : (studentPage?.total ?? students.length);
      const page = Array.isArray(studentPage) ? requestedPage : (studentPage?.page ?? requestedPage);
      const reservations = Array.isArray(reservationPage) ? reservationPage : (reservationPage?.reservations || []);
      const totalReservations = Array.isArray(reservationPage) ? reservations.length : (reservationPage?.total ?? reservations.length);
      const totalPages = Math.max(Math.ceil((showingReservations ? totalReservations : totalStudents) / 10), 1);
      const pageSummaryCounts = showingReservations ? [] : students.map(student => ({
        status: student.status,
        registration_type: student.registrationType || student.registration_type || 'REGULAR',
        active: Boolean(student.hasActiveEnrollment || student.active || ['matriculado', 'en_curso', 'activo'].includes(String(student.status || '').toLowerCase())),
        has_collectible_debt: Boolean(student.hasCollectibleDebt ?? student.has_collectible_debt),
        count: 1,
      }));
      const summaryModel = listSummary || { counts: pageSummaryCounts, reservations: totalReservations };
      this.disabledStudentCount = this.getCountByStatus(summaryModel.counts, 'inhabilitado');
      const orderedStudents = students;
      this.visibleReservations = reservations;
      const displayedRecords = showingReservations ? reservations : orderedStudents;
      const displayedTotal = showingReservations ? totalReservations : totalStudents;
      const pagedStudents = orderedStudents;
      const pagedReservations = reservations;
      const statusSelect = document.querySelector('#student-filter-form [name="status"]');
      const statusOptions = Array.from(statusSelect?.options || [])
        .map(option => `<option value="${option.value}" ${option.selected ? 'selected' : ''}>${option.textContent}</option>`)
        .join('');

      document.getElementById('students-result-count').textContent = this.getResultCountLabel(displayedTotal, showingReservations);
      document.getElementById('students-list-title').textContent = showingReservations ? 'Cupos reservados' : 'Estudiantes registrados';
      document.getElementById('students-list-description').textContent = showingReservations
        ? 'Personas con un lugar protegido que todavía no tienen matrícula.'
        : 'Selecciona una fila para abrir el expediente.';
      const summary = document.getElementById('students-summary');
      if (summary) summary.innerHTML = this.renderStudentSummary(summaryModel, [], params.status || '');
      const registrationTabs = document.getElementById('student-registration-tabs');
      if (registrationTabs) registrationTabs.innerHTML = this.renderRegistrationTabs(summaryModel, this.registrationType);
      container.innerHTML = displayedRecords.length ? `
        <div class="card-body">
          <div class="students-table ${showingReservations ? 'students-table--reservations' : 'students-table--with-created-date'}">
            <div class="table-head"><div class="table-row">
              ${showingReservations ? `<div class="table-cell">Nombre</div><div class="table-cell">Cédula / teléfono</div><div class="table-cell">Instructor</div><div class="table-cell">Curso</div><div class="table-cell">Fecha de inicio</div><div class="table-cell">Horario</div><div class="table-cell">Estado</div><div class="table-cell">Acción</div>` : `<div class="table-cell">Nombre</div><div class="table-cell">Cédula</div>
              <div class="table-cell">Inscrito por</div>
              <div class="table-cell">Sucursal</div>
              <div class="table-cell"><button type="button" class="btn btn-link" id="group-by-instructor-btn" style="padding:0;font-size:inherit;">Instructor</button>${this.groupBy === 'instructor' ? '<span class="badge badge-secondary">Agrupado</span>' : ''}</div>
              <div class="table-cell">Fecha de creación</div>
              <div class="table-cell table-status-filter"><span>Estado</span><select id="student-status-column-filter" aria-label="Filtrar la columna Estado" title="Filtrar por estado">${statusOptions}</select></div>`}
            </div></div>
            <div class="table-body">${showingReservations ? this.renderReservationRows(pagedReservations) : this.renderStudentRows(pagedStudents)}</div>
          </div>
        </div>
        <div class="student-pagination">
          <span>Página ${page} de ${totalPages}</span><div>
            <button type="button" class="btn btn-secondary" data-page="${Math.max(page - 1, 1)}" ${page <= 1 ? 'disabled' : ''}>Anterior</button>
            <button type="button" class="btn btn-primary" data-page="${Math.min(page + 1, totalPages)}" ${page >= totalPages ? 'disabled' : ''}>Siguiente</button>
          </div>
        </div>` : `<div class="card-body" style="text-align:center;padding:3rem;"><p style="color:var(--gray-500);margin-bottom:1rem;">${showingReservations ? 'No hay cupos reservados que coincidan con los filtros seleccionados' : 'No hay estudiantes que coincidan con los filtros seleccionados'}</p>${showingReservations ? '' : '<button class="btn btn-primary" id="create-first-student">Registrar estudiante</button>'}</div>`;

      this.listParams = { ...params };
      this.studentsSnapshot = this.createSnapshot(orderedStudents);
      this.reservationsSnapshot = this.createReservationsSnapshot(reservations);
      this.bindStudentTableEvents(document.getElementById('student-filter-form'), async () => {
        const form = document.getElementById('student-filter-form');
        const data = Object.fromEntries(new FormData(form));
        const next = new URLSearchParams();
        if (data.studentScope === 'all') next.set('scope', 'all');
        else if (data.studentScope === 'created') next.set('scope', 'created');
        else if (data.studentScope === 'authored') next.set('scope', 'authored');
        else if (data.studentScope?.startsWith('branch:')) next.set('branch_id', data.studentScope.slice(7));
        for (const key of ['search', 'status', 'course_type', 'province', 'city', 'created_date']) if (data[key]) next.set(key, data[key]);
        if (this.registrationType) next.set('registration_type', this.registrationType);
        if (this.groupBy) next.set('group', this.groupBy);
        window.history.replaceState(null, null, `/students${next.toString() ? `?${next}` : ''}`);
        await this.refreshStudentTable(this.getStudentListParams(data), 1);
      });
      this.bindSummaryCardEvents(document.getElementById('student-filter-form'));
      this.bindRegistrationTabEvents(document.getElementById('student-filter-form'));
    } catch (error) {
      if (requestId !== this.studentListRequestId) return;
      console.error('No se pudo filtrar el listado de estudiantes:', error);
      container.innerHTML = '<div class="card-body"><div class="alert alert-danger">No se pudo actualizar la tabla. Inténtalo nuevamente.</div></div>';
    } finally {
      if (requestId === this.studentListRequestId) {
        container.removeAttribute('aria-busy');
        container.style.opacity = '';
      }
    }
  }

  bindStudentTableEvents(studentFilterForm, applyStudentFilters) {
    document.getElementById('student-status-column-filter')?.addEventListener('change', event => {
      studentFilterForm.elements.status.value = event.target.value;
      applyStudentFilters();
    });
    document.querySelectorAll('.table-row[data-student-id]').forEach(row => {
      row.addEventListener('click', () => {
        window.history.pushState(null, null, `/student-profile/${row.dataset.studentId}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    });
    document.querySelectorAll('.student-pagination button[data-page]').forEach(button => {
      button.addEventListener('click', async event => {
        const page = Number(event.currentTarget.dataset.page) || 1;
        const next = new URLSearchParams(window.location.search);
        if (page > 1) next.set('page', String(page)); else next.delete('page');
        window.history.replaceState(null, null, `/students${next.toString() ? `?${next}` : ''}`);
        const data = Object.fromEntries(new FormData(studentFilterForm));
        await this.refreshStudentTable(this.getStudentListParams(data), page);
      });
    });
    document.getElementById('group-by-instructor-btn')?.addEventListener('click', async () => {
      this.groupBy = this.groupBy === 'instructor' ? '' : 'instructor';
      const next = new URLSearchParams(window.location.search);
      if (this.groupBy) next.set('group', this.groupBy); else next.delete('group');
      next.delete('page');
      window.history.replaceState(null, null, `/students${next.toString() ? `?${next}` : ''}`);
      const data = Object.fromEntries(new FormData(studentFilterForm));
      await this.refreshStudentTable(this.getStudentListParams(data), 1);
    });
    document.getElementById('create-first-student')?.addEventListener('click', () => this.openStudentModal());
    document.querySelectorAll('[data-activate-reservation]').forEach(button => {
      button.addEventListener('click', () => {
        const reservation = (this.visibleReservations || []).find(item => String(item.id) === button.dataset.activateReservation);
        if (reservation) this.openReservationActivation(reservation);
      });
    });
    document.querySelectorAll('[data-delete-reservation]').forEach(button => {
      button.addEventListener('click', async () => {
        const reservation = (this.visibleReservations || [])
          .find(item => String(item.id) === String(button.dataset.deleteReservation));
        if (!reservation) return;
        const name = reservation.name || reservation.identification || 'esta persona';
        if (!window.confirm(`¿Eliminar la reserva de ${name}? El cupo quedará disponible inmediatamente.`)) return;
        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Eliminando...';
        const result = await StudentService.cancelTemporaryReservation(reservation.id);
        if (!result.success) {
          window.alert(result.error || 'No se pudo eliminar la reserva.');
          button.disabled = false;
          button.textContent = originalText;
          return;
        }
        await applyStudentFilters();
      });
    });
  }

  bindSummaryCardEvents(studentFilterForm, applyStudentFilters = null) {
    if (!studentFilterForm) return;
    document.querySelector('[data-open-disabled-students]')?.addEventListener('click', () => this.openDisabledStudentsModal(studentFilterForm));
    document.querySelectorAll('.student-summary-card[data-status]').forEach(card => {
      card.addEventListener('click', async () => {
        studentFilterForm.elements.status.value = card.dataset.status || '';
        if (applyStudentFilters) {
          await applyStudentFilters();
          return;
        }
        const data = Object.fromEntries(new FormData(studentFilterForm));
        const next = new URLSearchParams(window.location.search);
        next.delete('page');
        if (data.status) next.set('status', data.status); else next.delete('status');
        window.history.replaceState(null, null, `/students${next.toString() ? `?${next}` : ''}`);
        await this.refreshStudentTable(this.getStudentListParams(data), 1);
      });
    });
  }

  async getDisabledStudents(params) {
    const filters = { ...params, status: 'inhabilitado' };
    delete filters.registration_type;
    const response = await ApiService.getStudents(filters);
    if (!response.success || !Array.isArray(response.data)) throw new Error('No se pudieron consultar los estudiantes inhabilitados.');
    return response.data.map(student => StudentService.normalizeStudent(student));
  }

  async openDisabledStudentsModal(form) {
    if (this.disabledStudentsDialog?.isConnected) return;
    const opener = document.activeElement;
    const dialog = document.createElement('dialog');
    this.disabledStudentsDialog = dialog;
    dialog.className = 'disabled-students-dialog';
    dialog.setAttribute('aria-labelledby', 'disabled-students-title');
    dialog.innerHTML = `<div class="modal-header"><h2 id="disabled-students-title" class="modal-title">Estudiantes inhabilitados</h2><button type="button" class="modal-close" aria-label="Cerrar" data-close>&times;</button></div>
      <div class="modal-body"><label>Buscar por nombre o c&eacute;dula<input type="search" class="form-input" data-search></label>
      <p role="status" aria-live="polite">Cargando estudiantes...</p><div data-results></div></div>
      <div class="modal-footer"><button type="button" class="btn btn-secondary" data-previous>Anterior</button><span data-page></span><button type="button" class="btn btn-secondary" data-next>Siguiente</button></div>`;
    document.body.append(dialog);
    const close = () => dialog.close();
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    });
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    });
    dialog.addEventListener('close', () => { dialog.remove(); opener?.focus(); });
    dialog.showModal();
    const params = this.getStudentListParams(Object.fromEntries(new FormData(form)));
    const search = dialog.querySelector('[data-search]');
    search.value = params.search || '';
    delete params.search;
    let students = [], page = 1;
    const render = () => {
      const term = search.value.trim().toLocaleLowerCase('es');
      const visible = students.filter(student => `${student.firstName} ${student.lastName} ${student.cedula}`.toLocaleLowerCase('es').includes(term));
      const pages = Math.max(1, Math.ceil(visible.length / 10));
      page = Math.min(page, pages);
      dialog.querySelector('[role="status"]').textContent = `${visible.length} ${visible.length === 1 ? 'estudiante inhabilitado' : 'estudiantes inhabilitados'}`;
      dialog.querySelector('[data-results]').innerHTML = visible.length ? `<div class="disabled-students-table"><table><thead><tr><th>Estudiante</th><th>C&eacute;dula</th><th>Sucursal</th><th></th></tr></thead><tbody>${visible.slice((page - 1) * 10, page * 10).map(student => `<tr><td>${escapeHtml(`${student.firstName} ${student.lastName}`)}</td><td>${escapeHtml(student.cedula)}</td><td>${escapeHtml(student.branch || 'Sin sucursal')}</td><td><a class="btn btn-secondary" href="/student-profile/${encodeURIComponent(student.id)}" data-profile>Ver expediente</a></td></tr>`).join('')}</tbody></table></div>` : '<p>No hay estudiantes inhabilitados con estos filtros.</p>';
      dialog.querySelector('[data-page]').textContent = `${page} de ${pages}`;
      dialog.querySelector('[data-previous]').disabled = page <= 1;
      dialog.querySelector('[data-next]').disabled = page >= pages;
      dialog.querySelectorAll('[data-profile]').forEach(link => link.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); close();
        window.history.pushState(null, null, link.getAttribute('href'));
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    };
    search.oninput = () => { page = 1; render(); };
    dialog.querySelector('[data-previous]').onclick = () => { page--; render(); };
    dialog.querySelector('[data-next]').onclick = () => { page++; render(); };
    dialog.querySelector('[data-previous]').disabled = true;
    dialog.querySelector('[data-next]').disabled = true;
    search.disabled = true;
    try {
      students = await this.getDisabledStudents(params);
      if (!dialog.isConnected) return;
      render(); search.disabled = false; search.focus();
    } catch (error) {
      if (dialog.isConnected) {
        dialog.querySelector('[role="status"]').textContent = error.message || 'No se pudo cargar el listado.';
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary'; retry.textContent = 'Reintentar';
        retry.onclick = () => { dialog.close(); dialog.remove(); this.openDisabledStudentsModal(form); };
        dialog.querySelector('[data-results]').append(retry);
      }
    }
  }

  renderRegistrationTabs(students = [], activeType = 'REGULAR') {
    const types = [
      ['REGULAR', 'Curso normal'],
      ['ADDITIONAL_PRACTICE', 'Prácticas adicionales'],
      ['LICENSE_RENEWAL', 'Renovación de licencia'],
    ];
    return types.map(([value, label]) => {
      const count = Array.isArray(students)
        ? students.filter(student => String(student.registrationType || student.registration_type || 'REGULAR').toUpperCase() === value).length
        : (students.counts || []).filter(row => String(row.status || '').toLowerCase() !== 'inhabilitado'
          && String(row.registration_type || 'REGULAR').toUpperCase() === value)
          .reduce((total, row) => total + Number(row.count || 0), 0);
      const active = activeType === value;
      return `<button type="button" class="student-registration-tab ${active ? 'is-active' : ''}" data-registration-type="${value}" aria-pressed="${active}">${label}<b>${count}</b></button>`;
    }).join('');
  }

  bindRegistrationTabEvents(studentFilterForm) {
    if (!studentFilterForm) return;
    document.querySelectorAll('.student-registration-tab[data-registration-type]').forEach(button => {
      button.addEventListener('click', async () => {
        const nextType = button.dataset.registrationType || 'REGULAR';
        if (nextType === this.registrationType) return;
        this.registrationType = nextType;
        studentFilterForm.elements.status.value = '';
        const next = new URLSearchParams(window.location.search);
        next.set('registration_type', nextType);
        next.delete('status');
        next.delete('page');
        window.history.replaceState(null, null, `/students?${next}`);
        await this.refreshStudentTable(
          this.getStudentListParams(Object.fromEntries(new FormData(studentFilterForm))),
          1,
        );
      });
    });
  }

  async renderStudentModal(pageMode = false) {
    // La sucursal y el curso se resuelven al abrir el formulario. No consultar
    // las cuatro combinaciones antes de que exista una selección.
    const schedules = [];
    this.modalDemandNavigation = null;
    const canRegisterPayment = authService.can('PAYMENT_CREATE');
    const paymentMethods = canRegisterPayment ? await PaymentService.getAvailableMethods(authService.getEffectiveBranchId()) : [];
    const paymentOptions = paymentMethods.map(method => `<option value="${method.code}" data-requires-reference="${method.requires_reference ? 'true' : 'false'}">${method.name}</option>`).join('');
    const transferPaymentMethod = paymentMethods.find(method => (
      String(method.code || '').toLowerCase() === 'transferencia'
      || String(method.name || '').toLowerCase().includes('transferencia')
    ));
    const observationsField = (extraClass = '') => `
      <div class="form-group registration-observations-field ${extraClass}"${/(renewal|additional-practice)-observations-field/.test(extraClass) ? ' hidden' : ''}>
        <label class="form-label">Observaciones <small>(opcional)</small></label>
        <textarea class="form-textarea" name="notes" rows="3" maxlength="500" placeholder="Ejemplo: detalle especial, referencia interna o novedad del registro."></textarea>
        <div class="form-error"></div>
      </div>
    `;
    return `
      <div class="modal-overlay student-modal-overlay ${authService.getCurrentUser()?.role === 'instructor' && authService.can('STUDENT_CREATE') ? 'operational-instructor-registration' : ''}" id="student-modal-overlay" aria-hidden="true">
        <div class="modal student-modal" role="dialog" aria-modal="true" aria-labelledby="student-modal-title">
          <div class="modal-header">
            <div>
              <h2 class="modal-title" id="student-modal-title">Nuevo Estudiante</h2>
            </div>
            <button type="button" class="modal-close" id="student-modal-close" aria-label="${pageMode ? 'Volver a estudiantes' : 'Cerrar'}">${pageMode ? '←' : '&times;'}</button>
          </div>
          <form id="student-modal-form" class="form" novalidate onsubmit="return false;">
            <div class="modal-body student-modal-body">
              <div class="student-modal-steps" role="tablist" aria-label="Pasos del registro" style="--student-modal-step-count: ${canRegisterPayment ? 4 : 3}">
                <button type="button" class="student-modal-step-tab active" data-step="1">1. Horario</button>
                <button type="button" class="student-modal-step-tab" data-step="2">2. Datos</button>
                <button type="button" class="student-modal-step-tab" data-step="3">3. Documentos</button>
                ${canRegisterPayment ? '<button type="button" class="student-modal-step-tab" data-step="4">4. Pago</button>' : ''}
              </div>

              <section class="student-modal-step" data-step="2">
                <fieldset class="student-registration-types">
                  <legend>¿Qué desea registrar?</legend>
                  <label class="student-registration-type is-selected"><input type="radio" name="registrationMode" value="regular" checked><span class="student-registration-type__check"></span><span><strong>Curso de conducción</strong></span></label>
                  <label class="student-registration-type"><input type="radio" name="registrationMode" value="additional-practice"><span class="student-registration-type__check"></span><span><strong>Horas prácticas</strong></span></label>
                  <label class="student-registration-type"><input type="radio" name="registrationMode" value="license-renewal"><span class="student-registration-type__check"></span><span><strong>Examen para renovación</strong></span></label>
                  <input type="checkbox" name="additionalPractice" id="additional-practice-toggle" hidden>
                </fieldset>
                <div class="student-modal-section-title">
                  <h3>Datos del estudiante</h3>
                </div>

                <div id="additional-practice-cedula-slot" class="form-row additional-practice-only" hidden></div>

                <div class="form-row" id="student-data-cedula-row">
                  <div class="form-group" id="student-cedula-group">
                    <label class="form-label required">C&eacute;dula</label>
                    <input type="text" class="form-input" name="cedula" inputmode="numeric" maxlength="10" placeholder="1234567890" required>
                    <div class="form-error" id="student-cedula-error" aria-live="polite"></div>
                    <small id="registration-identity-status" role="status" aria-live="polite"></small>
                    <small id="additional-practice-person-status" class="additional-practice-only" hidden></small>
                    <label class="additional-practice-only" hidden><input type="checkbox" name="additionalPracticeFormerStudent"> Fue estudiante de la escuela</label>
                  </div>
                </div>

                <div class="form-row" id="student-name-row">
                  <div class="form-group">
                    <label class="form-label required">Nombre</label>
                    <input type="text" class="form-input" name="firstName" placeholder="Juan" required>
                    <div class="form-error"></div>
                  </div>
                  <div class="form-group">
                    <label class="form-label required">Apellido</label>
                    <input type="text" class="form-input" name="lastName" placeholder="Pérez" required>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="form-row" id="student-nationality-row">
                  <div class="form-group">
                    <label class="form-label" for="student-nationality">Nacionalidad</label>
                    <input type="text" class="form-input" id="student-nationality" name="nationality" list="student-nationality-options" maxlength="100" autocomplete="off" value="ECUATORIANA" placeholder="BUSCAR NACIONALIDAD">
                    <datalist id="student-nationality-options"></datalist>
                    <div class="form-error"></div>
                  </div>
                  <div class="form-group" id="student-identity-row">
                    <label class="form-label required">Fecha de Nacimiento</label>
                    <input type="date" class="form-input" name="birthDate" required>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="form-row">
                  <div class="form-group">
                    <label class="form-label required">Email</label>
                    <input type="email" class="form-input" name="email" placeholder="juan@example.com" required>
                    <div class="form-error"></div>
                  </div>
                  <div class="form-group">
                    <label class="form-label required">Teléfono</label>
                    <input type="tel" class="form-input" name="phone" placeholder="+1234567890" required>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="form-group">
                  <label class="form-label required">Dirección</label>
                  <textarea class="form-textarea" name="address" placeholder="Calle, número, ciudad..." required></textarea>
                  <div class="form-error"></div>
                </div>

                <div class="registration-session-branch" id="registration-session-branch" hidden>
                  <div><small>Sucursal del horario</small><strong id="registration-session-branch-name"></strong></div>
                  <button type="button" class="btn btn-light" id="change-registration-branch">Cambiar</button>
                </div>

                <div class="form-row" id="registration-location-row">
                  <div class="form-group">
                    <label class="form-label required">Provincia</label>
                    <select class="form-select" name="province" id="modal-province-select" required>
                      <option value="">Cargando provincias...</option>
                    </select>
                    <div class="form-error"></div>
                  </div>
                  <div class="form-group">
                    <label class="form-label required">Cantón</label>
                    <select class="form-select" name="city_id" id="modal-city-select" required>
                      <option value="">Seleccionar cantón...</option>
                    </select>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="form-row" id="registration-branch-row">
                  <div class="form-group" id="modal-branch-field">
                    <label class="form-label required">Sucursal</label>
                    <select class="form-select" name="branch" id="modal-branch-select" required disabled>
                      <option value="">Seleccionar sucursal...</option>
                    </select>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="regular-enrollment-only renewal-hidden" id="regular-course-fields">
                  <div class="form-row student-blood-transfer-row${canRegisterPayment ? ' single-column' : ''}">
                    <div class="form-group">
                      <label class="form-label required">Tipo de sangre</label>
                      <select class="form-select" name="bloodType" required>
                        <option value="">Seleccionar...</option>
                        <option value="O+">O+</option>
                        <option value="O-">O-</option>
                        <option value="A+">A+</option>
                        <option value="A-">A-</option>
                        <option value="B+">B+</option>
                        <option value="B-">B-</option>
                        <option value="AB+">AB+</option>
                        <option value="AB-">AB-</option>
                      </select>
                      <div class="form-error"></div>
                    </div>

                    ${!canRegisterPayment ? `
                    <div class="form-group student-transfer-column">
                      <div class="student-transfer-heading">
                        <label class="form-label" for="student-transfer-reference-input">Nro. comprobante</label>
                        <label class="student-transfer-check" for="student-transfer-payment">
                          <input type="checkbox" id="student-transfer-payment" data-payment-method="${transferPaymentMethod?.code || 'transferencia'}">
                          <span>Transferencia</span>
                        </label>
                      </div>
                      <div class="student-transfer-reference" id="student-transfer-reference" hidden>
                        <input class="form-input" id="student-transfer-reference-input" placeholder="N&uacute;mero de comprobante">
                        <input class="form-input" id="student-transfer-amount-input" type="number" min="0.01" step="0.01" placeholder="Valor transferido">
                        <div class="form-error" id="student-transfer-reference-error"></div>
                      </div>
                    </div>
                    ` : ''}
                  </div>

                  <div class="form-group">
                    <label class="form-label required">Curso</label>
                  <select class="form-select" name="course_id" id="modal-course-select" required disabled>
                    <option value="">Seleccione primero una sucursal...</option>
                  </select>
                    <div class="form-error"></div>
                  </div>
                </div>

                <div class="form-group regular-enrollment-only renewal-hidden" id="student-pickup-branch-field">
                  <label class="form-label required" for="student-pickup-branch">Recoger en</label>
                  <select class="form-select" name="pickupBranchId" id="student-pickup-branch" required>
                    <option value="">Cargando sucursales...</option>
                  </select>
                  <div class="form-error"></div>
                </div>

                <div class="staff-referral-field referral-eligible-field">
                  <p style="color: #b42318; font-size: 13px; margin: 0 0 8px;">Si aplica una promoción, selecciónala en el campo de abajo.</p>
                  <label class="form-label" for="student-referrer-search">Referido por <small>(opcional)</small></label>
                  <div class="staff-referral-search">
                    <input type="search" class="form-input" id="student-referrer-search" autocomplete="off" placeholder="Buscar personal, combo, Polic&iacute;a o universidad...">
                    <input type="hidden" name="referredByUserId" id="student-referrer-id">
                    <input type="hidden" name="discountBenefit" id="student-discount-benefit">
                    <div class="staff-referral-results" id="student-referrer-results" hidden></div>
                  </div>
                  <div class="staff-referral-selected" id="student-referrer-selected" hidden></div>
                  <label id="student-combo-size-field" hidden>Personas que se inscriben juntas
                    <input type="number" class="form-input" name="comboSize" id="student-combo-size" min="2" max="100" step="1" value="2" disabled>
                  </label>
                </div>
                ${observationsField('renewal-observations-field')}
              </section>

              <section class="student-modal-step" data-step="3">
                <div class="student-modal-section-title regular-enrollment-only">
                  <h3>Documentos del estudiante</h3>
                </div>

                <div class="registration-document-options regular-enrollment-only">
                  <label class="registration-document-field registration-file-dropzone" data-file-dropzone>
                    <span class="form-label">Cédula y carnet de la Cruz Roja en una sola hoja <small>(opcional)</small></span>
                    <span class="registration-dropzone-content">
                      <span class="registration-dropzone-icon" aria-hidden="true">⇧</span>
                      <strong>${window.matchMedia('(max-width: 768px)').matches ? 'Seleccionar PDF' : 'Arrastra y suelta el PDF aquí'}</strong>
                      <small>o haz clic para seleccionar el archivo</small>
                      <span class="registration-dropzone-file" data-file-name>Ningún archivo seleccionado</span>
                    </span>
                    <input type="file" name="registrationDocumentsPdfFile" accept=".pdf,application/pdf">
                  </label>
                  <span class="registration-document-divider">o</span>
                  <button type="button" class="btn btn-primary" id="mobile-registration-package-capture">
                    ${window.matchMedia('(max-width: 768px)').matches ? 'Seleccionar fotos de galeria' : 'Capturar documentos desde telefono'}
                  </button>
                  <input type="hidden" name="registrationDocumentsMobileFileUrl">
                  <input type="hidden" name="registrationDocumentsMobileIncludesBloodCard">
                  <input type="hidden" name="certificadoBachillerMobileFileUrl">
                </div>
                <small class="registration-document-saved-status" id="registration-documents-status"></small>
                <label class="registration-bachiller-check regular-enrollment-only">
                  <input type="checkbox" name="cedulaIndicatesBachiller">
                  La cédula indica bachiller
                </label>

                <label class="registration-document-field registration-certificate-field registration-file-dropzone regular-enrollment-only" data-file-dropzone>
                  <span class="form-label">Certificado de estudio <small>(opcional)</small></span>
                  <span class="registration-dropzone-content">
                    <span class="registration-dropzone-icon" aria-hidden="true">⇧</span>
                    <strong>Arrastra y suelta el certificado aquí</strong>
                    <small>PDF, JPG o PNG · también puedes hacer clic</small>
                    <span class="registration-dropzone-file" data-file-name>Ningún archivo seleccionado</span>
                  </span>
                  <input type="file" name="certificadoBachillerFile" accept=".pdf,.jpg,.jpeg,.png">
                  <small class="registration-certificate-help">
                    Si es titulo de bachiller, puede generarlo
                    <a href="https://servicios.educacion.gob.ec/titulacion25-web/faces/paginas/consulta-titulos-refrendados.xhtml" target="_blank" rel="noopener noreferrer">aqui</a>.
                  </small>
                </label>

                <div class="type-f-document-grid regular-enrollment-only" id="type-f-document-grid" hidden>
                <label class="registration-document-field registration-certificate-field registration-file-dropzone" id="disability-certificate-field" data-file-dropzone>
                  <span class="form-label required">Certificado de discapacidad</span>
                  <span class="registration-dropzone-content">
                    <span class="registration-dropzone-icon" aria-hidden="true">&#8679;</span>
                    <strong>Arrastra y suelta el certificado aqu&iacute;</strong>
                    <small>PDF, JPG o PNG &middot; obligatorio para Tipo F</small>
                    <span class="registration-dropzone-file" data-file-name>Ning&uacute;n archivo seleccionado</span>
                  </span>
                  <input type="file" name="certificadoDiscapacidadFile" accept=".pdf,.jpg,.jpeg,.png">
                  <div class="form-error" id="disability-certificate-error"></div>
                </label>

                <div class="form-group disability-percentage-field" id="disability-percentage-field">
                  <label class="form-label required" for="disability-percentage-range">Porcentaje de discapacidad</label>
                  <div class="disability-percentage-control">
                    <input id="disability-percentage-range" type="range" min="1" max="100" step="1" value="30" aria-label="Porcentaje de discapacidad">
                    <div style="display:flex;align-items:center;gap:6px">
                      <input class="form-input" type="number" name="disabilityPercentage" min="1" max="100" step="1" value="30" inputmode="numeric">
                      <strong aria-hidden="true">%</strong>
                    </div>
                  </div>
                  <small>Registra el porcentaje indicado en el certificado.</small>
                  <div class="form-error" id="disability-percentage-error"></div>
                </div>
                </div>

                <div class="student-document-grid regular-enrollment-only">
                  ${this.renderTwoSideDocumentUpload('cedula', 'Cédula de Identidad')}
                  ${this.renderTwoSideDocumentUpload('bloodTypeCard', 'Carnet de Tipo de Sangre')}
                  ${this.renderDocumentUpload('certificadoBachillerFile', 'Certificado de estudio', 'PDF, JPG o PNG')}
                </div>
                <div class="form-error" id="cedula-scan-error"></div>
                <div class="form-error" id="blood-type-card-error"></div>
                <div class="additional-practice-only additional-practice-documents" hidden>
                  <div class="alert alert-info" style="display:flex"><div class="alert-content" id="additional-practice-document-help">Busca primero a la persona para conocer los documentos requeridos.</div></div>
                  <span class="form-label">Documento (opcional)</span>
                  <div class="registration-document-options">
                    <label class="registration-document-field">
                      <input type="file" class="form-input" name="additionalPracticeDocumentsFile" accept=".pdf,application/pdf,image/jpeg,image/png" capture="environment">
                    </label>
                    <span class="registration-document-divider">o</span>
                    <button type="button" class="btn btn-primary" id="mobile-additional-practice-capture">Capturar desde tel&eacute;fono</button>
                  </div>
                  <input type="hidden" name="additionalPracticeMobileFileUrl">
                  <small class="registration-document-saved-status" id="additional-practice-documents-status"></small>
                  <div class="form-error" id="additional-practice-document-error"></div>
                </div>
              </section>

              <section class="student-modal-step active" data-step="1">
                <div class="student-modal-section-title regular-enrollment-only">
                  <h3>Horario de pr&aacute;cticas</h3>
                </div>

                <div class="regular-enrollment-only schedule-workflow">
                <div class="form-group">
                  <label class="form-label" for="registration-instructor-search">Buscar instructor</label>
                  <input type="search" class="form-input" id="registration-instructor-search" placeholder="Escribe el nombre del instructor" autocomplete="off">
                  <small id="registration-instructor-search-status" role="status" aria-live="polite"></small>
                  <div id="registration-instructor-search-results" hidden></div>
                </div>
                <input type="hidden" name="practicalMode" id="selected-practical-mode" value="classes">
                <div class="external-instructor-selector" id="external-instructor-selector" hidden></div>
                <div class="schedule-setup-grid">
                <section class="schedule-workflow-card" id="advanced-start-card" aria-labelledby="advanced-start-title">
                <div class="schedule-workflow-heading">
                  <span class="schedule-workflow-step">1</span>
                  <div><h4 id="advanced-start-title">Inicio anticipado</h4></div>
                </div>
                <div class="schedule-preferences-grid">
                <div class="form-group referred-instructor-field" hidden>
                  <label class="form-label" id="preferred-instructor-label">Instructor solicitado <small>(opcional)</small></label>
                  <select class="form-select" name="preferredInstructorId" id="preferred-instructor-select" disabled>
                    <option value="">Asignación automática</option>
                  </select>
                  <button type="button" class="btn btn-light" id="toggle-canton-instructors" hidden>Ver otros instructores del cantón</button>
                </div>
                <div class="advanced-practical-start">
                  <label class="advanced-practical-start-toggle" for="advanced-practical-start-enabled">
                    <input type="checkbox" name="advancedPracticalStartEnabled" id="advanced-practical-start-enabled">
                    <span><strong>Activar inicio anticipado</strong></span>
                  </label>
                  <div class="advanced-practical-start-fields" id="advanced-practical-start-fields" hidden>
                    <label class="form-label" for="practical-start-date">Fecha deseada</label>
                    <input class="form-input" type="date" name="practicalStartDate" id="practical-start-date">
                    <input type="hidden" name="practicalStartReason" value="Inicio anticipado solicitado durante la matr&iacute;cula">
                  </div>
                </div>
                </div>
                </section>
                <section class="schedule-workflow-card schedule-workflow-card--calendar" aria-labelledby="practice-schedule-title">
                <div class="schedule-workflow-heading schedule-workflow-heading--calendar">
                  <span class="schedule-workflow-step">2</span>
                  <div><h4 id="practice-schedule-title">Fecha y horario</h4></div>
                </div>
                ${this.renderScheduleModalitySelector()}
                </section>
                </div>
                <label class="registration-schedule-pending" id="registration-schedule-pending-control" for="registration-schedule-pending">
                  <input type="checkbox" name="schedulePending" id="registration-schedule-pending">
                  <span><strong>Registrar sin horario pr&aacute;ctico</strong><small>La persona puede pagar ahora y coordinar las pr&aacute;cticas despu&eacute;s desde su expediente.</small></span>
                </label>
                <div class="registration-schedule-pending-note" id="registration-schedule-pending-note" role="status" hidden>
                  El horario pr&aacute;ctico quedar&aacute; pendiente. Podr&aacute;s asignarlo despu&eacute;s desde el perfil del estudiante.
                </div>
                <div class="schedule-calendar-fullwidth">
                <div class="practical-schedule-panel">
                <div id="student-schedule-calendar">
                  ${this.renderScheduleCalendar(schedules)}
                </div>
                </div>
                <input type="hidden" name="scheduleId" id="selected-schedule-id">
                <input type="hidden" name="schedulePlan" id="selected-schedule-plan">
                <div class="schedule-selection-summary is-empty" id="schedule-selection-summary" aria-live="polite">
                  <span class="schedule-selection-summary-icon">&#10003;</span>
                  <div><small>Selecci&oacute;n actual</small><strong>A&uacute;n no has elegido un horario</strong></div>
                </div>
                <button type="button" class="btn btn-secondary temporary-reservation-toggle" id="temporary-reservation-toggle">Reservar este cupo</button>
                <div class="form-error" id="schedule-error"></div>
                </div>
                <section class="schedule-workflow-card schedule-workflow-card--theory" aria-labelledby="theory-schedule-title">
                <div class="schedule-workflow-heading">
                  <span class="schedule-workflow-step">4</span>
                  <div><h4 id="theory-schedule-title">Horario de teor&iacute;a</h4></div>
                </div>
                <div class="theory-schedule-panel">
                  <div class="enrollment-modality-selector theory-schedule-selector">${this.renderTheoryScheduleOptions()}</div>
                  <input type="hidden" name="theoryConfirmationAccepted" value="false">
                </div>
                <div class="form-error" id="theory-schedule-error"></div>
                </section>
                ${observationsField('regular-enrollment-observations-field')}
                </div>
                <div class="additional-practice-only additional-practice-schedule" hidden>
                  <div class="form-group">
                    <label class="form-label" for="additional-practice-course-preview">Curso</label>
                    <select class="form-select" id="additional-practice-course-preview">
                      <option value="">Selecciona carro o moto...</option>
                      <option value="carro">Clase B - Autom&oacute;vil</option>
                      <option value="moto">Clase A - Moto</option>
                    </select>
                  </div>
                  <div id="additional-practice-calendar-preview" hidden></div>

                </div>
                ${observationsField('additional-practice-only additional-practice-observations-field')}
              </section>

              ${canRegisterPayment ? `
                <section class="student-modal-step" data-step="4">
                  <div class="student-modal-section-title regular-enrollment-only">
                    <h3>Registrar pago</h3>
                  </div>
                  <div class="student-modal-section-title additional-practice-only" hidden><h3>Pago de prácticas</h3></div>

                  <label class="payment-registration-toggle">
                    <input type="checkbox" name="collectPayment" id="student-collect-payment" checked>
                    <span>
                      <strong>Registrar un pago ahora</strong>
                    </span>
                  </label>

                  <div id="student-payment-fields">
                    <div class="form-row">
                      <div class="form-group regular-enrollment-only">
                        <label class="form-label">Descuento ($)</label>
                        <input type="number" class="form-input" name="discountAmount" min="0" step="0.01" value="0" placeholder="0.00">
                        <div class="form-error" id="payment-discount-error"></div>
                      </div>
                      <div class="form-group">
                        <label class="form-label required">Valor recibido</label>
                        <input type="number" class="form-input" name="paymentAmount" min="0.01" step="0.01" placeholder="0.00">
                        <div class="form-error" id="payment-amount-error"></div>
                      </div>
                      <div class="form-group">
                        <label class="form-label required">Forma de pago</label>
                        <select class="form-select" name="paymentMethod">
                          <option value="">Seleccionar...</option>
                          ${paymentOptions}
                        </select>
                        <div class="form-error" id="payment-method-error"></div>
                      </div>
                    </div>
                    <div class="payment-registration-summary regular-enrollment-only" id="payment-registration-summary">
                      Selecciona un curso para calcular el valor final.
                    </div>
                    <div class="form-group">
                      <label class="form-label" id="payment-reference-label">Referencia</label>
                      <input class="form-input" name="paymentReference" placeholder="Número de comprobante o referencia">
                      <div class="form-error" id="payment-reference-error"></div>
                    </div>
                  </div>
                </section>
              ` : ''}

              <div id="student-modal-alert" class="alert" style="display: none;"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="student-modal-back" style="display: none;">Anterior</button>
              <button type="button" class="btn btn-secondary" id="student-modal-cancel">Cancelar</button>
              <button type="button" class="btn btn-primary" id="student-modal-next">Siguiente</button>
              <button type="submit" class="btn btn-primary" id="student-modal-submit" style="display: none;">${canRegisterPayment ? 'Completar registro' : 'Registrar Estudiante'}</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  bindRegistrationFileDropzones(form) {
    form?.querySelectorAll('[data-file-dropzone]').forEach(dropzone => {
      const input = dropzone.querySelector('input[type="file"]');
      const fileName = dropzone.querySelector('[data-file-name]');
      if (!input || dropzone.dataset.dropzoneReady === 'true') return;

      const updateFileName = () => {
        const file = input.files?.[0];
        if (fileName) fileName.textContent = file?.name || 'Ningún archivo seleccionado';
        dropzone.classList.toggle('has-file', Boolean(file));
      };
      const acceptsFile = file => {
        const accepted = String(input.accept || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
        if (!accepted.length) return true;
        const name = file.name.toLowerCase();
        const type = String(file.type || '').toLowerCase();
        return accepted.some(value => value.startsWith('.') ? name.endsWith(value) : type === value);
      };

      ['dragenter', 'dragover'].forEach(type => dropzone.addEventListener(type, event => {
        event.preventDefault();
        event.stopPropagation();
        dropzone.classList.add('is-dragging');
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }));
      ['dragleave', 'drop'].forEach(type => dropzone.addEventListener(type, event => {
        event.preventDefault();
        event.stopPropagation();
        dropzone.classList.remove('is-dragging');
      }));
      dropzone.addEventListener('drop', event => {
        const file = event.dataTransfer?.files?.[0];
        if (!file) return;
        if (!acceptsFile(file)) {
          this.showModalAlert('error', 'El tipo de archivo arrastrado no es válido para este documento.');
          return;
        }
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      input.addEventListener('change', updateFileName);
      updateFileName();
      dropzone.dataset.dropzoneReady = 'true';
    });
  }

  async mountStudentModalEvents() {
    const form = document.getElementById('student-modal-form');
    bindStudentIdentityFields(form);
    const provinceSelect = document.getElementById('modal-province-select');
    const citySelect = document.getElementById('modal-city-select');
    const branchSelect = document.getElementById('modal-branch-select');
    this.prepareScheduleFirstLayout();
    const initializingSteps = [...(form?.querySelectorAll('.student-modal-step') || [])];
    initializingSteps.forEach(step => { step.inert = true; });
    if (form) { form.dataset.initializing = 'true'; form.setAttribute('aria-busy','true'); }
    try {
    this.bindRegistrationFileDropzones(form);
    form?.querySelector('[name="cedulaIndicatesBachiller"]')?.addEventListener('change', event => {
      form.querySelectorAll('[name="certificadoBachillerFile"]').forEach(input => {
        input.disabled = event.target.checked;
        const field = input.closest('label') || input.parentElement;
        field.hidden = event.target.checked;
        field.style.display = event.target.checked ? 'none' : '';
      });
    });

    // Se conecta antes de cualquier await para impedir que el navegador haga
    // un envío HTML tradicional y cierre el modal si una carga inicial tarda.
    form?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        await this.handleStudentSubmit(event);
      } catch (error) {
        console.error('Error inesperado al registrar estudiante:', error);
        this.showModalAlert('error', error?.message || 'Ocurrió un error inesperado. El estudiante no fue registrado.');
        this.restoreSubmitButton(document.getElementById('student-modal-submit'));
      }
    });

    // Deben funcionar inmediatamente: la carga de provincias/cantones puede
    // tardar o fallar, pero no debe dejar el formulario sin forma de cerrarse.
    const closeButton = document.getElementById('student-modal-close');
    const cancelButton = document.getElementById('student-modal-cancel');
    
    // Remover listeners anteriores antes de agregar nuevos
    if (closeButton && !closeButton.dataset.listenerAttached) {
      closeButton.addEventListener('click', () => this.closeStudentModal());
      closeButton.dataset.listenerAttached = 'true';
    }
    if (cancelButton && !cancelButton.dataset.listenerAttached) {
      cancelButton.addEventListener('click', () => this.closeStudentModal());
      cancelButton.dataset.listenerAttached = 'true';
    }

    await this.loadModalLocations(provinceSelect, citySelect, branchSelect);

    document.getElementById('student-collect-payment')?.addEventListener('change', event => {
      const fields = document.getElementById('student-payment-fields');
      if (fields) fields.style.display = event.target.checked ? 'block' : 'none';
    });
    const transferCheck = document.getElementById('student-transfer-payment');
    const transferReference = document.getElementById('student-transfer-reference');
    const transferReferenceInput = document.getElementById('student-transfer-reference-input');
    const transferAmountInput = document.getElementById('student-transfer-amount-input');
    const paymentMethodSelect = form?.querySelector('[name="paymentMethod"]');
    const paymentReferenceInput = form?.querySelector('[name="paymentReference"]');
    const syncTransferReference = () => {
      if (paymentReferenceInput && transferReferenceInput) paymentReferenceInput.value = transferReferenceInput.value;
    };
    transferCheck?.addEventListener('change', event => {
      const transferMethod = event.currentTarget.dataset.paymentMethod;
      const collectPayment = document.getElementById('student-collect-payment');
      if (event.currentTarget.checked) {
        if (transferReference) transferReference.hidden = false;
        if (transferReferenceInput) {
          transferReferenceInput.required = true;
          transferReferenceInput.value = paymentReferenceInput?.value || transferReferenceInput.value;
          setTimeout(() => transferReferenceInput.focus(), 0);
        }
        if (transferAmountInput) transferAmountInput.required = true;
        if (collectPayment) {
          collectPayment.checked = true;
          collectPayment.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (paymentMethodSelect) {
          paymentMethodSelect.value = transferMethod;
          paymentMethodSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (paymentMethodSelect?.value === transferMethod) {
        paymentMethodSelect.value = '';
        paymentMethodSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (!event.currentTarget.checked) {
        if (transferReference) transferReference.hidden = true;
        if (transferReferenceInput) {
          transferReferenceInput.required = false;
          transferReferenceInput.value = '';
        }
        if (transferAmountInput) {
          transferAmountInput.required = false;
          transferAmountInput.value = '';
        }
        if (paymentReferenceInput) paymentReferenceInput.value = '';
        const transferReferenceError = document.getElementById('student-transfer-reference-error');
        if (transferReferenceError) transferReferenceError.textContent = '';
      }
    });
    transferReferenceInput?.addEventListener('input', syncTransferReference);
    paymentMethodSelect?.addEventListener('change', event => {
      if (transferCheck) {
        const isTransfer = event.currentTarget.value === transferCheck.dataset.paymentMethod;
        transferCheck.checked = isTransfer;
        if (transferReference) transferReference.hidden = !isTransfer;
        if (transferReferenceInput) {
          transferReferenceInput.required = isTransfer;
          if (isTransfer && paymentReferenceInput?.value && !transferReferenceInput.value) {
            transferReferenceInput.value = paymentReferenceInput.value;
          }
        }
      }
    });
    document.getElementById('additional-practice-toggle')?.addEventListener('change', event => this.toggleAdditionalPracticeMode(event.target.checked));
    form?.querySelector('#registration-schedule-pending')?.addEventListener('change', () => this.setRegistrationSchedulePendingMode());
    form?.querySelectorAll('[name="registrationMode"]').forEach(input => input.addEventListener('change', event => this.setRegistrationMode(event.target.value)));
    form?.querySelectorAll('[data-practical-mode]').forEach(button => button.addEventListener('click', () => this.setPracticalMode(button.dataset.practicalMode)));
    const referrerSearch = document.getElementById('student-referrer-search');
    referrerSearch?.addEventListener('input', event => this.scheduleReferralStaffSearch(event.target.value));
    referrerSearch?.addEventListener('focus', event => {
      if (event.target.value.trim().length >= 2) this.scheduleReferralStaffSearch(event.target.value, 0);
    });
    document.getElementById('student-referrer-results')?.addEventListener('mousedown', event => {
      const option = event.target.closest('[data-referrer-id]');
      if (!option) return;
      event.preventDefault();
      this.selectReferralStaff(option.dataset.referrerId);
    });
    document.getElementById('student-referrer-selected')?.addEventListener('click', event => {
      if (event.target.closest('[data-clear-referrer]')) this.clearReferralStaff();
    });
    form?.querySelector('[name="cedula"]')?.addEventListener('input', event => {
      this.setReservationIdentityLock(false);
      if (!this.validateCedulaLive(event.target)) return;
      if (form.querySelector('[name="additionalPractice"]')?.checked) this.scheduleAdditionalPracticeResolution(event.target.value);
      else this.scheduleRegistrationIdentityLookup(event.target.value);
    });
    form?.querySelector('[name="cedula"]')?.addEventListener('blur', event => this.validateCedulaLive(event.target, true));
    form?.querySelector('[name="additionalPracticeDays"]')?.addEventListener('change', () => this.updateAdditionalPracticePrice());
    form?.querySelector('[name="additionalPracticeDays"]')?.addEventListener('change', () => this.renderAdditionalPracticeDateOptions());
    form?.querySelector('[name="additionalPracticeStartDate"]')?.addEventListener('change', () => this.renderAdditionalPracticeDateOptions());
    form?.querySelector('[name="additionalPracticeFormerStudent"]')?.addEventListener('change', () => this.updateAdditionalPracticePrice());
    form?.querySelector('#additional-practice-course-preview')?.addEventListener('change', () => {
      this.additionalPracticeCalendarOffset = 0;
      this.additionalPracticeCalendarCycleIndex = 0;
      this.additionalPracticeSelections = [];
      this.additionalPracticeCalendarInstructor = null;
      this.loadAdditionalPracticeCalendar();
    });
    form?.querySelectorAll('[data-additional-practice-time]').forEach(button => button.addEventListener('click', () => {
      if (button.hidden) return;
      const input = form.querySelector('[name="additionalPracticeTime"]');
      const selecting = input.value !== button.dataset.additionalPracticeTime;
      input.value = selecting ? button.dataset.additionalPracticeTime : '';
      form.querySelectorAll('[data-additional-practice-time]').forEach(item => {
        const active = selecting && item === button;
        item.classList.toggle('selected', active);
        item.setAttribute('aria-pressed', String(active));
        item.querySelector('span').textContent = active ? 'Seleccionado' : 'Seleccionar';
      });
      document.getElementById('additional-practice-time-error').textContent = '';
      this.scheduleAdditionalPracticeAvailability();
    }));
    this.renderAdditionalPracticeDateOptions();
    ['additionalPracticeInstructor','additionalPracticeStartDate','additionalPracticeTime','additionalPracticeDays'].forEach(name => {
      form?.querySelector(`[name="${name}"]`)?.addEventListener('change', () => this.scheduleAdditionalPracticeAvailability());
    });

    const nextButton = document.getElementById('student-modal-next');
    const backButton = document.getElementById('student-modal-back');
    
    if (nextButton && !nextButton.dataset.listenerAttached) {
      nextButton.addEventListener('click', () => this.goToNextModalStep());
      nextButton.dataset.listenerAttached = 'true';
    }
    if (backButton && !backButton.dataset.listenerAttached) {
      backButton.addEventListener('click', () => this.goToPreviousModalStep());
      backButton.dataset.listenerAttached = 'true';
    }
    document.getElementById('temporary-reservation-toggle')?.addEventListener('click', () => this.openTemporaryReservationDaysModal());
    
    document.querySelectorAll('.student-modal-step-tab').forEach(tab => {
      if (!tab.dataset.listenerAttached) {
        tab.addEventListener('click', () => this.goToModalStep(Number(tab.dataset.step)));
        tab.dataset.listenerAttached = 'true';
      }
    });
    document.querySelectorAll('.schedule-option').forEach(option => this.bindScheduleOptionInteraction(option));
    document.getElementById('student-schedule-calendar')?.addEventListener('click', async event => {
      const compactOption = event.target.closest('[data-mobile-time]');
      if (compactOption) {
        const calendar = compactOption.closest('.enrollment-calendar');
        const source = [...calendar.querySelectorAll('.schedule-option')].find(cell =>
          cell.dataset.time === compactOption.dataset.mobileTime && !cell.disabled
          && !cell.classList.contains('disabled'));
        if (source) await this.handleScheduleCellClick(source);
        this.updateMobileTimePicker(calendar);
        return;
      }
      const availabilityToggle = event.target.closest('[data-instructor-availability-toggle]');
      if (availabilityToggle) {
        await this.toggleInstructorAvailabilityStart();
        return;
      }
      const rotationToggle = event.target.closest('.schedule-rotation-toggle');
      if (rotationToggle) {
        const calendar = rotationToggle.closest('.enrollment-calendar');
        const enabled = !rotationToggle.classList.contains('active');
        this.resetCalendarSelection(calendar);
        rotationToggle.classList.toggle('active', enabled);
        rotationToggle.setAttribute('aria-pressed', String(enabled));
        this.syncRotationState(calendar);
        return;
      }
      const instructorButton = event.target.closest('[data-course-instructor-id]');
      if (!instructorButton) return;
      const branchId = document.getElementById('modal-branch-select')?.selectedOptions?.[0]?.dataset?.branchId
        || this.studentModalScheduleContext?.branchId
        || authService.getEffectiveBranchId();
      if (instructorButton.disabled) return;
      if (!branchId) {
        this.showModalAlert('error', 'Selecciona nuevamente la sucursal antes de cambiar de instructor.');
        return;
      }
      const instructorId = instructorButton.dataset.courseInstructorId || null;
      this.scheduleInstructorExplicit = Boolean(instructorId);
      document.querySelectorAll('#student-schedule-calendar [data-course-instructor-id]').forEach(button => {
        const selected = String(button.dataset.courseInstructorId || '') === String(instructorId || '');
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      this.scheduleInstructorFilterId = instructorId;
      const preferredSelect = document.getElementById('preferred-instructor-select');
      if (preferredSelect && instructorId && [...preferredSelect.options].some(option => option.value === instructorId)) {
        preferredSelect.value = instructorId;
      } else if (preferredSelect && instructorId) {
        const option = document.createElement('option');
        option.value = instructorId;
        option.textContent = instructorButton.dataset.courseInstructorName || instructorButton.textContent.trim();
        preferredSelect.appendChild(option);
        preferredSelect.value = instructorId;
      } else if (preferredSelect && !instructorId) {
        preferredSelect.value = '';
      }
      this.useInstructorFirstAvailability = false;
      this.instructorFirstAvailabilityDate = null;
      const advancedToggle = document.getElementById('advanced-practical-start-enabled');
      const practicalDate = document.getElementById('practical-start-date');
      if (advancedToggle) advancedToggle.checked = false;
      if (practicalDate) practicalDate.value = '';
      await this.reloadModalSchedules(branchId, instructorId, null);
    });
    document.querySelectorAll('.enrollment-modality-button[data-modality]').forEach(button => {
      button.addEventListener('click', async () => {
        document.querySelectorAll('.enrollment-modality-button[data-modality]').forEach(item => {
          item.classList.toggle('active', item === button);
          item.setAttribute('aria-pressed', String(item === button));
        });
        document.getElementById('selected-enrollment-modality').value = button.dataset.modality;
        document.querySelectorAll('.enrollment-calendar').forEach(calendar => this.resetCalendarSelection(calendar));
        const branchId = document.querySelector('#student-modal-form [name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId;
        if (branchId && !this.recordEditContext) await this.reloadModalSchedules(branchId);
        this.syncScheduleOptions();
      });
    });
    this.bindTheoryScheduleOptions();
    document.querySelectorAll('.calendar-window-btn').forEach(button => {
      button.addEventListener('click', () => {
        this.shiftCalendarWindow(button.closest('.enrollment-calendar'), Number(button.dataset.direction));
      });
    });
    document.querySelectorAll('.course-cycle-btn').forEach(button => {
      button.addEventListener('click', () => this.shiftEnrollmentCycle(button, Number(button.dataset.cycleDirection)));
    });
    document.getElementById('mobile-registration-package-capture')?.addEventListener('click', () => this.openRegistrationMobileCapturePackage());
    document.getElementById('mobile-additional-practice-capture')?.addEventListener('click', () => this.openRegistrationMobileCapturePackage({ additionalPractice: true }));
    form?.querySelector('[name="registrationDocumentsPdfFile"]')?.addEventListener('change', event => {
      if (!event.target.files?.[0]) return;
      const file = event.target.files[0];
      if (file.size > 9 * 1024 * 1024) {
        event.target.value = '';
        const error = document.getElementById('cedula-scan-error');
        if (error) error.textContent = 'El PDF no puede superar 9 MB. Comprímelo o captura los documentos desde el teléfono.';
        return;
      }
      const mobileInput = form.querySelector('[name="registrationDocumentsMobileFileUrl"]');
      if (mobileInput) mobileInput.value = '';
      const certificateMobileInput = form.querySelector('[name="certificadoBachillerMobileFileUrl"]');
      if (certificateMobileInput) certificateMobileInput.value = '';
      const status = document.getElementById('registration-documents-status');
      if (status) status.textContent = '';
    });
    form?.querySelector('[name="additionalPracticeDocumentsFile"]')?.addEventListener('change', event => {
      if (!event.target.files?.[0]) return;
      const mobileInput = form.querySelector('[name="additionalPracticeMobileFileUrl"]');
      if (mobileInput) mobileInput.value = '';
      const status = document.getElementById('additional-practice-documents-status');
      if (status) status.textContent = '';
    });
    document.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateCalendarWindow(calendar));
    form?.querySelector('[name="course_id"]')?.addEventListener('change', async () => {
      this.updateRegistrationPaymentSummary();
      this.updateDisabilityCertificateRequirement();
      this.useInstructorFirstAvailability = false;
      this.instructorFirstAvailabilityDate = null;
      this.scheduleInstructorFilterId = null;
      this.scheduleInstructorExplicit = false;
      const preferredInstructor = document.getElementById('preferred-instructor-select');
      if (preferredInstructor) preferredInstructor.value = '';
      const branchId = branchSelect?.selectedOptions?.[0]?.dataset?.branchId;
      if (branchId) {
        await this.loadModalReferredInstructors(branchId);
        await this.reloadModalSchedules(branchId);
      } else {
        this.renderModalReferredInstructorOptions();
      }
      this.syncScheduleOptions();
    });
    const disabilityRange = document.getElementById('disability-percentage-range');
    const disabilityNumber = form?.querySelector('[name="disabilityPercentage"]');
    const syncDisabilityPercentage = (source, target) => {
      const value = Math.min(100, Math.max(1, Number(source.value) || 1));
      source.value = String(value);
      target.value = String(value);
    };
    disabilityRange?.addEventListener('input', () => syncDisabilityPercentage(disabilityRange, disabilityNumber));
    disabilityNumber?.addEventListener('input', () => syncDisabilityPercentage(disabilityNumber, disabilityRange));
    form?.querySelector('[name="discountAmount"]')?.addEventListener('input', () => this.updateRegistrationPaymentSummary());
    form?.querySelector('[name="preferredInstructorId"]')?.addEventListener('change', async event => {
      this.scheduleInstructorFilterId = event.target.value || null;
      this.scheduleInstructorExplicit = Boolean(event.target.value);
      const branchId = branchSelect?.selectedOptions?.[0]?.dataset?.branchId;
      this.useInstructorFirstAvailability = false;
      this.instructorFirstAvailabilityDate = null;
      const toggle = document.getElementById('advanced-practical-start-enabled');
      const date = document.getElementById('practical-start-date');
      if (toggle) toggle.checked = false;
      if (date) date.value = '';
      if (branchId) await this.reloadModalSchedules(branchId, event.target.value || null, null, {forceAllSchedulesRefresh:true});
    });
    document.getElementById('toggle-canton-instructors')?.addEventListener('click', () => {
      this.showCantonReferralInstructors = !this.showCantonReferralInstructors;
      this.renderModalReferredInstructorOptions();
    });
    this.registrationInstructorSearchObserver?.disconnect();
    const instructorSearch=document.getElementById('registration-instructor-search');
    const filterInstructors=()=>{
      const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es').trim();
      const terms=normalize(instructorSearch?.value).split(/\s+/).filter(Boolean);
      const buttons=[...document.querySelectorAll('#student-schedule-calendar [data-course-instructor-id],#external-instructor-selector [data-external-instructor-id]')];
      for(const button of buttons){
        const match=terms.every(term=>normalize(button.textContent).includes(term));
        button.hidden=!match;button.style.display=match?'':'none';
      }
      const courseId=document.getElementById('modal-course-select')?.value;
      const matches=(this.modalBranchInstructors||[]).filter(instructor=>(instructor.courses||[]).some(course=>String(course.id)===String(courseId))&&terms.every(term=>normalize(instructor.name).includes(term)));
      const results=document.getElementById('registration-instructor-search-results');
      if(results){
        results.hidden=!terms.length||Boolean(this.instructorSuggestionsDismissed);
        results.innerHTML=terms.length?matches.map(instructor=>'<button type="button" class="btn btn-light" style="display:block;width:100%;text-align:left;margin-top:6px" data-instructor-search-id="'+escapeHtml(instructor.id)+'">'+escapeHtml(instructor.name)+' · '+escapeHtml((instructor.home_branch||'').trim())+'</button>').join(''):'';
      }
      const status=document.getElementById('registration-instructor-search-status');
      if(status)status.textContent=terms.length?(matches.length?'':'No hay instructores que coincidan para este curso.') : '';
    };
    instructorSearch?.addEventListener('input',()=>{this.instructorSuggestionsDismissed=false;filterInstructors();});
    instructorSearch?.addEventListener('focus',()=>{this.instructorSuggestionsDismissed=false;filterInstructors();});
    instructorSearch?.addEventListener('keydown',event=>{
      if(event.key==='Escape'){const results=document.getElementById('registration-instructor-search-results');if(results)results.hidden=true;}
    });
    instructorSearch?.closest('.form-group')?.addEventListener('focusout',event=>{
      if(!event.currentTarget.contains(event.relatedTarget)){
        const results=document.getElementById('registration-instructor-search-results');if(results)results.hidden=true;
      }
    });
    document.getElementById('registration-instructor-search-results')?.addEventListener('click',event=>{
      const button=event.target.closest('[data-instructor-search-id]');
      if(!button)return;
      const instructor=(this.modalBranchInstructors||[]).find(item=>item.id===button.dataset.instructorSearchId);
      const select=document.getElementById('preferred-instructor-select');
      if(!instructor||!select)return;
      if(![...select.options].some(option=>option.value===instructor.id))select.add(new Option(instructor.name,instructor.id));
      this.instructorSuggestionsDismissed=true;
      select.value=instructor.id;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      const results=document.getElementById('registration-instructor-search-results');
      if(results)results.hidden=true;
      if(instructorSearch)instructorSearch.value=instructor.name;
    });
    this.registrationInstructorSearchObserver=new MutationObserver(filterInstructors);
    for(const id of ['student-schedule-calendar','external-instructor-selector']){
      const host=document.getElementById(id);
      if(host)this.registrationInstructorSearchObserver.observe(host,{childList:true,subtree:true});
    }
    filterInstructors();
    document.getElementById('external-instructor-selector')?.addEventListener('click', event => {
      const button = event.target.closest('[data-external-instructor-id]');
      if (!button) return;
      const select = document.getElementById('preferred-instructor-select');
      const instructorId = button.dataset.externalInstructorId || '';
      if (select && instructorId && ![...select.options].some(option => option.value === instructorId)) {
        select.add(new Option(button.textContent.trim(), instructorId));
      }
      if (select) {
        select.value = instructorId;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const pickup = document.querySelector('#external-instructor-selector .instructor-pickup-location');
      if (pickup) pickup.hidden = !instructorId;
      document.querySelectorAll('#external-instructor-selector [data-external-instructor-id]').forEach(item => {
        item.classList.toggle('active', item === button);
      });
    });
    const advancedStartToggle = document.getElementById('advanced-practical-start-enabled');
    const advancedStartFields = document.getElementById('advanced-practical-start-fields');
    const practicalStartInput = document.getElementById('practical-start-date');
    if (practicalStartInput) {
      const now = new Date();
      practicalStartInput.min = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    advancedStartToggle?.addEventListener('change', async event => {
      if (advancedStartFields) advancedStartFields.hidden = !event.target.checked;
      if (!event.target.checked && practicalStartInput) practicalStartInput.value = '';
      const branchId = branchSelect?.selectedOptions?.[0]?.dataset?.branchId;
      if (branchId) await this.reloadModalSchedules(branchId);
    });
    practicalStartInput?.addEventListener('change', async () => {
      if (!advancedStartToggle?.checked) return;
      const branchId = branchSelect?.selectedOptions?.[0]?.dataset?.branchId;
      if (branchId) await this.reloadModalSchedules(branchId);
    });
    } finally {
      initializingSteps.forEach(step => { step.inert = false; });
      if (form) { form.dataset.initializing = 'false'; form.removeAttribute('aria-busy'); }
    }
  }

  prepareScheduleFirstLayout() {
    const scheduleStep = document.querySelector('.student-modal-step[data-step="1"]');
    const scheduleWorkflow = scheduleStep?.querySelector('.schedule-workflow');
    if (!scheduleStep || !scheduleWorkflow) return;
    const firstStepFields = [
      document.querySelector('.student-registration-types'),
      document.getElementById('registration-session-branch'),
      document.getElementById('registration-location-row'),
      document.getElementById('registration-branch-row'),
    ].filter(Boolean);
    firstStepFields.forEach(element => scheduleStep.insertBefore(element, scheduleWorkflow));
    const courseSelect = document.getElementById('modal-course-select');
    const courseGroup = courseSelect?.closest('.form-group');
    if (courseGroup && !document.getElementById('schedule-course-row')) {
      const courseRow = document.createElement('div');
      courseRow.id = 'schedule-course-row';
      courseRow.className = 'form-row regular-enrollment-only renewal-hidden';
      courseRow.appendChild(courseGroup);
      const instructorSearchGroup=document.getElementById('registration-instructor-search')?.closest('.form-group');
      if(instructorSearchGroup)courseRow.appendChild(instructorSearchGroup);
      scheduleStep.insertBefore(courseRow, scheduleWorkflow);
    }
  }

  async prepareInstructorAvailabilityWindow(instructorId) {
    const toggle = document.getElementById('advanced-practical-start-enabled');
    const fields = document.getElementById('advanced-practical-start-fields');
    const input = document.getElementById('practical-start-date');
    if (!toggle || !fields || !input) return null;
    if (!instructorId) {
      toggle.checked = false;
      fields.hidden = true;
      input.value = '';
      return null;
    }
    const form = document.getElementById('student-modal-form');
    const branchId = form?.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId;
    const courseId = form?.querySelector('[name="course_id"]')?.value;
    if (!branchId || !courseId) return null;
    try {
      const result = await ApiService.getInstructorFirstAvailability({ branch_id: branchId, course_id: courseId, instructor_id: instructorId, modality: 'normal' });
      const availability = result.data || null;
      toggle.checked = Boolean(availability?.advanced);
      fields.hidden = !availability?.advanced;
      input.value = availability?.advanced ? availability.date : '';
      return availability;
    } catch (error) {
      console.warn('No se pudo calcular la primera disponibilidad del instructor:', error.message);
      toggle.checked = false;
      fields.hidden = true;
      input.value = '';
      return null;
    }
  }

  async toggleInstructorAvailabilityStart() {
    // Este control amplía el calendario sin cambiar la fecha real del curso.
    // Las celdas ocupadas solo se habilitan al escoger la modalidad Solo examen.
    this.useInstructorFirstAvailability = !this.useInstructorFirstAvailability;
    
    const instructorId = this.scheduleInstructorFilterId || document.getElementById('preferred-instructor-select')?.value;
    const branchId = document.getElementById('modal-branch-select')?.selectedOptions?.[0]?.dataset?.branchId;
    
    // Si no hay instructor o rama seleccionados, solo actualizar la UI
    if (!instructorId || !branchId) {
      return;
    }
    
    await this.reloadModalSchedules(branchId, instructorId, null);
  }

  async toggleAdditionalPracticeMode(enabled) {
    const form = document.getElementById('student-modal-form');
    this.additionalPracticeStudent = null;
    this.additionalPracticeResolved = false;
    const formerStudent = form?.querySelector('[name="additionalPracticeFormerStudent"]');
    if (formerStudent) { formerStudent.checked = false; formerStudent.disabled = false; }
    document.querySelectorAll('.regular-enrollment-only').forEach(element => { element.hidden = enabled; });
    document.querySelectorAll('.additional-practice-only').forEach(element => { element.hidden = !enabled; });
    const cedulaGroup = document.getElementById('student-cedula-group');
    const cedulaSlot = document.getElementById('additional-practice-cedula-slot');
    const identityRow = document.getElementById('student-data-cedula-row');
    if (cedulaGroup) {
      if (enabled && cedulaSlot) cedulaSlot.appendChild(cedulaGroup);
      if (!enabled && identityRow) identityRow.insertBefore(cedulaGroup, identityRow.firstChild);
    }
    form?.querySelectorAll('#regular-course-fields select, .regular-enrollment-only input, .regular-enrollment-only select').forEach(field => {
      field.disabled = enabled;
    });
    const title = document.getElementById('student-modal-title');
    if (title) title.textContent = enabled ? 'Registrar prácticas adicionales' : 'Nuevo Estudiante';
    const submit = document.getElementById('student-modal-submit');
    if (submit) submit.textContent = enabled ? 'Registrar prácticas' : (authService.can('PAYMENT_CREATE') ? 'Completar registro' : 'Registrar Estudiante');
    if (enabled) {
      const instructors = await StudentService.getInstructors();
      const select = form?.querySelector('[name="additionalPracticeInstructor"]');
      if (select) select.innerHTML = '<option value="">Seleccionar instructor...</option>' + instructors.map(item => `<option value="${item.id}">${String(item.name || '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))}</option>`).join('');
      const date = form?.querySelector('[name="additionalPracticeStartDate"]');
      if (date && !date.value) date.value = new Date().toISOString().slice(0, 10);
      const currentCedula = form?.querySelector('[name="cedula"]')?.value;
      if (currentCedula) this.scheduleAdditionalPracticeResolution(currentCedula);
    }
    this.updateAdditionalPracticePrice();
  }

  async setRegistrationMode(mode = 'regular') {
    const form = document.getElementById('student-modal-form');
    const isAdditionalPractice = mode === 'additional-practice';
    const isRenewal = mode === 'license-renewal';
    const toggle = document.getElementById('additional-practice-toggle');
    if (toggle) toggle.checked = isAdditionalPractice;
    await this.toggleAdditionalPracticeMode(isAdditionalPractice);
    document.querySelectorAll('.student-registration-type').forEach(card => card.classList.toggle('is-selected', card.querySelector('input')?.checked));
    document.querySelectorAll('.renewal-hidden').forEach(element => { element.hidden = isRenewal || isAdditionalPractice; });
    document.querySelectorAll('.referral-eligible-field').forEach(element => { element.hidden = isRenewal; });
    document.querySelectorAll('.renewal-observations-field').forEach(element => { element.hidden = !isRenewal; });
    document.querySelectorAll('.regular-enrollment-observations-field').forEach(element => { element.hidden = isRenewal || isAdditionalPractice; });
    document.querySelectorAll('.additional-practice-observations-field').forEach(element => { element.hidden = isRenewal || !isAdditionalPractice; });
    document.querySelectorAll('.student-modal-step-tab').forEach(tab => { tab.hidden = isRenewal && Number(tab.dataset.step) !== 2; });
    form?.querySelectorAll('.renewal-hidden input, .renewal-hidden select, .renewal-hidden textarea').forEach(field => { field.disabled = isRenewal || isAdditionalPractice; });
    form?.querySelectorAll('.referral-eligible-field input').forEach(field => { field.disabled = isRenewal; });
    this.setNormalCourseRequiredFields(!isRenewal && !isAdditionalPractice);
    this.setTemporaryReservationFieldsOptional(isRenewal || this.temporaryReservationMode);
    const birthDate = form?.querySelector('[name="birthDate"]');
    if (birthDate) {
      birthDate.disabled = isAdditionalPractice;
      if (isAdditionalPractice) birthDate.required = false;
      birthDate.closest('.form-group').hidden = isAdditionalPractice;
    }
    const title = document.getElementById('student-modal-title');
    if (title) title.textContent = isRenewal ? 'Registrar renovación de licencia' : (isAdditionalPractice ? 'Registrar prácticas adicionales' : 'Nuevo Estudiante');
    document.querySelector('.student-modal-steps')?.classList.toggle('renewal-mode', isRenewal);
    this.goToModalStep(isRenewal ? 2 : 1);
  }

  validateExistingStudentCourse() {
    const form=document.getElementById('student-modal-form');
    if (this.recordEditContext || this.activatingReservation
      || form?.querySelector('[name="registrationMode"]:checked')?.value!=='regular') return true;
    const student=this.registrationIdentityStudent;
    if (String(student?.identification || student?.cedula)!==String(form?.elements.cedula?.value)
      || !(student?.active_course_ids || []).includes(form?.elements.course_id?.value)) return true;
    this.showModalAlert('error','Este estudiante ya tiene una matricula vigente en el mismo curso.');
    this.goToModalStep(1);
    return false;
  }

  validateCedulaLive(input, onBlur = false) {
    const value = input.value.trim();
    const valid = Validator.isValidCedula(value);
    const showError = !valid && (onBlur || value.length >= 10 || /\D/.test(value));
    const error = input.closest('.form-group')?.querySelector('.form-error');
    if (error) error.textContent = showError ? 'Cédula inválida: revisa los diez dígitos y el último dígito verificador.' : '';
    input.setAttribute('aria-invalid', String(showError));
    input.setAttribute('aria-describedby', 'student-cedula-error registration-identity-status');
    input.classList.toggle('is-invalid', showError);
    input.setCustomValidity(showError ? 'Revisa el número de cédula y su dígito verificador.' : '');
    if (!valid) {
      clearTimeout(this.registrationIdentityTimer);
      clearTimeout(this.additionalPracticeLookupTimer);
      this.registrationIdentityRequest = (this.registrationIdentityRequest || 0) + 1;
      for (const id of ['registration-identity-status', 'additional-practice-person-status']) {
        const status = document.getElementById(id);
        if (status) status.textContent = '';
      }
    }
    return valid;
  }

  setReservationIdentityLock(locked) {
    const form=document.getElementById('student-modal-form');
    if(!form)return;
    for(const field of form.querySelectorAll('input,select,textarea,button')) {
      if(field.name==='cedula'||['student-modal-close','student-modal-cancel'].includes(field.id))continue;
      if(locked&&!field.disabled){field.dataset.reservationIdentityLocked='true';field.disabled=true;}
      else if(!locked&&field.dataset.reservationIdentityLocked){field.disabled=false;delete field.dataset.reservationIdentityLocked;}
    }
  }

  scheduleRegistrationIdentityLookup(value) {
    if (this.recordEditContext || this.activatingReservation) return;
    clearTimeout(this.registrationIdentityTimer);
    this.registrationIdentityRequest=(this.registrationIdentityRequest || 0)+1;
    const request=this.registrationIdentityRequest;
    const identification=String(value || '').trim();
    const form=document.getElementById('student-modal-form');
    const status=document.getElementById('registration-identity-status');
    if (this.registrationIdentityFound && this.registrationIdentityFound!==identification) {
      for (const name of this.registrationIdentityFields || []) {
        const input=form?.elements[name];
        if (input) input.value='';
      }
      this.registrationIdentityFound=null;
      this.registrationIdentityStudent=null;
      this.registrationIdentityFields=[];
    }
    if (status) status.textContent='';
    if (!Validator.isValidCedula(identification)) return;
    if (this.registrationIdentityFound===identification) return;
    if (status) status.textContent='Buscando estudiante...';
    this.registrationIdentityTimer=setTimeout(()=>this.resolveRegistrationIdentity(identification,request),300);
  }

  async resolveRegistrationIdentity(identification,request) {
    const form=document.getElementById('student-modal-form');
    const status=document.getElementById('registration-identity-status');
    const names=['firstName','lastName','birthDate','email','phone','address','bloodType','nationality'];
    const before=Object.fromEntries(names.map(name=>[name,form?.elements[name]?.value]));
    try {
      const identityResponse=await ApiService.studentIdentityStatus(identification);
      if(request!==this.registrationIdentityRequest||!form?.isConnected||form.elements.cedula.value.trim()!==identification)return;
      if(!identityResponse.success)throw Error('No se pudo verificar la cédula.');
      const identity=identityResponse.data;
      if(identity.reserved){
        this.setReservationIdentityLock(true);
        if(status)status.textContent='Esta cédula ya tiene una reserva activa. Continúa desde esa reserva; no crees otro registro.';
        return;
      }
      const result=await ApiService.searchStudents(identification);
      if (request!==this.registrationIdentityRequest || !form?.isConnected
        || form.elements.cedula.value.trim()!==identification || this.recordEditContext || this.activatingReservation
        || form.querySelector('[name="registrationMode"]:checked')?.value!=='regular') return;
      if (!result.success) throw new Error('No se pudo consultar el estudiante.');
      const found=(result.data || []).find(student=>String(student.identification || student.cedula)===identification);
      if (!found) {
        if (status) status.textContent=identity.registered?'Esta cédula ya está registrada en el sistema. El expediente está fuera de tu alcance; solicita revisión antes de continuar.':'Esta cédula no tiene estudiante ni reserva activa en el sistema. Completa sus datos.';
        return;
      }
      const student=StudentService.normalizeStudent(found);
      this.registrationIdentityStudent=student;
      this.syncRegistrationSchedulePendingControl();
      const values={firstName:student.firstName,lastName:student.lastName,birthDate:String(student.birthDate || '').slice(0,10),
        email:student.email,phone:student.phone,address:student.address,bloodType:student.bloodType,nationality:student.nationality};
      this.registrationIdentityFields=[];
      for (const [name,value] of Object.entries(values)) {
        const input=form.elements[name];
        if (input && input.value===before[name]) {
          input.value=value || '';
          this.registrationIdentityFields.push(name);
        }
      }
      this.registrationIdentityFound=identification;
      if (status) status.textContent='Este estudiante ya está registrado en el sistema. Se usará su expediente existente; datos personales precargados.';
    } catch(error) {
      if (request===this.registrationIdentityRequest && status?.isConnected) status.textContent='No se pudo consultar la cedula. Vuelve a ingresarla para reintentar.';
    }
  }

  scheduleAdditionalPracticeResolution(value) {
    clearTimeout(this.additionalPracticeLookupTimer);
    const identification = String(value || '').replace(/\D/g, '');
    this.additionalPracticeResolved = false;
    this.additionalPracticeStudent = null;
    const form = document.getElementById('student-modal-form');
    const formerStudent = form?.querySelector('[name="additionalPracticeFormerStudent"]');
    if (formerStudent) { formerStudent.checked = false; formerStudent.disabled = false; }
    this.updateAdditionalPracticePrice();
    if (this.resolvedAdditionalPracticeIdentification && identification !== this.resolvedAdditionalPracticeIdentification) {
      ['firstName','lastName','birthDate','email','phone','address'].forEach(name => {
        const input = form?.querySelector(`[name="${name}"]`);
        if (input) { input.readOnly = false; input.value = ''; }
      });
      this.resolvedAdditionalPracticeIdentification = '';
    }
    const status = document.getElementById('additional-practice-person-status');
    if (status) {
      status.className = 'additional-practice-only';
      status.textContent = identification.length ? 'Escribe la cédula completa para verificarla.' : '';
    }
    if (identification.length !== 10) return;
    this.additionalPracticeLookupTimer = setTimeout(() => this.resolveAdditionalPracticeStudent(identification), 350);
  }

  async resolveAdditionalPracticeStudent(value = '') {
    const form = document.getElementById('student-modal-form');
    const identification = String(value || form?.querySelector('[name="cedula"]')?.value || '').replace(/\D/g, '');
    const status = document.getElementById('additional-practice-person-status');
    if (identification.length < 8) { if (status) status.textContent = 'Ingresa una cédula válida.'; return; }
    if (status) status.textContent = 'Verificando cédula...';
    const result = await StudentService.resolveAdditionalPracticeStudent(identification);
    if (!form?.isConnected || String(form.elements.cedula?.value || '').trim() !== identification
      || !Validator.isValidCedula(identification)) return;
    if (!result.success) { if (status) status.textContent = result.error || 'No se pudo realizar la búsqueda.'; return; }
    this.additionalPracticeStudent = result.data;
    this.additionalPracticeResolved = true;
    this.resolvedAdditionalPracticeIdentification = identification;
    const formerStudent = form?.querySelector('[name="additionalPracticeFormerStudent"]');
    if (formerStudent) {
      formerStudent.disabled = Boolean(result.data?.former_student);
      if (result.data?.former_student) formerStudent.checked = true;
    }
    const fields = result.data ? {
      cedula: result.data.cedula, firstName: result.data.firstName, lastName: result.data.lastName,
      birthDate: result.data.birthDate?.slice?.(0, 10), email: result.data.email,
      phone: result.data.phone, address: result.data.address,
    } : { cedula: identification };
    Object.entries(fields).forEach(([name, value]) => { const input = form?.querySelector(`[name="${name}"]`); if (input && value != null) input.value = value; });
    form?.querySelectorAll('[name="firstName"],[name="lastName"],[name="birthDate"],[name="email"],[name="phone"],[name="address"]').forEach(input => { input.readOnly = Boolean(result.data); });
    if (status) {
      status.className = result.data ? 'additional-practice-person-found' : 'additional-practice-person-new';
      status.textContent = result.data
        ? 'Este usuario ya fue estudiante de la escuela. Sus datos se completaron automáticamente.'
        : 'No se encontro un registro. Se creara uno nuevo; marca si fue estudiante de la escuela.';
    }
    const help = document.getElementById('additional-practice-document-help');
    if (help) help.textContent = result.data
      ? 'La licencia es opcional. Puedes adjuntarla en PDF o imagen, o continuar sin documento.'
      : 'Puedes adjuntar cédula y licencia en PDF o imagen. El documento es opcional para registrar las prácticas.';
    this.updateAdditionalPracticePrice();
  }

  isFormerAdditionalPracticeStudent() {
    return Boolean(this.additionalPracticeStudent?.former_student
      || document.getElementById('student-modal-form')?.querySelector('[name="additionalPracticeFormerStudent"]')?.checked);
  }

  updateAdditionalPracticePrice() {
    const form = document.getElementById('student-modal-form');
    const days = Array.isArray(this.additionalPracticeSelections)
      ? this.additionalPracticeSelections.length
      : Number(form?.querySelector('[name="additionalPracticeDays"]')?.value || 0);
    const former = this.isFormerAdditionalPracticeStudent();
    const rate = former ? 17 : 20;
    const total = days === 8 ? 136 : days * rate;
    const totalNode = document.getElementById('additional-practice-total');
    const rateNode = document.getElementById('additional-practice-rate');
    if (totalNode) totalNode.textContent = `${total.toFixed(2).replace('.', ',')}`;
    const previewFormer = document.getElementById('additional-practice-preview-former');
    const formerInput = form?.querySelector('[name="additionalPracticeFormerStudent"]');
    if (previewFormer && formerInput) { previewFormer.checked = former; previewFormer.disabled = formerInput.disabled; }
    const previewTotal = document.getElementById('additional-practice-preview-total');
    if (previewTotal) previewTotal.textContent = `Total estimado: ${total.toFixed(2).replace('.', ',')} · ${former ? 'exestudiante' : 'persona externa'}`;
    if (rateNode) rateNode.textContent = days === 8 ? 'Paquete fijo de 8 días para todos.' : `${former ? 'Exestudiante' : 'Persona externa'}: $${rate} por día.`;
    const payment = form?.querySelector('[name="paymentAmount"]');
    if (payment && days) payment.value = total.toFixed(2);
  }

  updateRegistrationPaymentSummary() {
    const form = document.getElementById('student-modal-form');
    const courseOption = form?.querySelector('[name="course_id"]')?.selectedOptions?.[0];
    const price = Number(courseOption?.dataset?.price || 0);
    const catalogType = courseOption?.dataset?.catalogType || courseOption?.dataset?.courseType;
    const isCarCourse = catalogType === 'carro';
    const benefit = form?.querySelector('[name="discountBenefit"]')?.value || '';
    const benefitPrices = {
      BLACK_FRIDAY: BLACK_FRIDAY_PRICES,
      SPONSORSHIP_PRIZE: { moto: 0, carro: 0 },
      UNIVERSITY_STUDENT: { moto: 117, carro: 180 },
      HALLOWEEN: { moto: 114.99, carro: 164.99 },
      POLICE: { moto: 110, carro: 170 },
      COMBO: { moto: 115, carro: 180 },
    };
    const benefitFinalPrice = benefitPrices[benefit]?.[catalogType];
    const prize = benefit === 'SPONSORSHIP_PRIZE';
    for (const id of ['student-collect-payment','student-transfer-payment']) {
      const toggle = document.getElementById(id);
      if (toggle) {
        if (prize && toggle.checked) { toggle.checked = false; toggle.dispatchEvent(new Event('change',{bubbles:true})); }
        toggle.disabled = prize;
      }
    }

    const comboField=document.getElementById('student-combo-size-field');
    const comboInput=document.getElementById('student-combo-size');
    if(comboField)comboField.hidden=benefit!=='COMBO';
    if(comboInput){comboInput.disabled=benefit!=='COMBO';comboInput.required=benefit==='COMBO';}
    const hasApplicableBenefit = Number.isFinite(benefitFinalPrice);
    const minimumFinalAmount = isCarCourse && !hasApplicableBenefit ? 175 : 0;
    const maximumDiscount = Math.max(price - minimumFinalAmount, 0);
    const discountInput = form?.querySelector('[name="discountAmount"]');
    if (discountInput && benefit) {
      discountInput.value = hasApplicableBenefit ? Math.max(price - benefitFinalPrice, 0).toFixed(2) : '0';
      discountInput.readOnly = true;
    } else if (discountInput) {
      discountInput.readOnly = false;
    }
    const discount = Math.max(Number(discountInput?.value || 0), 0);
    const summary = document.getElementById('payment-registration-summary');
    if (discountInput) discountInput.max = String(maximumDiscount);
    if (!summary) return;
    if (!price) {
      summary.textContent = 'Selecciona un curso para calcular el valor final.';
      return;
    }
    if (benefit && !hasApplicableBenefit) {
      summary.textContent = 'Este convenio solo aplica a los cursos de Moto y Carro.';
      return;
    }
    const benefitLabel = benefit === 'SPONSORSHIP_PRIZE' ? 'Premios por auspicio' : benefit === 'BLACK_FRIDAY' ? 'Black Friday' : benefit === 'HALLOWEEN' ? 'Promo Halloween' : benefit === 'COMBO' ? 'Combo' : benefit === 'POLICE' ? 'Policía' : 'Estudiante universitario';
    summary.innerHTML = `Valor del curso: <strong>$${price.toFixed(2)}</strong> · Descuento: <strong>$${Math.min(discount, maximumDiscount).toFixed(2)}</strong> · Total final: <strong>$${Math.max(price - discount, minimumFinalAmount).toFixed(2)}</strong>${hasApplicableBenefit ? ` · Convenio: <strong>${benefitLabel}</strong>` : (isCarCourse ? ' · Mínimo permitido: <strong>$175.00</strong>' : '')}`;
  }

  async loadAdditionalPracticeCalendar() {
    const form = document.getElementById('student-modal-form');
    const host = document.getElementById('additional-practice-calendar-preview');
    const type = form?.querySelector('#additional-practice-course-preview')?.value;
    if (!host) return;
    host.hidden = !type;
    if (!type) { host.innerHTML = ''; return; }
    const branch = form?.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId || authService.getEffectiveBranchId();
    if (!branch) { host.textContent = 'Selecciona una sucursal.'; return; }
    const request = this.additionalPracticeCalendarRequest = (this.additionalPracticeCalendarRequest || 0) + 1;
    host.textContent = 'Consultando horarios...';
    try {
      const params = { branch_id: branch, vehicle_type: type, modality: 'normal', include_occupied: 'true' };
      const instructor = this.additionalPracticeCalendarInstructor;
      const base = await ApiService.getCourseEnrollmentOptions(params);
      const baseSchedules = base?.success ? this.flattenEnrollmentOptions(base.data || []) : [];
      const first = baseSchedules.find(item => (item.instructors || []).length);
      const selectedInstructor = instructor || first?.instructors?.[0]?.id || null;
      let schedules = baseSchedules;
      if (selectedInstructor) {
        const filtered = await ApiService.getCourseEnrollmentOptions({ ...params, instructor_id: selectedInstructor });
        if (!filtered?.success) throw new Error('No se pudo consultar al instructor');
        schedules = this.mergeEnrollmentSchedules(baseSchedules, this.flattenEnrollmentOptions(filtered.data || []), selectedInstructor);
      }
      if (request !== this.additionalPracticeCalendarRequest || !host.isConnected) return;
      this.additionalPracticeCalendarInstructor = selectedInstructor;
      const previousInstructor = this.scheduleInstructorFilterId;
      this.scheduleInstructorFilterId = selectedInstructor;
      host.innerHTML = this.renderCourseCalendar(type, schedules.filter(item => this.getScheduleCourseKey(item.course) === type), 'normal');
      this.scheduleInstructorFilterId = previousInstructor;
      const cycleSet = host.querySelector('.enrollment-cycle-set');
      const calendars = cycleSet ? [...cycleSet.querySelectorAll(':scope > .enrollment-calendar')] : [];
      if (calendars.length) {
        let cycleIndex = Math.min(Math.max(0, this.additionalPracticeCalendarCycleIndex || 0), calendars.length - 1);
        const nav = document.createElement('nav');
        nav.className = 'calendar-window-controls';
        nav.setAttribute('aria-label', 'Cambiar fechas disponibles');
        nav.innerHTML = '<button type="button" class="calendar-window-btn" data-practice-cycle="-1">← Anterior</button><span data-practice-cycle-label></span><button type="button" class="calendar-window-btn" data-practice-cycle="1">Próximo →</button>';
        host.prepend(nav);
        const showCycle = () => {
          calendars.forEach((calendar,index) => { calendar.style.display = index === cycleIndex ? 'block' : 'none'; });
          this.additionalPracticeCalendarCycleIndex = cycleIndex;
          nav.querySelector('[data-practice-cycle-label]').textContent = `Fechas ${cycleIndex + 1} de ${calendars.length}`;
          nav.querySelector('[data-practice-cycle="-1"]').disabled = cycleIndex === 0;
          nav.querySelector('[data-practice-cycle="1"]').disabled = cycleIndex === calendars.length - 1;
          this.updateCalendarWindow(calendars[cycleIndex]);
        };
        nav.querySelectorAll('[data-practice-cycle]').forEach(button => button.addEventListener('click', () => {
          cycleIndex = Math.min(Math.max(0, cycleIndex + Number(button.dataset.practiceCycle)), calendars.length - 1);
          showCycle();
        }));
        showCycle();
      }
      if (type === 'moto') {
        host.querySelectorAll('.enrollment-calendar-row').forEach(row => {
          const time = row.querySelector('.enrollment-calendar-time');
          const start = time?.textContent.match(/\d{1,2}:\d{2}/)?.[0];
          if (!start) return;
          const [hour,minute] = start.split(':').map(Number);
          const endMinutes = hour * 60 + minute + 150;
          if (endMinutes >= 1440) { row.hidden = true; return; }
          const end = String(Math.floor(endMinutes / 60)).padStart(2,'0') + ':' + String(endMinutes % 60).padStart(2,'0');
          time.textContent = start + ' – ' + end;
          row.querySelectorAll('.schedule-option[data-time]').forEach(cell => {
            cell.dataset.time = start + ' - ' + end;
            const status=cell.querySelector('.schedule-option-status');
            const capacity=cell.querySelector('.schedule-option-capacity');
            if(status && !cell.disabled) status.textContent='Por verificar';
            if(capacity && !cell.disabled) capacity.textContent='150 minutos';
          });
        });
      }
      host.querySelectorAll('.enrollment-calendar-head').forEach(element => { element.hidden = true; });
      host.querySelectorAll('.schedule-rotation-toggle,[data-instructor-availability-toggle]').forEach(element => { element.hidden = true; });
      host.querySelectorAll('.enrollment-cycle-instructors strong').forEach(element => { element.textContent = 'Disponibilidad por instructor'; });
      const selections = this.additionalPracticeSelections ||= [];
      const summary = document.createElement('p');
      summary.setAttribute('aria-live', 'polite');
      const price = document.createElement('strong');
      price.id = 'additional-practice-preview-total';
      price.style.display = 'block';
      price.style.margin = '8px 0';
      const priceRow = document.createElement('div');
      priceRow.style.display = 'flex';
      priceRow.style.flexWrap = 'wrap';
      priceRow.style.alignItems = 'center';
      priceRow.style.justifyContent = 'space-between';
      priceRow.style.gap = '8px 16px';
      const formerLabel = document.createElement('label');
      formerLabel.style.display = 'inline-flex';
      formerLabel.style.alignItems = 'center';
      formerLabel.style.gap = '8px';
      formerLabel.innerHTML = '<input type="checkbox" id="additional-practice-preview-former"> Ya fue estudiante de la escuela';
      formerLabel.querySelector('input').addEventListener('change', event => {
        const original = form.querySelector('[name="additionalPracticeFormerStudent"]');
        if (!original) return;
        original.checked = event.target.checked;
        original.dispatchEvent(new Event('change', { bubbles: true }));
      });
      priceRow.append(price, formerLabel);
      host.prepend(summary, priceRow);
      const refreshSelection = () => {
        this.updateAdditionalPracticePrice();
        host.querySelectorAll('.schedule-option[data-date][data-time]').forEach(cell => {
          const selected = selections.some(item => item.date === cell.dataset.date && item.time === cell.dataset.time);
          cell.classList.toggle('selected', selected);
          const color = selections.length >= 3 ? '#16a34a' : '#dc2626';
          cell.style.borderColor = selected ? color : '';
          cell.style.boxShadow = selected ? `inset 0 0 0 2px ${color}` : '';
          cell.style.backgroundColor = selected ? (selections.length >= 3 ? '#ecfdf5' : '#fef2f2') : '';
          cell.setAttribute('aria-pressed', String(selected));
        });
      };
      host.querySelectorAll('.schedule-option[data-date][data-time]').forEach(cell => {
        if (cell.disabled || cell.classList.contains('disabled') || cell.dataset.dailyAvailable === '0') return;
        cell.setAttribute('aria-pressed', 'false');
        cell.addEventListener('click', () => {
          const date = cell.dataset.date, time = cell.dataset.time;
          const index = selections.findIndex(item => item.date === date && item.time === time);
          if (index >= 0) selections.splice(index,1);
          else {
            const sameDay = selections.findIndex(item => item.date === date);
            if (sameDay >= 0) selections.splice(sameDay,1);
            if (selections.length >= 8) { this.showModalAlert('error','Puedes seleccionar hasta 8 días de práctica.'); return; }
            selections.push({ date,time });
          }
          refreshSelection();
        });
      });
      refreshSelection();
      host.querySelectorAll('.calendar-window-btn[data-direction]').forEach(button => button.addEventListener('click', () => this.shiftCalendarWindow(button.closest('.enrollment-calendar'), Number(button.dataset.direction))));
      host.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateCalendarWindow(calendar));
      host.querySelectorAll('[data-course-instructor-id]').forEach(button => button.addEventListener('click', () => {
        if (this.additionalPracticeCalendarInstructor !== button.dataset.courseInstructorId && this.additionalPracticeSelections?.length) {
          this.additionalPracticeSelections = [];
          this.showModalAlert('info', 'Se limpió la selección al cambiar de instructor.');
        }
        this.additionalPracticeCalendarInstructor = button.dataset.courseInstructorId;
        this.loadAdditionalPracticeCalendar();
      }));
    } catch (error) {
      if (request === this.additionalPracticeCalendarRequest) host.textContent = error.message || 'No se pudieron consultar los horarios.';
    }
  }

  scheduleAdditionalPracticeAvailability() {
    clearTimeout(this.additionalPracticeAvailabilityTimer);
    this.additionalPracticeAvailabilityTimer = setTimeout(() => this.checkAdditionalPracticeAvailability(), 250);
  }

  renderAdditionalPracticeDateOptions() {
    const form = document.getElementById('student-modal-form');
    const grid = document.getElementById('additional-practice-days-grid');
    if (!form || !grid) return;
    const startDate = form.querySelector('[name="additionalPracticeStartDate"]')?.value;
    const count = Number(form.querySelector('[name="additionalPracticeDays"]')?.value || 0);
    const datesInput = form.querySelector('[name="additionalPracticeDates"]');
    let selected = [];
    try { selected = JSON.parse(datesInput?.value || '[]'); } catch {}
    if (!startDate) {
      grid.innerHTML = '<p class="text-sm text-gray-500">Elige una fecha de inicio para mostrar los días.</p>';
      return;
    }
    selected = selected.filter(date => date >= startDate).slice(0, count || 8);
    datesInput.value = JSON.stringify(selected);
    const first = new Date(`${startDate}T12:00:00Z`);
    const options = [];
    for (let offset = 0; offset <= 60; offset++) {
      const date = new Date(first);
      date.setUTCDate(date.getUTCDate() + offset);
      if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
      const value = date.toISOString().slice(0, 10);
      const label = new Intl.DateTimeFormat('es-EC', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }).format(date);
      const checked = selected.includes(value);
      const disabled = !checked && (!count || selected.length >= count);
      options.push(`<label class="additional-practice-day-option ${checked ? 'selected' : ''} ${disabled ? 'disabled' : ''}"><input type="checkbox" data-practice-date="${value}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${label}</span></label>`);
    }
    grid.innerHTML = options.join('');
    const updateSelection = () => {
      selected = [...grid.querySelectorAll('[data-practice-date]:checked')].map(input => input.dataset.practiceDate).sort();
      datesInput.value = JSON.stringify(selected);
      const counter = document.getElementById('additional-practice-days-count');
      if (counter) counter.textContent = `${selected.length} de ${count || '—'} seleccionados`;
      grid.querySelectorAll('[data-practice-date]').forEach(input => {
        input.disabled = !input.checked && (!count || selected.length >= count);
        input.closest('.additional-practice-day-option')?.classList.toggle('selected', input.checked);
        input.closest('.additional-practice-day-option')?.classList.toggle('disabled', input.disabled);
      });
      this.scheduleAdditionalPracticeAvailability();
    };
    grid.querySelectorAll('[data-practice-date]').forEach(input => input.addEventListener('change', updateSelection));
    const counter = document.getElementById('additional-practice-days-count');
    if (counter) counter.textContent = `${selected.length} de ${count || '—'} seleccionados`;
  }

  async checkAdditionalPracticeAvailability() {
    const form = document.getElementById('student-modal-form');
    const instructorId = form?.querySelector('[name="additionalPracticeInstructor"]')?.value;
    const startDate = form?.querySelector('[name="additionalPracticeStartDate"]')?.value;
    const dailyTime = form?.querySelector('[name="additionalPracticeTime"]')?.value;
    const days = form?.querySelector('[name="additionalPracticeDays"]')?.value;
    let selectedDates = [];
    try { selectedDates = JSON.parse(form?.querySelector('[name="additionalPracticeDates"]')?.value || '[]'); } catch {}
    const box = document.getElementById('additional-practice-availability');
    if (!box) return;
    if (!instructorId || !startDate || !dailyTime || !days || selectedDates.length !== Number(days)) { box.hidden = true; return; }
    box.hidden = false;
    box.className = 'additional-practice-availability checking';
    box.textContent = 'Comprobando disponibilidad del instructor...';
    const result = await StudentService.checkAdditionalPracticeAvailability({
      instructor_id: instructorId, start_date: selectedDates[0], daily_start_time: dailyTime,
      number_of_days: days, schedule_dates: selectedDates.join(','), branch_id: form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId || authService.getEffectiveBranchId(),
    });
    if (!result.success) { box.className = 'additional-practice-availability unavailable'; box.textContent = result.error || 'No se pudo comprobar la disponibilidad.'; return; }
    const data = result.data;
    if (data.available) {
      box.className = 'additional-practice-availability available';
      box.textContent = `${data.instructor_name || 'El instructor'} está disponible en todas las fechas seleccionadas.`;
      return;
    }
    box.className = 'additional-practice-availability unavailable';
    const instructorName = data.instructor_name || 'El instructor';
    const alternativeName = data.alternative_instructor?.name;
    box.textContent = `${instructorName} tiene conflictos en: ${data.conflict_dates?.map(date=>this.formatPracticeDate(date)).join(', ') || 'las fechas seleccionadas'}.${alternativeName ? ` También puedes escoger a ${alternativeName}.` : ''}`;

    const actions = document.createElement('div');
    actions.className = 'additional-practice-availability-actions';
    if (data.alternative_instructor?.id) {
      const useAlternative = document.createElement('button');
      useAlternative.type = 'button';
      useAlternative.className = 'btn btn-small btn-secondary';
      useAlternative.textContent = `Usar a ${alternativeName}`;
      useAlternative.addEventListener('click', () => {
        const instructorSelect = form.querySelector('[name="additionalPracticeInstructor"]');
        if (!instructorSelect) return;
        instructorSelect.value = data.alternative_instructor.id;
        instructorSelect.dispatchEvent(new Event('change', { bubbles: true }));
      });
      actions.appendChild(useAlternative);
    }

    if (data.available_from && !selectedDates.length) {
      const keepInstructor = document.createElement('button');
      keepInstructor.type = 'button';
      keepInstructor.className = 'btn btn-small btn-primary';
      keepInstructor.textContent = `Mantener a ${instructorName} y cambiar fecha`;
      keepInstructor.addEventListener('click', () => {
        const dateInput = form.querySelector('[name="additionalPracticeStartDate"]');
        if (!dateInput) return;
        dateInput.value = data.available_from;
        dateInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      actions.appendChild(keepInstructor);
    }
    box.appendChild(actions);
  }

  formatPracticeDate(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('es-EC', { day:'2-digit', month:'2-digit', year:'numeric', timeZone:'UTC' }).format(new Date(`${value}T00:00:00Z`));
  }

  renderDocumentUpload(inputName, title, helpText) {
    return `
      <label class="student-document-upload">
        <span class="document-upload-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="17 8 12 3 7 8"></polyline>
            <line x1="12" y1="3" x2="12" y2="15"></line>
          </svg>
        </span>
        <span class="document-upload-title">${title}</span>
        <span class="document-upload-help">${helpText}</span>
        <input type="file" name="${inputName}" accept=".pdf,.jpg,.jpeg,.png">
      </label>
    `;
  }

  renderTwoSideDocumentUpload(prefix, title) {
    return `
      <div class="student-document-upload cedula-scan-upload">
        <span class="document-upload-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="4" width="18" height="16" rx="2"></rect>
            <line x1="7" y1="9" x2="17" y2="9"></line>
            <line x1="7" y1="13" x2="13" y2="13"></line>
          </svg>
        </span>
        <span class="document-upload-title">${title}</span>
        <span class="document-upload-help">Sube el PDF listo o genera uno con frontal y reverso</span>
        <label class="cedula-side-upload">
          PDF ya generado
          <input type="file" name="${prefix}PdfFile" accept=".pdf">
        </label>
        <span class="cedula-upload-divider">o generar desde imágenes</span>
        <label class="cedula-side-upload">
          Frontal
          <input type="file" name="${prefix}FrontFile" accept=".jpg,.jpeg,.png">
        </label>
        <label class="cedula-side-upload">
          Reverso
          <input type="file" name="${prefix}BackFile" accept=".jpg,.jpeg,.png">
        </label>
      </div>
    `;
  }

  renderScheduleOption(schedule) {
    if (!schedule) {
      return '<div class="enrollment-calendar-empty-cell"></div>';
    }
    if (schedule.empty) {
      return `<div class="enrollment-calendar-empty-cell" data-day-index="${schedule.dayIndex ?? ''}"></div>`;
    }

    const dateCapacity = schedule.availabilityByDate?.[schedule.date] || {};
    const ownsSlot = this.recordEditContext?.assignments?.some(item =>
      item.cycleId === schedule.cycleId && item.date === schedule.date
      && item.time.replace(/\s/g, '') === String(schedule.time || '').replace(/\s/g, '')
      && item.instructorId === this.scheduleInstructorFilterId);
    const available = Math.max(Number(dateCapacity.available ?? schedule.available), ownsSlot ? 1 : 0);
    const normalAvailable = Math.max(Number(schedule.fullNormalSchedule
      ? (dateCapacity.available ?? schedule.available)
      : (schedule.available ?? available)), ownsSlot ? 1 : 0);
    const capacity = Number(dateCapacity.capacity ?? schedule.capacity);
    const examCount = Number(dateCapacity.examCount || 0);
    const disabled = available <= 0;
    const courseKey = this.getScheduleCourseKey(schedule.course);
    const schedulePayload = JSON.stringify({
      id: schedule.id,
      time: schedule.time,
      date: schedule.date,
      dayLabel: schedule.dayLabel,
      dayIndex: schedule.dayIndex,
      cycleId: schedule.cycleId,
      course: courseKey,
      practicalStartDate: schedule.practicalStartDate,
      instructorBaseStart: schedule.instructorBaseStart,
    }).replace(/"/g, '&quot;');
    const showOccupied = Boolean(this.useInstructorFirstAvailability)
      || Boolean(this.recordEditContext && schedule.fullNormalSchedule) || this.isReservedSchedule(schedule);
    if (disabled && !showOccupied) {
      return `<div class="enrollment-calendar-empty-cell" data-day-index="${schedule.dayIndex ?? ''}" aria-label="Horario no disponible"></div>`;
    }
    if (disabled) {
      const occupied = Number(dateCapacity.occupied || 0) > 0
        || dateCapacity.status === 'reserved';
      const statusLabel = occupied ? 'Ocupado' : 'No disponible';
      return `
        <button type="button"
          class="schedule-option enrollment-calendar-unavailable-cell disabled"
          data-course="${courseKey}"
          data-schedule="${schedulePayload}"
          data-schedule-id="${schedule.id}"
          data-time="${schedule.time}"
          data-date="${schedule.date || ''}"
          data-day-index="${schedule.dayIndex ?? ''}"
          data-normal-available="0"
          data-daily-available="0"
          data-normal-disabled="true"
          aria-disabled="true" aria-label="${statusLabel}">
          <span class="schedule-option-status ${occupied ? 'reserved' : 'full'}">${statusLabel}</span>
          <span class="schedule-option-capacity">0 cupos disponibles</span>
        </button>
      `;
    }
    const normalDisabled = normalAvailable <= 0;
    return `
      <button type="button"
        class="schedule-option ${examCount ? 'has-exam' : ''} ${normalDisabled ? 'normal-slot-unavailable' : ''}"
        data-course="${courseKey}"
        data-schedule="${schedulePayload}"
        data-schedule-id="${schedule.id}"
        data-time="${schedule.time}"
        data-date="${schedule.date || ''}"
        data-day-index="${schedule.dayIndex ?? ''}"
        data-normal-available="${normalAvailable}"
        data-daily-available="${available}"
        data-normal-disabled="${normalDisabled}"
        ${normalDisabled ? 'disabled aria-disabled="true"' : ''}>
        <span class="schedule-option-status available">Disponible</span>
        ${examCount ? `<span class="schedule-option-exams">Intensivo ${examCount}/2</span>` : ''}
        <span class="schedule-option-capacity">${normalAvailable} ${normalAvailable === 1 ? 'cupo disponible' : 'cupos disponibles'}</span>
      </button>
    `;
  }

  isReservedSchedule(schedule, matchDate = true) {
    const reservation = this.activatingReservation;
    if (!reservation || String(schedule.cycleId) !== String(reservation.cycle_id)) return false;
    const normalizeTime = value => (String(value || '').match(/\d{1,2}:\d{2}(?::\d{2})?/g) || [])
      .map(time => time.split(':').slice(0, 2).map(part => part.padStart(2, '0')).join(':')).join('-');
    const selections = reservation.draft_data?.schedulePlan?.selections || [];
    if (selections.length) return selections.some(item => (!matchDate || String(item.date).slice(0, 10) === String(schedule.date).slice(0, 10))
      && normalizeTime(item.time) === normalizeTime(schedule.time));
    const time = normalizeTime(`${reservation.start_time || reservation.reserved_start_time || ''} - ${reservation.end_time || reservation.reserved_end_time || ''}`);
    return Boolean(time) && time === normalizeTime(schedule.time);
  }

  renderScheduleModalitySelector() {
    return `
      <div class="enrollment-modality-selector" role="group" aria-label="Tipo de horario">
        <button type="button" class="enrollment-modality-button active" data-modality="normal" aria-pressed="true">
          <strong>Horario normal</strong>
        </button>
        <button type="button" class="enrollment-modality-button" data-modality="intensivo" aria-pressed="false" ${this.modalNormalOnly ? 'hidden disabled' : ''}>
          <strong>Horario intensivo</strong>
        </button>
      </div>
      <input type="hidden" id="selected-enrollment-modality" value="normal">
    `;
  }

  renderScheduleCalendar(schedules) {
    const groupedByCourse = schedules.reduce((groups, schedule) => {
      const courseKey = this.getScheduleCourseKey(schedule.course);
      if (!groups[courseKey]) groups[courseKey] = [];
      groups[courseKey].push(schedule);
      return groups;
    }, {});

    const order = ['carro', 'moto'];
    return `
      <div class="enrollment-calendar-stack">
        ${order.flatMap(courseKey => ['normal', 'intensivo'].map(modality =>
          this.renderCourseCalendar(courseKey, groupedByCourse[courseKey] || [], modality)
        )).join('')}
      </div>
    `;
  }

  renderCourseCalendar(courseKey, schedules, modality = 'normal') {
    schedules = schedules.filter(schedule => (schedule.modality || 'normal') === modality);
    const title = schedules.find(schedule => schedule.course)?.course
      || (courseKey === 'moto' ? 'Clase A - Moto' : 'Clase B - Automóvil');
    // REGLA GLOBAL PROTEGIDA: una fecha aislada libre no basta para publicar
    // un instructor; debe existir una franja completa reservable en el curso.
    const availableCycleKeys = new Set(schedules
      .filter(schedule => Number(schedule.available || 0) > 0)
      .map(schedule => schedule.cycleId || schedule.day));
    if (this.recordEditContext) {
      schedules = schedules.filter(schedule => availableCycleKeys.has(schedule.cycleId || schedule.day));
    }
    if (!schedules.length) {
      return `
        <div class="enrollment-calendar" data-course="${courseKey}" data-modality="${modality}" style="display: none;">
          <div class="schedule-empty">No hay un curso ${modality} de ${title.toLowerCase()} con cupos disponibles.</div>
        </div>
      `;
    }

    const cycles = [];
    const cycleMap = new Map();
    for (const schedule of schedules) {
      const cycleKey = schedule.cycleId || schedule.day;
      if (!cycleMap.has(cycleKey)) {
        cycleMap.set(cycleKey, {
          key: cycleKey,
          label: schedule.day,
          detail: schedule.cycleLabel || schedule.course,
          startDate: schedule.startDate,
          endDate: schedule.endDate,
          officialStartDate: schedule.officialStartDate,
          officialEndDate: schedule.officialEndDate,
          enrollmentDeadline: schedule.enrollmentDeadline,
          enrollmentStarted: schedule.enrollmentStarted,
          practicalStartAdvanced: schedule.practicalStartAdvanced,
          instructorBaseStart: schedule.instructorBaseStart,
          fullNormalSchedule: schedule.fullNormalSchedule,
          durationBusinessDays: schedule.durationBusinessDays,
          calendarDates: schedule.calendarDates,
          instructors: schedule.instructors || [],
          scheduledInstructors: schedule.scheduledInstructors || [],
        });
        cycles.push(cycleMap.get(cycleKey));
      }
    }

    cycles.sort((first, second) => String(first.startDate || first.label).localeCompare(String(second.startDate || second.label)));
    const firstAvailableCycleIndex = cycles.findIndex(cycle => schedules.some(schedule =>
      (schedule.cycleId || schedule.day) === cycle.key
      && Number(schedule.capacity) > 0
      && Number(schedule.available) > 0
    ));
    const activeCycleIndex = firstAvailableCycleIndex >= 0 ? firstAvailableCycleIndex : 0;
    const demandNavigation = this.modalDemandNavigation;
    const demandCycles = demandNavigation?.vehicleType === courseKey && demandNavigation?.modality === modality
      ? demandNavigation.cycles : null;

    return `
      <div class="enrollment-cycle-set" data-course="${courseKey}" data-modality="${modality}" data-active-cycle-index="${activeCycleIndex}">
        ${cycles.map((cycle, cycleIndex) => this.renderEnrollmentCycleCalendar({
          courseKey,
          modality,
          title,
          schedules,
          cycle,
          cycleIndex,
          cycleCount: cycles.length,
          activeCycleIndex,
          demandCycles,
        })).join('')}
      </div>
    `;
  }

  renderEnrollmentCycleCalendar({ courseKey, modality, title, schedules, cycle, cycleIndex, cycleCount, activeCycleIndex, demandCycles = null }) {
    const navigationIndex = demandCycles ? demandCycles.findIndex(item => String(item.id) === String(cycle.key)) : cycleIndex;
    const navigationCount = demandCycles ? demandCycles.length : cycleCount;
    // No se filtran las filas con capacidad cero: cuando se consulta un
    // instructor concreto también debemos mostrar sus bloques ocupados o no
    // habilitados, no solo los que aún tienen cupo.
    const cycleSchedules = schedules.filter(item =>
      (item.cycleId || item.day) === cycle.key
    );
    const showCompleteHours = Boolean(this.useInstructorFirstAvailability) || Boolean(this.recordEditContext &&
      (cycleSchedules.some(schedule => schedule.fullNormalSchedule)
      || (modality === 'normal' && ((cycle.instructors || []).some(instructor =>
        String(instructor.name || '').trim().toLowerCase() === 'benito alonzo') || cycleSchedules.some(schedule =>
        String(schedule.branch || '').trim().toLowerCase() === 'manta 2000')))));
    const times = [...new Set(cycleSchedules.map(schedule => schedule.time))]
      .filter(time => showCompleteHours || cycleSchedules.filter(schedule => schedule.time === time)
        .some(schedule => this.isReservedSchedule(schedule, false)
          || Object.values(schedule.availabilityByDate || {}).some(availability => Number(availability?.available || 0) > 0)))
      .sort((first, second) => first.localeCompare(second));
    const displayStartDate = String(cycle.officialStartDate || cycle.startDate) < String(cycle.startDate)
      ? cycle.officialStartDate : cycle.startDate;
    const displayEndDate = String(cycle.officialEndDate || cycle.endDate) > String(cycle.endDate)
      ? cycle.officialEndDate : cycle.endDate;
    const days = Array.isArray(cycle.calendarDates) ? cycle.calendarDates.map(date => ({
      date, name: new Date(`${date}T12:00:00`).toLocaleDateString('es', { weekday: 'long' }), label: date.slice(5),
    })) : this.getCourseBusinessDays(displayStartDate, displayEndDate, courseKey, modality);
    const selectedExternalInstructor = (this.modalBranchInstructors || []).some(instructor =>
      String(instructor.id) === String(this.scheduleInstructorFilterId || '')
      && instructor.branch_assignment === 'reserved_elsewhere');

    return `
      <div class="enrollment-calendar" data-course="${courseKey}" data-modality="${modality}" data-cycle-id="${escapeHtml(cycle.key)}" data-cycle-index="${cycleIndex}" data-day-window-start="0" data-day-count="${days.length}" data-required-classes="${Number(cycle.durationBusinessDays) || days.length}" style="display: ${cycleIndex === activeCycleIndex ? 'block' : 'none'};">
        <div class="enrollment-calendar-head">
          <div>
            <strong>${title} · ${modality === 'intensivo' ? 'Intensivo' : 'Normal'} · ${cycle.detail || ''}</strong>
            <span>${cycle.instructorBaseStart ? 'Inicio de Benito' : cycle.practicalStartAdvanced ? 'Pr&aacute;cticas anticipadas' : 'Inicio'} ${cycle.startDate || cycle.label} · hasta ${cycle.endDate || 'fin del curso'}</span>
            ${cycle.instructorBaseStart ? `<span class="instructor-base-start-official">Ciclo oficial compartido: ${cycle.officialStartDate}</span>` : ''}
            ${cycle.practicalStartAdvanced ? `<span class="advanced-practical-start-official">Curso oficial: ${cycle.officialStartDate}</span>` : ''}
            ${cycle.enrollmentStarted ? `<span class="started-course-enrollment-window">Curso iniciado · matr&iacute;cula disponible hasta ${this.formatPracticeDate(cycle.enrollmentDeadline)}</span>` : ''}
          </div>
          <div class="calendar-toolbar">
            <div class="course-cycle-controls" aria-label="Cambiar curso próximo">
              <button type="button" class="course-cycle-btn" data-cycle-direction="-1" ${navigationIndex <= 0 ? 'disabled' : ''}>Anterior</button>
              <span>Curso ${navigationIndex + 1}${navigationCount > 1 ? ` de ${navigationCount}` : ''}</span>
              <button type="button" class="course-cycle-btn" data-cycle-direction="1"
                data-load-next="${navigationIndex === navigationCount - 1 ? 'true' : 'false'}">Próximo</button>
            </div>
            <button type="button" class="schedule-rotation-toggle" aria-pressed="false" data-course="${courseKey}">
              <span class="schedule-rotation-switch" aria-hidden="true"></span>
              <span>Horario rotativo</span>
            </button>
          </div>
        </div>
        ${cycle.instructors.length && !selectedExternalInstructor ? `
          <div class="enrollment-cycle-instructors">
            <strong>${this.scheduleInstructorExplicit ? 'Horario de '+escapeHtml((this.modalBranchInstructors||[]).find(item=>String(item.id)===String(this.scheduleInstructorFilterId))?.name||'instructor seleccionado') : 'Disponibilidad por instructor ('+cycle.instructors.length+')'}</strong>
            <div class="course-instructor-filters" role="group" aria-label="Filtrar disponibilidad por instructor">
              ${cycle.instructors.map((instructor, index) => `<button type="button" class="course-instructor-chip ${(String(this.scheduleInstructorFilterId || '') === String(instructor.id) || (!cycle.instructors.some(item => String(item.id) === String(this.scheduleInstructorFilterId || '')) && index === 0)) ? 'active' : ''}" data-course-instructor-id="${escapeHtml(instructor.id)}"${instructor.home_branch ? ` title="${escapeHtml(instructor.home_branch.trim())}"` : ''}>${escapeHtml(instructor.name)}${instructor.home_branch?` · ${escapeHtml(instructor.home_branch.trim())}`:''}</button>`).join('')}
              <button type="button" class="instructor-availability-start-toggle ${this.useInstructorFirstAvailability ? 'active' : ''}" data-instructor-availability-toggle aria-pressed="${Boolean(this.useInstructorFirstAvailability)}">
                <span class="instructor-availability-dot"></span>
                ${this.useInstructorFirstAvailability ? 'Ocultar horario completo' : 'Ver horario completo'}
              </button>
            </div>
          </div>
        ` : ''}
        <div class="schedule-instructor-preview" aria-live="polite" hidden></div>
        <div class="schedule-rotation-message" hidden>Puedes variar el horario por día y tomar hasta dos bloques. Para guardar ahora selecciona mínimo <strong>${Math.ceil((Number(cycle.durationBusinessDays) || days.length) / 2)} clases</strong>; podrás completar hasta ${Number(cycle.durationBusinessDays) || days.length}. Se permiten máximo cuatro días con horario doble. <span class="schedule-selection-count">0/${Number(cycle.durationBusinessDays) || days.length} seleccionadas</span></div>
        <nav class="calendar-window-controls" aria-label="Navegar entre los días del curso">
          <button type="button" class="calendar-window-btn" data-direction="-1" aria-label="Mostrar días anteriores">
            <span aria-hidden="true">&#8592;</span><span>D&iacute;as anteriores</span>
          </button>
          <span class="calendar-window-label" aria-live="polite"></span>
          <button type="button" class="calendar-window-btn" data-direction="1" aria-label="Mostrar días siguientes">
            <span>D&iacute;as siguientes</span><span aria-hidden="true">&#8594;</span>
          </button>
        </nav>
        <div class="enrollment-calendar-grid" style="--cycle-count: ${Math.min(days.length, 5)};">
            <div class="enrollment-calendar-heading">Hora</div>
            ${days.map((day, dayIndex) => {
              const hasAssignedExam = cycleSchedules.some(schedule =>
                Number(schedule.availabilityByDate?.[day.date]?.examCount || 0) > 0
              );
              return `
              <div class="enrollment-calendar-heading ${hasAssignedExam ? 'exam-day' : ''}" data-day-index="${dayIndex}">
                <strong>${day.name}</strong>
                <span>${day.label}</span>
                ${hasAssignedExam ? '<small class="calendar-exam-badge">Intensivo</small>' : ''}
              </div>
            `}).join('')}
            ${times.map(time => {
              const rowSchedule = cycleSchedules.find(item => item.time === time);
              const normalRowUnavailable = !rowSchedule || Number(rowSchedule.available) <= 0;
              return `
              <div class="enrollment-calendar-row ${normalRowUnavailable && !showCompleteHours && !this.isReservedSchedule(rowSchedule || {}, false) ? 'normal-row-unavailable' : ''}">
              <div class="enrollment-calendar-time">${time}</div>
              ${days.map((day, dayIndex) => {
                const schedule = rowSchedule;
                const isAvailableThatDay = schedule && Object.prototype.hasOwnProperty.call(schedule.availabilityByDate || {}, day.date);
                return this.renderScheduleOption(isAvailableThatDay
                  ? { ...schedule, date: day.date, dayLabel: day.name, dayIndex, examDay: day.isExamDay }
                  : showCompleteHours && schedule
                    ? {
                        ...schedule,
                        date: day.date,
                        dayLabel: day.name,
                        dayIndex,
                        examDay: day.isExamDay,
                        availabilityByDate: {
                          ...(schedule.availabilityByDate || {}),
                          [day.date]: { available: 0, capacity: 0, occupied: 0, status: null },
                        },
                      }
                  : { empty: true, dayIndex });
              }).join('')}
              </div>
            `}).join('')}
        </div>
      </div>
    `;
  }

  async openRegistrationGallery() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active mobile-registration-capture-overlay';
    const fields = [
      ['front','Cedula: frente',true], ['back','Cedula: reverso',true],
      ['blood','Carnet Cruz Roja',false], ['bloodBack','Carnet: reverso',false],
    ];
    overlay.innerHTML = `<div class="modal mobile-capture-modal"><div class="modal-header"><h3 class="modal-title">Fotos del estudiante</h3><button type="button" class="modal-close" data-gallery-close aria-label="Cerrar">&times;</button></div>
      <div class="modal-body registration-gallery">${fields.map(([key,label,required])=>`<label class="registration-gallery-field"><strong>${label}${required ? '' : ' (opcional)'}</strong><input type="file" accept="image/jpeg,image/png,image/webp" data-gallery-file="${key}"><img alt="${label}" data-gallery-preview="${key}" hidden></label>`).join('')}<div class="form-error" data-gallery-error role="alert"></div></div>
      <div class="modal-footer"><button type="button" class="btn btn-secondary" data-gallery-close>Cancelar</button><button type="button" class="btn btn-primary" data-gallery-save>Usar documentos</button></div></div>`;
    document.body.appendChild(overlay);
    const urls = new Map();
    const close = () => { urls.forEach(url=>URL.revokeObjectURL(url)); overlay.remove(); };
    overlay.querySelectorAll('[data-gallery-close]').forEach(button=>button.addEventListener('click',close));
    overlay.querySelectorAll('[data-gallery-file]').forEach(input=>input.addEventListener('change',()=>{
      const key=input.dataset.galleryFile;
      if(urls.has(key)) URL.revokeObjectURL(urls.get(key));
      urls.delete(key);
      const image=overlay.querySelector(`[data-gallery-preview="${key}"]`);
      const file=input.files[0];
      image.hidden=!file;
      if(file) { const url=URL.createObjectURL(file);urls.set(key,url);image.src=url; }
    }));
    overlay.querySelector('[data-gallery-save]').addEventListener('click',async event=>{
      const button=event.currentTarget,error=overlay.querySelector('[data-gallery-error]');
      const files=Object.fromEntries(fields.map(([key])=>[key,overlay.querySelector(`[data-gallery-file="${key}"]`).files[0]]));
      error.textContent='';
      if(!files.front || !files.back) { error.textContent='Selecciona el frente y reverso de la cedula.';return; }
      if(files.bloodBack && !files.blood) { error.textContent='Selecciona primero el frente del carnet.';return; }
      button.disabled=true;button.textContent='Preparando documentos...';
      try {
        const images=[];
        for(const file of [files.front,files.back,files.blood,files.bloodBack].filter(Boolean)) images.push(await this.prepareImageForPdf(file));
        const pdf=createDocumentImageSheet(images);
        if(pdf.size>9*1024*1024) throw new Error('El PDF supera 9 MB. Selecciona fotos de menor tamano.');
        const dataUrl=await this.readFileAsDataUrl(pdf);
        const form=document.getElementById('student-modal-form');
        if(!form || !overlay.isConnected) return;
        form.querySelector('[name="registrationDocumentsMobileFileUrl"]').value=dataUrl;
        form.querySelector('[name="registrationDocumentsMobileIncludesBloodCard"]').value=files.blood ? 'true' : 'false';
        form.querySelector('[name="registrationDocumentsPdfFile"]').value='';
        document.getElementById('registration-documents-status').textContent=`PDF preparado: cedula${files.blood ? ' y carnet' : ''}.`;
        document.getElementById('mobile-registration-package-capture').textContent='Reemplazar fotos de galeria';
        close();
      } catch(failure) { error.textContent=failure.message || 'No se pudieron preparar las fotos.'; }
      finally {button.disabled=false;button.textContent='Usar documentos';}
    });
  }

  async openRegistrationMobileCapturePackage(options = {}) {
    if (!options.forceQr && !options.additionalPractice && window.matchMedia('(max-width: 768px)').matches) {
      return this.openRegistrationGallery();
    }
    const isAdditionalPractice = Boolean(options.additionalPractice);
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active mobile-registration-capture-overlay';
    overlay.innerHTML = `
      <div class="modal mobile-capture-modal">
        <div class="modal-header">
          <h3 class="modal-title">Capturar desde telefono</h3>
          <button type="button" class="modal-close" data-close-capture>&times;</button>
        </div>
        <div class="modal-body">
          <p>Generando enlace temporal...</p>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    let timer = null;
    let previewObjectUrl = null;
    let certificatePreviewObjectUrl = null;
    let receivedFileUrl = '';
    const close = () => {
      timer?.();
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      if (certificatePreviewObjectUrl) URL.revokeObjectURL(certificatePreviewObjectUrl);
      overlay.remove();
    };
    overlay.querySelector('[data-close-capture]')?.addEventListener('click', close);

    try {
      const captureType = isAdditionalPractice
        ? (this.additionalPracticeStudent ? 'practica_adicional_exestudiante' : 'practica_adicional_externo')
        : 'registro_documentos';
      const response = await ApiService.createMobileDocumentUploadToken({
        type: captureType,
        studentId: isAdditionalPractice ? (this.additionalPracticeStudent?.id || null) : undefined,
      });
      if (!response.success) throw new Error(response.error || 'No se pudo crear el enlace.');

      const token = response.data;
      const previousResult = await ApiService.getMobileDocumentUploadResult(token.token);
      const previousCaptureTime = previousResult.data?.usedAt || null;
      const localOrigin = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      const uploadUrl = localOrigin && token.localUploadUrl
        ? token.localUploadUrl
        : `${window.location.origin}/mobile-upload/${token.token}`;
      const qrUrl = await renderQrDataUrl(uploadUrl, { width: 220, margin: 12 });
      const samePhone = window.matchMedia('(max-width: 768px)').matches;

      overlay.innerHTML = `
        <div class="modal mobile-capture-modal">
          <div class="modal-header">
            <h3 class="modal-title">${samePhone ? 'Documentos del estudiante' : 'Capturar desde telefono'}</h3>
            <button type="button" class="modal-close" data-close-capture>&times;</button>
          </div>
          <div class="modal-body">
            <div class="mobile-capture-content">
              <div class="mobile-capture-qr" ${samePhone ? 'hidden' : ''}>
                <img src="${qrUrl}" alt="QR para capturar documento">
              </div>
              <div class="mobile-capture-instructions">
                ${samePhone ? `<a class="btn btn-primary" href="${escapeHtml(uploadUrl)}" target="_blank" rel="noopener">Tomar fotos</a>` : ''}
                <strong>${token.documentName || 'Cedula y carnet de la Cruz Roja'}</strong>
                ${samePhone ? '' : `<span>${isAdditionalPractice ? 'Escanea el QR con el tel&eacute;fono para tomar las fotos.' : 'Este QR sirve para todos los estudiantes durante la jornada.'}</span>`}
                ${isAdditionalPractice ? `<p>${this.additionalPracticeStudent
                  ? 'Fotograf&iacute;a el frente y reverso de la licencia. El sistema los convertir&aacute; en un solo PDF.'
                  : 'Fotograf&iacute;a el frente y reverso de la c&eacute;dula y de la licencia. El sistema organizar&aacute; las cuatro fotos en un solo PDF.'}</p>` : ''}
                ${isAdditionalPractice || samePhone ? '' : '<p>Escan&eacute;alo una sola vez. Captura la c&eacute;dula y el carnet. Si el estudiante trae el certificado de estudio, tambi&eacute;n puedes fotografiarlo o seleccionar su PDF.</p>'}
                <small id="registration-mobile-capture-status">Esperando captura desde el telefono...</small>
                <div id="registration-mobile-capture-preview" class="mobile-capture-preview" hidden></div>
              </div>
            </div>
          </div>
          <div class="modal-footer" data-capture-footer>
            <button type="button" class="btn btn-secondary" data-close-capture>Cerrar</button>
          </div>
        </div>
      `;
      overlay.querySelectorAll('[data-close-capture]').forEach(button => button.addEventListener('click', close));

      timer = subscribeRealtime(['documents'],async () => {
        try {
          const result = await ApiService.getMobileDocumentUploadResult(token.token);
          if (!result.success || !result.data?.completed || result.data.usedAt === previousCaptureTime) return;
          timer?.();
          timer = null;
          if (!isAdditionalPractice && result.data.captures && this.registrationCapture?.importPhoneCaptures) {
            await this.registrationCapture.importPhoneCaptures(result.data.captures);
            close();
            return;
          }
          receivedFileUrl = result.data.fileUrl;
          previewObjectUrl = this.createObjectUrlFromDataUrl(receivedFileUrl);
          document.querySelectorAll('.student-document-upload').forEach(card => {
            const title = card.querySelector('.document-upload-title')?.textContent?.toLowerCase() || '';
            if (title.includes('cedula') || title.includes('cÃ©dula') || title.includes('certificado')) {
              card.classList.add('mobile-capture-ready');
            }
          });
          const status = overlay.querySelector('#registration-mobile-capture-status');
          if (status) status.textContent = 'PDF recibido. Revisalo y presiona Guardar PDF.';
          const preview = overlay.querySelector('#registration-mobile-capture-preview');
          if (preview) {
            const certificateUrl = result.data.certificateFileUrl
              ? this.createObjectUrlFromDataUrl(result.data.certificateFileUrl)
              : '';
            certificatePreviewObjectUrl = certificateUrl || null;
            preview.hidden = false;
            preview.innerHTML = `
              <div class="mobile-capture-received-file">
                <strong>C&eacute;dula y carnet: recibidos</strong>
                <iframe src="${previewObjectUrl}" title="PDF de c&eacute;dula y carnet recibido"></iframe>
                <a class="btn btn-small btn-secondary" href="${previewObjectUrl}" target="_blank" rel="noopener">Ver PDF</a>
              </div>
              <div class="mobile-capture-received-file">
                <strong>Certificado de estudio: ${certificateUrl ? 'recibido' : 'no adjuntado'}</strong>
                ${certificateUrl ? `
                  <iframe src="${certificateUrl}" title="PDF del certificado de estudio recibido"></iframe>
                  <a class="btn btn-small btn-secondary" href="${certificateUrl}" target="_blank" rel="noopener">Ver certificado</a>
                ` : '<small>Este documento es opcional.</small>'}
              </div>
            `;
          }
          const footer = overlay.querySelector('[data-capture-footer]');
          if (footer) {
            footer.innerHTML = `
              <button type="button" class="btn btn-secondary" data-close-capture>Cancelar</button>
              <button type="button" class="btn btn-primary" data-save-capture>Guardar PDF</button>
            `;
            footer.querySelector('[data-close-capture]')?.addEventListener('click', close);
            footer.querySelector('[data-save-capture]')?.addEventListener('click', () => {
              if (isAdditionalPractice) {
                const mobileInput = document.querySelector('#student-modal-form [name="additionalPracticeMobileFileUrl"]');
                if (mobileInput) mobileInput.value = receivedFileUrl;
                const fileInput = document.querySelector('#student-modal-form [name="additionalPracticeDocumentsFile"]');
                if (fileInput) fileInput.value = '';
                const savedStatus = document.getElementById('additional-practice-documents-status');
                if (savedStatus) savedStatus.textContent = 'PDF capturado y listo para guardar.';
                const captureButton = document.getElementById('mobile-additional-practice-capture');
                if (captureButton) captureButton.textContent = 'Reemplazar PDF desde teléfono';
                const documentError = document.getElementById('additional-practice-document-error');
                if (documentError) documentError.textContent = '';
                close();
                this.goToModalStep(3);
                return;
              }
              const documentsInput = document.querySelector('#student-modal-form [name="registrationDocumentsMobileFileUrl"]');
              if (documentsInput) documentsInput.value = receivedFileUrl;
              const includesBloodCardInput = document.querySelector('#student-modal-form [name="registrationDocumentsMobileIncludesBloodCard"]');
              if (includesBloodCardInput) includesBloodCardInput.value = result.data.includesBloodCard ? 'true' : 'false';
              const certificateInput = document.querySelector('#student-modal-form [name="certificadoBachillerMobileFileUrl"]');
              if (certificateInput) certificateInput.value = result.data.certificateFileUrl || '';
              const pdfInput = document.querySelector('#student-modal-form [name="registrationDocumentsPdfFile"]');
              if (pdfInput) pdfInput.value = '';
              const savedStatus = document.getElementById('registration-documents-status');
              if (savedStatus) savedStatus.textContent = 'PDF capturado y listo para guardar con el estudiante.';
              const captureButton = document.getElementById('mobile-registration-package-capture');
              if (captureButton) captureButton.textContent = 'Reemplazar PDF desde telefono';
              const documentError = document.getElementById('cedula-scan-error');
              if (documentError) documentError.textContent = '';
              close();
              this.goToModalStep(3);
            });
          }
        } catch (error) {
          const status = overlay.querySelector('#registration-mobile-capture-status');
          if (status) status.textContent = error.message || 'No se pudo consultar el estado.';
        }
      }, () => overlay.isConnected);
    } catch (error) {
      const requiresLogin = error.status === 401
        || /token no proporcionado|token invalido|token expirado/i.test(error.message || '');
      overlay.innerHTML = `
        <div class="modal mobile-capture-modal">
          <div class="modal-header">
            <h3 class="modal-title">Capturar desde telefono</h3>
            <button type="button" class="modal-close" data-close-capture>&times;</button>
          </div>
          <div class="modal-body">
            <div class="form-error">${requiresLogin
              ? 'La sesion no tiene acceso a la API o ha expirado. Cierra sesion, vuelve a ingresar e intenta generar el QR nuevamente.'
              : (error.message || 'No se pudo crear el enlace.')}</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-capture>Cerrar</button>
          </div>
        </div>
      `;
      overlay.querySelectorAll('[data-close-capture]').forEach(button => button.addEventListener('click', close));
    }
  }

  async getSchedulesForModal(branchId = null, instructorId = null, practicalStartDate = null, practicalCycleId = null) {
    try {
      this.modalNormalOnly = this.modalLocationCatalog?.branches?.some(branch =>
        String(branch.id) === String(branchId) && branch.code === 'SP_MC') || false;
      const branchFilter = {
        include_occupied: 'true',
        ...(branchId ? { branch_id: branchId } : {}),
        ...(instructorId ? { instructor_id: instructorId } : {}),
        ...(instructorId && this.useInstructorFirstAvailability ? { full_schedule: 'true' } : {}),
        ...(practicalStartDate ? { practical_start_date: practicalStartDate } : {}),
        ...(practicalCycleId ? { practical_cycle_id: practicalCycleId } : {}),
        ...(this.activatingReservation?.id ? { reservation_id: this.activatingReservation.id } : {}),
      };
      const course = document.querySelector('#student-modal-form [name="course_id"]')?.selectedOptions?.[0]?.dataset?.courseType;
      if (course && !this.recordEditContext) {
        const cycleId = practicalCycleId || [...document.querySelectorAll('#student-schedule-calendar .enrollment-calendar')]
          .find(calendar => calendar.style.display !== 'none' && calendar.dataset.cycleId)?.dataset.cycleId;
        const response = await ApiService.getCourseEnrollmentOptions({
          ...branchFilter, vehicle_type: course,
          modality: document.getElementById('selected-enrollment-modality')?.value || 'normal',
          ...(cycleId ? { cycle_id: cycleId } : {}),
        });
        if (!response?.success) throw new Error('No se pudo comprobar la disponibilidad.');
        return this.flattenEnrollmentOptions(response.data || []);
      }
      const results = await Promise.allSettled([
        ApiService.getCourseEnrollmentOptions({ ...branchFilter, vehicle_type: 'carro', modality: 'normal' }),
        this.modalNormalOnly ? Promise.resolve({success:true,data:[]}) : ApiService.getCourseEnrollmentOptions({ ...branchFilter, vehicle_type: 'carro', modality: 'intensivo' }),
        this.modalNormalOnly ? Promise.resolve({success:true,data:[]}) : ApiService.getCourseEnrollmentOptions({ ...branchFilter, vehicle_type: 'moto', modality: 'normal' }),
        this.modalNormalOnly ? Promise.resolve({success:true,data:[]}) : ApiService.getCourseEnrollmentOptions({ ...branchFilter, vehicle_type: 'moto', modality: 'intensivo' }),
      ]);
      const responses = results.map((result, index) => {
        if (result.status === 'fulfilled' && result.value?.success) return result.value;
        const reason = result.status === 'rejected' ? result.reason?.message : result.value?.error;
        console.warn(`No se pudo cargar la opción de inscripción ${index + 1}:`, reason || 'Respuesta inválida');
        return null;
      });
      const cycles=responses.slice(0,4).flatMap(result => result?.data || []);
      this.modalTheoryOptions=cycles[0]?.theoryOptions||{regular:true,saturday:true,virtual:true};
      if (cycles.length) return this.flattenEnrollmentOptions(cycles);
    } catch (error) {
      console.warn('No se pudieron cargar opciones de cursos desde API:', error.message);
    }
    // Si se eligió una sucursal, nunca mostrar horarios de demostración o de otra sede.
    return branchId ? [] : ScheduleService.getAvailableSchedules();
  }

  async loadDemandEnrollmentSchedules(branchId, instructorId, practicalStartDate, options, requestId) {
    const course = document.querySelector('#student-modal-form [name="course_id"]')?.selectedOptions?.[0]?.dataset?.courseType;
    const modality = document.getElementById('selected-enrollment-modality')?.value || 'normal';
    if (!course) return { schedules: [], instructorId: null, navigation: null };
    const params = {
      branch_id: branchId, vehicle_type: course, modality,
      ...((this.scheduleInstructorExplicit || this.activatingReservation) && instructorId ? { instructor_id: instructorId } : {}),
      ...((options.reservationId || this.activatingReservation?.id) ? { reservation_id: options.reservationId || this.activatingReservation.id } : {}),
      ...(practicalStartDate ? { practical_start_date: practicalStartDate } : {}),
      ...(options.practicalCycleId ? { practical_cycle_id: options.practicalCycleId } : {}),
    };
    const catalog = await ApiService.getCourseEnrollmentOptions({ ...params, catalog_only: 'true', ...(options.extend ? { extend: true } : {}) });
    if (requestId !== this.modalScheduleRequestId) return null;
    if (!catalog?.success) throw new Error('No se pudo cargar la lista de cursos.');
    const cycles = catalog.data || [];
    const previous = this.modalDemandNavigation;
    const sameScope = previous?.branchId === branchId && previous.vehicleType === course && previous.modality === modality;
    const requestedId = options.demandCycleId || options.practicalCycleId || (sameScope ? previous.cycleId : null);
    let index = Math.max(0, cycles.findIndex(cycle => String(cycle.id) === String(requestedId)));
    if (options.demandAfterCurrent) index += 1;
    const direction = options.demandDirection === -1 ? -1 : 1;
    // La lista no promete cupos. Si un curso está lleno, comprobar el siguiente
    // solo al navegar; nunca calcular todos los calendarios de antemano.
    for (; index >= 0 && index < cycles.length; index += direction) {
      const cycle = cycles[index];
      const result = await ApiService.getCourseEnrollmentOptions({ ...params, cycle_id: cycle.id });
      if (requestId !== this.modalScheduleRequestId) return null;
      if (!result?.success) throw new Error('No se pudo cargar la disponibilidad del curso.');
      let data = result.data || [];
      if (!data.length) continue;
      let selectedId = params.instructor_id || data[0].instructors?.[0]?.id || null;
      if (selectedId && !params.instructor_id) {
        const filtered = await ApiService.getCourseEnrollmentOptions({ ...params, cycle_id: cycle.id, instructor_id: selectedId });
        if (requestId !== this.modalScheduleRequestId) return null;
        if (!filtered?.success) throw new Error('No se pudo comprobar el instructor.');
        data = filtered.data || [];
        if (!data.length) continue;
      }
      return {
        schedules: this.flattenEnrollmentOptions(data), instructorId: selectedId,
        theoryOptions: data[0]?.theoryOptions,
        navigation: { branchId, vehicleType: course, modality, cycles, cycleId: cycle.id },
      };
    }
    if (options.demandCycleId) throw new Error('No hay otro curso con cupos disponibles en esa dirección.');
    return { schedules: [], instructorId: null, navigation: null };
  }

  mergeEnrollmentSchedules(allSchedules, selectedSchedules, instructorId, allowReferred = false) {
    const eligible = selectedSchedules.filter(schedule => allowReferred
      || (schedule.instructors || []).some(instructor => String(instructor.id) === String(instructorId)));
    const selectedBySlot = new Map(eligible.map(schedule => [
      `${schedule.cycleId || schedule.day}|${schedule.time}`, schedule,
    ]));
    const baseScheduleKeys = new Set(allSchedules.map(schedule =>
      `${schedule.cycleId || schedule.day}|${schedule.time}`));
    return [...allSchedules.map(schedule => {
      const selected = selectedBySlot.get(`${schedule.cycleId || schedule.day}|${schedule.time}`);
      // La respuesta individual es la fuente actual; la lista agregada puede
      // ser anterior a una incorporacion o retiro de instructores del ciclo.
      return selected ? { ...schedule, ...selected, instructors: selected.instructors ?? schedule.instructors ?? [] } : schedule;
    }), ...eligible.filter(schedule => !baseScheduleKeys.has(`${schedule.cycleId || schedule.day}|${schedule.time}`))];
  }

  async reloadModalSchedules(branchId, instructorId = null, practicalStartDate = null, options = {}) {
    const host = document.getElementById('student-schedule-calendar');
    if (!host || !branchId) return;
    const pendingForm = document.getElementById('student-modal-form');
    if (pendingForm?.elements.scheduleId) pendingForm.elements.scheduleId.value = '';
    if (pendingForm?.elements.schedulePlan) pendingForm.elements.schedulePlan.value = '';
    this.modalNormalOnly = this.modalLocationCatalog?.branches?.some(branch =>
      String(branch.id) === String(branchId) && branch.code === 'SP_MC') || false;
    this.loadModalTheoryGroups(branchId);
    const requestId = (this.modalScheduleRequestId || 0) + 1;
    this.modalScheduleRequestId = requestId;
    const activeCycleIds = new Map([...host.querySelectorAll('.enrollment-cycle-set')].map(set => {
      const activeIndex = Number(set.dataset.activeCycleIndex || 0);
      const activeCalendar = [...set.querySelectorAll(':scope > .enrollment-calendar')]
        .find(calendar => Number(calendar.dataset.cycleIndex || 0) === activeIndex);
      return [`${set.dataset.course || ''}|${set.dataset.modality || ''}`, activeCalendar?.dataset.cycleId || ''];
    }));
    const activeCycleIndices = new Map([...host.querySelectorAll('.enrollment-cycle-set')].map(set => [
      `${set.dataset.course || ''}|${set.dataset.modality || ''}`,
      set.dataset.activeCycleIndex || '0',
    ]));
    // Al cambiar de instructor se conserva toda la pantalla de inscripción.
    // Solo se refrescan las celdas de disponibilidad del calendario.
    host.setAttribute('aria-busy', 'true');
    host.querySelectorAll('.enrollment-calendar-grid').forEach(grid => grid.classList.add('is-refreshing'));
    try {
    const forceAllSchedulesRefresh = Boolean(options.forceAllSchedulesRefresh);
    const selectedPracticalCycleId = options.practicalCycleId || null;
    const activationReservationId = options.reservationId || this.activatingReservation?.id || null;
    let selectedInstructorId = instructorId ?? document.getElementById('preferred-instructor-select')?.value ?? null;
    let shouldFilterByInstructor = Boolean(selectedInstructorId);
    const advancedEnabled = document.getElementById('advanced-practical-start-enabled')?.checked;
    const selectedPracticalStart = practicalStartDate ?? (advancedEnabled ? document.getElementById('practical-start-date')?.value : null);
    // Al filtrar por instructor conservamos todos los bloques del curso. La
    // consulta del instructor solo aporta su estado (libre/ocupado), evitando
    // que desaparezcan de la tabla las horas en las que no puede atender.
    const selectedCourse = document.querySelector('#student-modal-form [name="course_id"]')
      ?.selectedOptions?.[0]?.dataset?.courseType || '';
    const selectedModality = document.getElementById('selected-enrollment-modality')?.value || 'normal';
    const allSchedulesKey = `${branchId}|${selectedPracticalStart || ''}|${selectedPracticalCycleId || ''}`;
    let allSchedules = null;
    let schedules;
    if (!this.recordEditContext) {
      const loaded = await this.loadDemandEnrollmentSchedules(branchId, selectedInstructorId, selectedPracticalStart, options, requestId);
      if (!loaded || requestId !== this.modalScheduleRequestId || !host.isConnected) return;
      schedules = loaded.schedules;
      selectedInstructorId = loaded.instructorId;
      this.modalDemandNavigation = loaded.navigation;
      this.modalTheoryOptions = loaded.theoryOptions || this.modalTheoryOptions;
      const preferred = document.getElementById('preferred-instructor-select');
      if (preferred) {
        if (selectedInstructorId && ![...preferred.options].some(option => option.value === String(selectedInstructorId))) {
          const instructor = schedules.flatMap(item => item.instructors || []).find(item => String(item.id) === String(selectedInstructorId));
          preferred.add(new Option(instructor?.name || 'Instructor seleccionado', selectedInstructorId));
        }
        preferred.value = selectedInstructorId || '';
      }
    } else {
    this.modalDemandNavigation = null;
    if (shouldFilterByInstructor && selectedCourse) {
      const result = await ApiService.getCourseEnrollmentOptions({
        branch_id: branchId,
        vehicle_type: selectedCourse,
        modality: selectedModality,
        instructor_id: selectedInstructorId,
        include_occupied: 'true',
        ...(activationReservationId ? { reservation_id: activationReservationId } : {}),
        ...(this.useInstructorFirstAvailability ? { full_schedule: 'true' } : {}),
        ...(selectedPracticalStart ? { practical_start_date: selectedPracticalStart } : {}),
        ...(selectedPracticalCycleId ? { practical_cycle_id: selectedPracticalCycleId } : {}),
      });
      schedules = result?.success ? this.flattenEnrollmentOptions(result.data || []) : [];
    } else {
      schedules = await this.getSchedulesForModal(branchId, null, selectedPracticalStart || null, selectedPracticalCycleId);
      this.modalAllSchedules = schedules;
      this.modalAllSchedulesKey = allSchedulesKey;
    }
    if (!selectedInstructorId) {
      allSchedules = schedules;
      const firstCycleSchedule = schedules.find(schedule =>
        this.getScheduleCourseKey(schedule.course) === selectedCourse
        && (schedule.modality || 'normal') === selectedModality
        && (schedule.instructors || []).length > 0
        && Number(schedule.available || 0) > 0);
      selectedInstructorId = firstCycleSchedule?.instructors?.[0]?.id || null;
      const preferredSelect = document.getElementById('preferred-instructor-select');
      if (preferredSelect && selectedInstructorId) {
        const instructorRecord = firstCycleSchedule?.instructors?.find(instructor =>
          String(instructor.id) === String(selectedInstructorId));
        if (![...preferredSelect.options].some(option => option.value === String(selectedInstructorId))) {
          preferredSelect.add(new Option(instructorRecord?.name || 'Instructor seleccionado', String(selectedInstructorId)));
        }
        preferredSelect.value = String(selectedInstructorId);
      }
      // Si el primer instructor queda seleccionado automáticamente, consultar
      // también su disponibilidad individual. Esto permite que excepciones
      // como la vista completa de Benito se apliquen sin exigir otro clic.
      if (selectedInstructorId && selectedCourse) {
        const result = await ApiService.getCourseEnrollmentOptions({
          branch_id: branchId,
          vehicle_type: selectedCourse,
          modality: selectedModality,
          instructor_id: selectedInstructorId,
          ...(activationReservationId ? { reservation_id: activationReservationId } : {}),
          ...(selectedPracticalStart ? { practical_start_date: selectedPracticalStart } : {}),
          ...(selectedPracticalCycleId ? { practical_cycle_id: selectedPracticalCycleId } : {}),
        });
        schedules = result?.success ? this.flattenEnrollmentOptions(result.data || []) : [];
        shouldFilterByInstructor = true;
      } else {
        shouldFilterByInstructor = false;
      }
    }
    this.scheduleInstructorFilterId = selectedInstructorId || null;
    if (selectedInstructorId && shouldFilterByInstructor) {
      allSchedules ||= !forceAllSchedulesRefresh && this.modalAllSchedulesKey === allSchedulesKey
        ? this.modalAllSchedules
        : null;
      allSchedules ||= await this.getSchedulesForModal(branchId, null, selectedPracticalStart || null, selectedPracticalCycleId);
      this.modalAllSchedules = allSchedules;
      this.modalAllSchedulesKey = allSchedulesKey;
      schedules = this.mergeEnrollmentSchedules(allSchedules, schedules, selectedInstructorId,
        Boolean(this.scheduleInstructorExplicit || this.recordEditContext || this.activatingReservation));
    }
    }
    this.scheduleInstructorFilterId = selectedInstructorId || null;
    // Si el modal se cerró o se hizo otra selección mientras esperaba la API,
    // esta respuesta ya no puede modificar el calendario actual.
    if (requestId !== this.modalScheduleRequestId || !host.isConnected) return;
    if (this.recordEditContext?.enrollments?.length) {
      const courseId = document.querySelector('#student-modal-form [name="course_id"]')?.value;
      const editOptions = await ApiService.getStudentEditOptions(this.editStudentId, {
        branch_id: branchId, course_id: courseId, modality: selectedModality,
      });
      if (!editOptions?.success) throw new Error(editOptions?.error?.message || editOptions?.error || 'No se pudo consultar la disponibilidad para editar');
      const currentCycleIds = new Set(this.recordEditContext.assignments.map(item => item.cycleId));
      const currentCycles = (editOptions.data || []).filter(cycle => currentCycleIds.has(cycle.id));
      const currentSchedules = this.flattenRecordEditOptions(currentCycles, selectedInstructorId);
      const loadedCycleIds = new Set(currentSchedules.map(item => item.cycleId));
      schedules = [...schedules.filter(item => !loadedCycleIds.has(item.cycleId)), ...currentSchedules];
    }
    if (requestId !== this.modalScheduleRequestId || !host.isConnected) return;
    schedules = this.includeRecordEditSchedules(schedules, branchId);
    const nextCalendar = document.createElement('div');
    nextCalendar.innerHTML = this.renderScheduleCalendar(schedules);
    const currentGrids = [...host.querySelectorAll('.enrollment-calendar-grid')];
    const nextGrids = [...nextCalendar.querySelectorAll('.enrollment-calendar-grid')];
    const gridKey = grid => {
      const calendar = grid.closest('.enrollment-calendar');
      return `${calendar?.dataset.course || ''}|${calendar?.dataset.modality || ''}|${calendar?.dataset.cycleId || ''}`;
    };
    const nextGridByKey = new Map(nextGrids.map(grid => [gridKey(grid), grid]));
    const nextCalendarByKey = new Map([...nextCalendar.querySelectorAll('.enrollment-calendar')]
      .map(calendar => [`${calendar.dataset.course || ''}|${calendar.dataset.modality || ''}|${calendar.dataset.cycleId || ''}`, calendar]));
    const currentUsesAdvancedStart = Boolean(host.querySelector('.advanced-practical-start-official'));
    const nextUsesAdvancedStart = Boolean(nextCalendar.querySelector('.advanced-practical-start-official'));
    const currentUsesInstructorBase = Boolean(host.querySelector('.instructor-base-start-official'));
    const nextUsesInstructorBase = Boolean(nextCalendar.querySelector('.instructor-base-start-official'));
    const instructorKey = calendar => JSON.stringify([...calendar.querySelectorAll('[data-course-instructor-id]')]
      .map(button => button.dataset.courseInstructorId));
    const canUpdateOnlyGrids = !this.modalDemandNavigation && !forceAllSchedulesRefresh && currentGrids.length > 0
      && currentGrids.length === nextGrids.length
      // Al cambiar entre el inicio oficial y la primera disponibilidad debe
      // reconstruirse también el encabezado (fecha inicial y curso oficial),
      // no únicamente las celdas del calendario.
      && currentUsesAdvancedStart === nextUsesAdvancedStart
      && currentUsesInstructorBase === nextUsesInstructorBase
      && currentGrids.every(grid => {
        const key = gridKey(grid);
        const currentCalendar = grid.closest('.enrollment-calendar');
        const updatedCalendar = nextCalendarByKey.get(key);
        return nextGridByKey.has(key)
          && updatedCalendar
          // Los chips tambien determinan el instructor enviado al guardar.
          // Si cambiaron, renovar el encabezado junto con las celdas.
          && instructorKey(currentCalendar) === instructorKey(updatedCalendar)
          && currentCalendar?.dataset.cycleIndex === updatedCalendar.dataset.cycleIndex
          && currentCalendar?.dataset.dayCount === updatedCalendar.dataset.dayCount;
      });

    if (canUpdateOnlyGrids) {
      currentGrids.forEach(grid => grid.replaceWith(nextGridByKey.get(gridKey(grid))));
      host.querySelectorAll('[data-course-instructor-id]').forEach(button => {
        const selected = String(button.dataset.courseInstructorId || '') === String(selectedInstructorId || '');
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      host.querySelectorAll('[data-instructor-availability-toggle]').forEach(button => {
        const enabled = Boolean(this.useInstructorFirstAvailability);
        button.classList.toggle('active', enabled);
        button.setAttribute('aria-pressed', String(enabled));
        button.innerHTML = `<span class="instructor-availability-dot"></span>${enabled
          ? 'Ocultar horario completo'
          : 'Ver horario completo'}`;
      });
    } else {
      // Si cambia la estructura real de los cursos, se reconstruye únicamente
      // este panel; nunca el formulario completo ni las opciones de teoría.
      host.innerHTML = nextCalendar.innerHTML;
    }
    const form = document.getElementById('student-modal-form');
    if (form?.elements.scheduleId) form.elements.scheduleId.value = '';
    if (form?.elements.schedulePlan) form.elements.schedulePlan.value = '';
    host.querySelectorAll('.schedule-option').forEach(option => this.bindScheduleOptionInteraction(option));
    // Si se actualizó únicamente la tabla, estos controles siguen enlazados.
    // Solo se vuelven a enlazar si la estructura del calendario cambió.
    if (!canUpdateOnlyGrids) host.querySelectorAll('.enrollment-modality-button[data-modality]').forEach(button => button.addEventListener('click', () => {
      host.querySelectorAll('.enrollment-modality-button[data-modality]').forEach(item => {
        item.classList.toggle('active', item === button);
        item.setAttribute('aria-pressed', String(item === button));
      });
      const modality = host.querySelector('#selected-enrollment-modality');
      if (modality) modality.value = button.dataset.modality;
      host.querySelectorAll('.enrollment-calendar').forEach(calendar => this.resetCalendarSelection(calendar));
      this.syncScheduleOptions();
    }));
    if (!canUpdateOnlyGrids) host.querySelectorAll('.calendar-window-btn').forEach(button => button.addEventListener('click', () => {
      this.shiftCalendarWindow(button.closest('.enrollment-calendar'), Number(button.dataset.direction));
    }));
    if (!canUpdateOnlyGrids) host.querySelectorAll('.course-cycle-btn').forEach(button => button.addEventListener('click', () => {
      this.shiftEnrollmentCycle(button, Number(button.dataset.cycleDirection));
    }));
    host.querySelectorAll('.enrollment-cycle-set').forEach(set => {
      const previousCycleId = activeCycleIds.get(`${set.dataset.course || ''}|${set.dataset.modality || ''}`);
      const calendars = [...set.querySelectorAll(':scope > .enrollment-calendar')];
      if (!previousCycleId) return;
      const matchingCalendar = calendars
        .find(calendar => String(calendar.dataset.cycleId || '') === String(previousCycleId));
      if (matchingCalendar) set.dataset.activeCycleIndex = matchingCalendar.dataset.cycleIndex || '0';
      else {
        const previousIndex = Number(activeCycleIndices.get(`${set.dataset.course || ''}|${set.dataset.modality || ''}`));
        const matchingIndex = calendars.find(calendar => Number(calendar.dataset.cycleIndex) === previousIndex);
        if (matchingIndex) set.dataset.activeCycleIndex = matchingIndex.dataset.cycleIndex || '0';
      }
    });
    host.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateCalendarWindow(calendar));
    this.syncScheduleOptions();
    this.setPracticalMode(document.getElementById('selected-practical-mode')?.value || 'classes');
    } catch (error) {
      if (requestId === this.modalScheduleRequestId) {
        console.error('No se pudo actualizar el instructor del modal:', error);
        this.showModalAlert('error', error?.message || 'No se pudo actualizar la disponibilidad del instructor.');
      }
    } finally {
      if (requestId === this.modalScheduleRequestId) {
        host.removeAttribute('aria-busy');
        host.querySelectorAll('.enrollment-calendar-grid.is-refreshing').forEach(grid => grid.classList.remove('is-refreshing'));
      }
    }
  }

  flattenRecordEditOptions(cycles, instructorId) {
    const course = this.recordEditContext?.enrollments?.[0]?.course_name;
    return cycles.flatMap(cycle => {
      const slots = cycle.slots.filter(slot => slot.instructorId === instructorId);
      return [...new Set(slots.map(slot => `${slot.start} - ${slot.end}`))].map(time => {
        const matching = slots.filter(slot => `${slot.start} - ${slot.end}` === time);
        return {
          id: `cycle:${cycle.id}:${time.replace(/\s/g, '')}`, cycleId: cycle.id,
          course, modality: cycle.modality, time, cycleLabel: cycle.code,
          day: `Inicio ${cycle.startDate}`, startDate: cycle.startDate, endDate: cycle.endDate,
          calendarDates: cycle.dates, durationBusinessDays: cycle.requiredClasses,
          instructors: cycle.instructors, capacity: 1,
          available: matching.some(slot => slot.available) ? 1 : 0,
          availabilityByDate: Object.fromEntries(matching.map(slot => [slot.date, {
            capacity: 1, available: slot.available ? 1 : 0, occupied: slot.available ? 0 : 1,
          }])),
        };
      });
    });
  }

  includeRecordEditSchedules(schedules, branchId) {
    const context = this.recordEditContext;
    const enrollment = context?.enrollments?.[0];
    const courseId = document.querySelector('#student-modal-form [name="course_id"]')?.value;
    if (!enrollment || courseId !== enrollment.course_id || branchId !== context.student.branch_id) return schedules;
    const assignments = (context.assignments || []).filter(item => item.instructorId === this.scheduleInstructorFilterId);
    const result = [...schedules];
    for (const assignment of assignments) {
      const sameCycle = assignments.filter(item => item.cycleId === assignment.cycleId);
      const dates = sameCycle.map(item => item.date).sort();
      const index = result.findIndex(item => item.cycleId === assignment.cycleId
        && String(item.time).replace(/\s/g, '') === assignment.time.replace(/\s/g, ''));
      const base = index >= 0 ? result[index] : result.find(item => item.cycleId === assignment.cycleId);
      const instructor = context.instructors?.find(item => item.id === assignment.instructorId);
      const schedule = {
        ...base,
        id: base?.id || `cycle:${assignment.cycleId}:${assignment.time.replace(/\s/g, '')}`,
        cycleId: assignment.cycleId, course: enrollment.course_name,
        modality: assignment.modality || 'normal', time: assignment.time,
        day: base?.day || `Inicio ${dates[0]}`, cycleLabel: base?.cycleLabel || assignment.code || '',
        startDate: base?.startDate || dates[0], endDate: base?.endDate || dates.at(-1),
        durationBusinessDays: base?.durationBusinessDays || sameCycle.length,
        instructors: base?.instructors?.length ? base.instructors : [instructor || { id: assignment.instructorId, name: 'Instructor actual' }],
        capacity: base?.capacity ?? 1, available: Math.max(Number(base?.available || 0), 1),
        availabilityByDate: { ...base?.availabilityByDate,
          [assignment.date]: { ...base?.availabilityByDate?.[assignment.date], capacity: 1, available: 1 } },
      };
      if (index >= 0) result[index] = schedule;
      else result.push(schedule);
    }
    return result;
  }

  flattenEnrollmentOptions(cycles) {
    return cycles.flatMap(cycle => (cycle.slots || []).map(slot => {
      const groupLabel = cycle.group?.code ? ` - ${cycle.group.code}` : '';
      return {
        id: `cycle:${cycle.id}:${slot.startTime}-${slot.endTime}`,
        cycleId: cycle.id,
        vehicleType: cycle.vehicleType,
        branch: cycle.branch,
        modality: cycle.modality || 'normal',
        day: `Inicio ${cycle.practicalStartDate || cycle.startDate}`,
        startDate: cycle.practicalStartDate || cycle.startDate,
        endDate: cycle.practicalEndDate || cycle.endDate,
        officialStartDate: cycle.startDate,
        officialEndDate: cycle.endDate,
        enrollmentDeadline: cycle.enrollmentDeadline,
        enrollmentStarted: Boolean(cycle.enrollmentStarted),
        practicalStartAdvanced: Boolean(cycle.practicalStartAdvanced),
        instructorBaseStart: Boolean(cycle.instructorBaseStart),
        fullNormalSchedule: Boolean(cycle.fullNormalSchedule),
        durationBusinessDays: cycle.durationBusinessDays,
        time: `${slot.startTime} - ${slot.endTime}`,
        // Conserva el nombre institucional del curso (por ejemplo,
        // "Clase A - Moto") en vez de reducirlo a una etiqueta genérica.
        course: cycle.course || (cycle.vehicleType === 'moto' ? 'Clase A - Moto' : 'Clase B - Automóvil'),
        cycleLabel: `${cycle.code}${groupLabel}`,
        capacity: slot.capacity,
        available: slot.available,
        occupied: slot.occupied,
        availabilityByDate: slot.occupancyByDate || {},
        calendarDates: Array.isArray(slot.dates) ? slot.dates : Array.isArray(cycle.dates) ? cycle.dates : Object.keys(slot.occupancyByDate || {}).sort(),
        instructors: cycle.instructors || [],
        scheduledInstructors: cycle.scheduledInstructors || [],
      };
    }));
  }

  async loadModalTheoryGroups(branchId) {
    if (this.modalTheoryBranch === branchId && (this.modalTheoryLoading || this.modalTheoryExpires > Date.now())) return;
    this.modalTheoryBranch = branchId;
    this.modalTheoryLoading = true;
    this.modalTheoryGroups = [];
    const request = this.modalTheoryRequest = (this.modalTheoryRequest || 0) + 1;
    const pane = document.querySelector('.theory-schedule-selector');
    pane?.setAttribute('aria-busy', 'true');
    pane?.querySelectorAll('[name="theorySchedule"]').forEach(input => {
      if (input.value.startsWith('presencial_')) input.disabled = true;
    });
    try {
      const response = await ApiService.getTheoryEnrollmentOptions({branch_id:branchId});
      if (request !== this.modalTheoryRequest || !pane?.isConnected) return;
      if (!response.success) throw new Error('No se pudieron cargar las teorias');
      this.modalTheoryGroups = response.data || [];
      this.modalTheoryExpires = Date.now() + 30000;
    } catch (error) {
      if (request !== this.modalTheoryRequest || !pane?.isConnected) return;
      this.modalTheoryGroups = ['presencial_regular','presencial_intensivo_08','presencial_intensivo_13']
        .map(value => ({value,unavailable:true,message:'No se pudo consultar. Vuelve a seleccionar la sucursal para reintentar.'}));
    } finally {
      if (request === this.modalTheoryRequest) this.modalTheoryLoading = false;
    }
    if (request !== this.modalTheoryRequest || !pane?.isConnected) return;
    const selected = pane.querySelector('[name="theorySchedule"]:checked')?.value;
    pane.innerHTML = this.renderTheoryScheduleOptions();
    const current = [...pane.querySelectorAll('[name="theorySchedule"]')].find(input => input.value === selected);
    if (current) current.checked = true;
    pane.querySelectorAll('label').forEach(label => label.classList.toggle('active', Boolean(label.querySelector('input:checked'))));
    pane.removeAttribute('aria-busy');
    this.bindTheoryScheduleOptions();
  }

  renderTheoryScheduleOptions(){
    const options=this.modalTheoryOptions||{regular:true,saturday:true,virtual:true},items=[
      `<label class="enrollment-modality-button active">
        <input type="radio" name="theorySchedule" value="por_confirmar" checked>
        <strong>Por confirmar</strong>
        <span>La modalidad de teor&iacute;a se definir&aacute; despu&eacute;s</span>
      </label>`,
    ];
    const groups=this.modalTheoryGroups||[];
    const renderGroup=(value,title,fallback)=>{const group=groups.find(item=>item.value===value),shortDate=value=>String(value||'').split('-').reverse().join('/'),full=Boolean(group?.full),rangeStart=full?group?.nextAvailableStartDate:group?.startDate,rangeEnd=full?group?.nextAvailableEndDate:group?.endDate,dateRange=rangeStart&&rangeEnd?`Inicio: ${shortDate(rangeStart)} · fin: ${shortDate(rangeEnd)}`:'';const available=Number(full?group?.nextAvailable:group?.available);const detail=group?.unavailable?(group.message||'No configurado'):group?`${full?'Próximo · ':''}${dateRange}${dateRange?' · ':''}${group.startTime}–${group.endTime} · ${available} cupos`:fallback;const capacityClass=group?.unavailable?'theory-capacity-unavailable':available>20?'theory-capacity-green':available>=5?'theory-capacity-yellow':'theory-capacity-red';return `<label class="enrollment-modality-button ${capacityClass}"><input type="radio" name="theorySchedule" value="${value}" ${group?.unavailable?'disabled':''}><strong>${title}</strong><span>${detail}</span></label>`;};
    if(options.regular!==false)items.push(renderGroup('presencial_regular','Presencial · lunes a viernes','18:00 a 20:00 · 5 días'));
    if(options.saturday!==false){items.push(renderGroup('presencial_intensivo_08','Intensivo · turno de mañana','08:00 a 12:30 · 2 sábados'));items.push(renderGroup('presencial_intensivo_13','Intensivo · turno de tarde','13:00 a 17:30 · 2 sábados'));}
    if(options.virtual!==false)items.push('<label class="enrollment-modality-button"><input type="radio" name="theorySchedule" value="virtual"><strong>Teoría virtual</strong><span>Sin horario fijo</span></label>');
    return items.join('')||'<div class="schedule-empty">No hay modalidades teóricas habilitadas.</div>';
  }

  bindTheoryScheduleOptions() {
    document.querySelectorAll('[name="theorySchedule"]').forEach(input => {
      input.addEventListener('change', () => {
        document.querySelectorAll('.theory-schedule-selector .enrollment-modality-button').forEach(option =>
          option.classList.toggle('active', option.contains(input)),
        );
        const form = document.getElementById('student-modal-form');
        const acceptance = form?.querySelector('[name="theoryConfirmationAccepted"]');
        if (acceptance) acceptance.value = 'false';
        if (form) form.dataset.theoryConfirmationAccepted = 'false';
        const error = document.getElementById('theory-schedule-error');
        if (error) error.textContent = '';
      });
    });
  }

  async loadModalLocations(provinceSelect, citySelect, branchSelect) {
    if (!provinceSelect || !citySelect || !branchSelect) return;
    try {
      const [citiesResult, branchesResult] = await Promise.all([
        ApiService.getCities(),
        ApiService.getBranches(),
      ]);
      const cities = citiesResult.success ? citiesResult.data : [];
      const operationalInstructor = authService.getCurrentUser()?.role === 'instructor' && authService.can('STUDENT_CREATE');
      const branches = (branchesResult.success ? branchesResult.data : []).filter(branch =>
        !operationalInstructor || String(branch.id) === String(authService.getEffectiveBranchId()));
      const provinces = [...new Set(cities.map(city => city.province).filter(Boolean))];
      this.modalLocationCatalog = { cities, branches };
      const pickupBranchSelect = document.getElementById('student-pickup-branch');
      if (pickupBranchSelect) {
        const sessionBranchId = String(authService.getEffectiveBranchId() || '');
        const sessionBranch = branches.find(branch => String(branch.id) === sessionBranchId);
        const pickupBranches = sessionBranch?.city_id
          ? branches.filter(branch => String(branch.city_id) === String(sessionBranch.city_id))
          : branches.filter(branch => String(branch.id) === sessionBranchId);
        pickupBranchSelect.innerHTML = '<option value="">Seleccionar sucursal...</option>' + pickupBranches
          .map(branch => `<option value="${branch.id}">${branch.name}</option>`)
          .join('');
        if (pickupBranches.some(branch => String(branch.id) === sessionBranchId)) {
          pickupBranchSelect.value = sessionBranchId;
        }
      }

      const renderCities = async (loadBranches = true) => {
        const selectedProvince = provinceSelect.value;
        const availableCities = cities.filter(city => !selectedProvince || city.province === selectedProvince);
        citySelect.innerHTML = '<option value="">Seleccionar cantón...</option>' + availableCities
          .map(city => `<option value="${city.id}">${city.name}</option>`)
          .join('');
        citySelect.disabled = !selectedProvince;
        if (loadBranches) await renderBranches();
      };

      const renderBranches = async () => {
        const selectedCityId = citySelect.value;
        const available = branches.filter(branch => !selectedCityId || branch.city_id === selectedCityId);
        const branchField = document.getElementById('modal-branch-field');

        if (selectedCityId && available.length === 1) {
          const branch = available[0];
          branchSelect.innerHTML = `<option value="${branch.name}" data-branch-id="${branch.id}" selected>${branch.name}</option>`;
          branchSelect.disabled = false;
          if (branchField) branchField.hidden = true;
          if (this.preparingRecordEdit) return;
          await this.loadModalBranchCourses(branchSelect);
          await this.loadModalReferredInstructors(branch.id);
          await this.reloadModalSchedules(branch.id);
          return;
        }

        branchSelect.innerHTML = '<option value="">Seleccionar sucursal...</option>' + available
          .map(branch => `<option value="${branch.name}" data-branch-id="${branch.id}">${branch.name}</option>`)
          .join('');
        branchSelect.disabled = !selectedCityId || available.length === 0;
        if (branchField) branchField.hidden = !selectedCityId || available.length < 2;
        if (this.preparingRecordEdit) return;
        await this.loadModalBranchCourses(branchSelect);
        await this.loadModalReferredInstructors(null);
        const scheduleHost = document.getElementById('student-schedule-calendar');
        if (scheduleHost && selectedCityId) {
          scheduleHost.innerHTML = available.length
            ? '<div class="student-empty">Selecciona una sucursal para consultar sus horarios.</div>'
            : '<div class="student-empty">Este cantón no tiene sucursales disponibles.</div>';
        }
      };

      this.renderModalCities = renderCities;
      this.renderModalBranches = renderBranches;

      provinceSelect.innerHTML = '<option value="">Seleccionar provincia...</option>' + provinces
        .map(province => `<option value="${province}">${province}</option>`)
        .join('');
      provinceSelect.addEventListener('change', () => renderCities());
      citySelect.addEventListener('change', () => renderBranches());
      branchSelect.addEventListener('change', async () => {
        const courseSelect = document.getElementById('modal-course-select');
        if (courseSelect) courseSelect.inert = true;
        try {
        await this.loadModalBranchCourses(branchSelect);
        const branchId = branchSelect.selectedOptions?.[0]?.dataset?.branchId;
        await this.loadModalReferredInstructors(branchId);
        if (branchId) await this.reloadModalSchedules(branchId);
        } finally {
          if (courseSelect) courseSelect.inert = false;
        }
      });

      const sessionBranchId = String(authService.getEffectiveBranchId() || '');
      const sessionBranch = branches.find(branch => String(branch.id) === sessionBranchId);
      const sessionCity = sessionBranch
        ? cities.find(city => String(city.id) === String(sessionBranch.city_id))
        : null;
      if (sessionBranch && sessionCity && provinces.includes(sessionCity.province)) {
        provinceSelect.value = sessionCity.province;
        await renderCities(false);
        citySelect.value = String(sessionCity.id);
        await renderBranches();

        const sessionBranchOption = [...branchSelect.options]
          .find(option => String(option.dataset.branchId || '') === sessionBranchId);
        if (sessionBranchOption && branchSelect.selectedOptions?.[0] !== sessionBranchOption) {
          sessionBranchOption.selected = true;
          await this.loadModalBranchCourses(branchSelect);
          await this.loadModalReferredInstructors(sessionBranchId);
          await this.reloadModalSchedules(sessionBranchId);
        }
        this.showSessionBranchSummary(sessionBranch);
      } else {
        await renderCities();
      }
    } catch (error) {
      provinceSelect.innerHTML = '<option value="">No se pudieron cargar las provincias</option>';
      citySelect.innerHTML = '<option value="">No se pudieron cargar las ciudades</option>';
      branchSelect.innerHTML = '<option value="">No se pudieron cargar las sucursales</option>';
      console.error('Error al cargar ubicaciones:', error);
    }
  }

  showSessionBranchSummary(branch) {
    const summary = document.getElementById('registration-session-branch');
    const name = document.getElementById('registration-session-branch-name');
    const locationRow = document.getElementById('registration-location-row');
    const branchRow = document.getElementById('registration-branch-row');
    const changeButton = document.getElementById('change-registration-branch');
    if (!summary || !branch) return;
    if (name) name.textContent = branch.name || authService.getCurrentUser()?.branch || 'Sucursal actual';
    summary.hidden = false;
    if (locationRow) locationRow.hidden = true;
    if (branchRow) branchRow.hidden = true;
    if (changeButton && !changeButton.dataset.listenerAttached) {
      changeButton.hidden = authService.getCurrentUser()?.role === 'instructor' && authService.can('STUDENT_CREATE');
      changeButton.addEventListener('click', () => {
        summary.hidden = true;
        if (locationRow) locationRow.hidden = false;
        if (branchRow) branchRow.hidden = false;
        document.getElementById('modal-province-select')?.focus();
      });
      changeButton.dataset.listenerAttached = 'true';
    }
  }

  async loadModalBranchCourses(branchSelect) {
    const courseSelect = document.getElementById('modal-course-select');
    if (!courseSelect) return;
    const branchId = branchSelect?.selectedOptions?.[0]?.dataset?.branchId;
    const branch = this.modalLocationCatalog?.branches?.find(item => String(item.id) === String(branchId));
    this.modalNormalOnly = branch?.code === 'SP_MC';
    if (this.modalNormalOnly) {
      const modality = document.getElementById('selected-enrollment-modality');
      if (modality) modality.value = 'normal';
    }
    const renewalOption = document.querySelector('#student-modal-form [name="registrationMode"][value="license-renewal"]');
    const renewalAllowed = branch?.code !== 'SP_MC';
    if (renewalOption) {
      renewalOption.disabled = !renewalAllowed;
      renewalOption.closest('label').hidden = !renewalAllowed;
      if (!renewalAllowed && renewalOption.checked) {
        const regular = document.querySelector('#student-modal-form [name="registrationMode"][value="regular"]');
        if (regular) regular.checked = true;
        await this.setRegistrationMode('regular');
      }
    }
    const branchSummaryName = document.getElementById('registration-session-branch-name');
    if (branch && branchSummaryName) branchSummaryName.textContent = branch.name;
    this.modalPickupEnabled = branch?.pickup_enabled !== false;
    const pickup = document.getElementById('student-pickup-branch');
    const pickupField = document.getElementById('student-pickup-branch-field');
    if (pickupField) pickupField.hidden = !this.modalPickupEnabled;
    if (pickup) {
      pickup.disabled = !this.modalPickupEnabled;
      pickup.required = this.modalPickupEnabled;
      if (!this.modalPickupEnabled) pickup.value = '';
    }
    if (!branchId) { courseSelect.innerHTML='<option value="">Seleccione primero una sucursal...</option>'; courseSelect.disabled=true; return; }
    try {
      const response = await ApiService.getBranchCourses(branchId);
      const montecristi = branch?.code === 'SP_MC';
      const courses = (response.data || []).filter(course =>
        !montecristi || this.getCourseCatalogType(course) === 'carro');
      const courseOptions = courses.map(course => {
        const courseType = this.getCourseCatalogType(course);
        const isTypeF = courseType === 'tipo-f';
        return `<option value="${escapeHtml(course.id)}" data-price="${Number(course.price || 0)}" data-course-type="${isTypeF ? 'carro' : courseType}" data-catalog-type="${courseType}" data-course-name="${escapeHtml(course.name)}">${escapeHtml(course.name)}</option>`;
      }).join('');
      const typeFOption = montecristi || courses.some(course => /tipo f/i.test(course.name))
        ? ''
        : '<option value="tipo-f" data-price="0" data-course-type="tipo-f" disabled>Tipo F</option>';
      courseSelect.innerHTML = '<option value="">Seleccionar curso...</option>' + courseOptions + typeFOption;
      if (montecristi && courses.length) courseSelect.value = courses[0].id;
      courseSelect.disabled = false;
      this.updateRegistrationPaymentSummary();
      this.updateDisabilityCertificateRequirement();
    } catch (error) { courseSelect.innerHTML='<option value="">No se pudieron cargar los cursos</option>'; courseSelect.disabled=true; }
  }

  async loadModalReferredInstructors(branchId) {
    const select = document.getElementById('preferred-instructor-select');
    if (!select) return;
    this.modalBranchInstructors = [];
    this.showCantonReferralInstructors = false;
    select.innerHTML = '<option value="">Asignación automática</option>';
    select.disabled = true;
    if (!branchId) return;
    try {
      this.modalBranchInstructors = await StudentService.getInstructors(branchId);
      this.renderModalReferredInstructorOptions();
    } catch (error) {
      console.error('No se pudieron cargar los instructores referidos:', error);
    }
  }

  renderModalReferredInstructorOptions() {
    const select = document.getElementById('preferred-instructor-select');
    const toggle = document.getElementById('toggle-canton-instructors');
    const courseSelect = document.getElementById('modal-course-select');
    if (!select) return;
    const selectedCourseId = courseSelect?.value || '';
    const compatible = selectedCourseId
      ? (this.modalBranchInstructors || []).filter(instructor =>
          (instructor.courses || []).some(course => String(course.id) === String(selectedCourseId)))
      : [];
    const externalSelector = document.getElementById('external-instructor-selector');
    const branchName = document.getElementById('modal-branch-select')?.selectedOptions?.[0]?.textContent?.trim() || '';
    if (externalSelector) {
      externalSelector.hidden = true;
      externalSelector.innerHTML = '';
    }
    const priority = compatible.filter(instructor => instructor.priority_branch);
    const cantonSupport = compatible.filter(instructor => !instructor.priority_branch);
    const reservedInstructorId = this.activatingReservation?.instructor_id || null;
    const reservedInstructor = compatible.find(instructor => String(instructor.id) === String(reservedInstructorId));
    const visible = [...new Map((this.showCantonReferralInstructors
      ? [...priority, ...cantonSupport]
      : [...priority, ...(reservedInstructor ? [reservedInstructor] : [])])
      .map(instructor => [String(instructor.id), instructor])).values()];
    select.innerHTML = '<option value="">Asignación automática</option>'
      + visible.map(instructor => `<option value="${instructor.id}">${escapeHtml(instructor.name || '')}${instructor.priority_branch ? '' : ` · ${escapeHtml(instructor.home_branch || 'Apoyo del cantón')}`}</option>`).join('');
    select.disabled = !selectedCourseId || visible.length === 0;
    if (toggle) {
      toggle.hidden = !selectedCourseId || cantonSupport.length === 0;
      toggle.textContent = this.showCantonReferralInstructors ? 'Mostrar solo prioritarios' : 'Ver otros instructores del cantón';
    }
  }

  openStudentModal() {
    const modal = document.getElementById('student-modal-overlay');
    if (!modal) return;
    const form = document.getElementById('student-modal-form');
    if (form) form.dataset.theoryConfirmationAccepted = 'false';
    this.syncRegistrationSchedulePendingControl();
    this.setRegistrationSchedulePendingMode();
    this.restoreSubmitButton(document.getElementById('student-modal-submit'));
    
    // Limpiar el estado anterior del overlay
    document.querySelectorAll('.modal-overlay.active, .branch-modal-backdrop').forEach(el => {
      if (el !== modal) {
        if (el.classList.contains('branch-modal-backdrop')) el.remove();
        else {
          el.classList.remove('active');
          el.style.display = 'none';
        }
      }
    });
    
    // El contenido principal puede recortar elementos fijos (por la barra lateral).
    // Mientras está abierto, usamos body como portal para que el modal se adapte
    // al viewport completo y no al ancho del módulo de estudiantes.
    if (modal.parentElement !== document.body) {
      this.studentModalOrigin = {
        parent: modal.parentElement,
        nextSibling: modal.nextSibling
      };
      document.body.appendChild(modal);
    }
    if (!this.activatingReservation) this.temporaryReservationMode = false;
    this.restoreStudentModalScheduleContext();
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    modal.style.display = '';
    document.body.style.overflow = 'hidden';
    this.goToModalStep(1);
    if (!this.activatingReservation && !this.recordEditContext) this.restoreSessionModalBranch().catch(error => console.error('No se pudo restaurar la sucursal del registro:', error));
    this.syncScheduleOptions();
    modal.querySelector('[name="province"]')?.focus();
  }

  async restoreSessionModalBranch() {
    const form = document.getElementById('student-modal-form');
    const catalog = this.modalLocationCatalog;
    if (!form || !catalog || this.studentModalScheduleContext || this.activatingReservation) return;
    const sessionBranchId = String(authService.getEffectiveBranchId() || '');
    const sessionBranch = catalog.branches.find(branch => String(branch.id) === sessionBranchId);
    const sessionCity = sessionBranch
      ? catalog.cities.find(city => String(city.id) === String(sessionBranch.city_id))
      : null;
    if (!sessionBranch || !sessionCity || !this.renderModalCities || !this.renderModalBranches) return;

    const provinceSelect = form.querySelector('[name="province"]');
    const citySelect = form.querySelector('[name="city_id"]');
    const branchSelect = form.querySelector('[name="branch"]');
    provinceSelect.value = sessionCity.province;
    await this.renderModalCities();
    citySelect.value = String(sessionCity.id);
    await this.renderModalBranches();
    const branchOption = [...branchSelect.options].find(option => String(option.dataset.branchId || '') === sessionBranchId);
    if (branchOption) {
      branchOption.selected = true;
      await this.loadModalBranchCourses(branchSelect);
      await this.loadModalReferredInstructors(sessionBranchId);
      await this.reloadModalSchedules(sessionBranchId);
    }
    this.showSessionBranchSummary(sessionBranch);
  }

  captureStudentModalScheduleContext() {
    const form = document.getElementById('student-modal-form');
    const branch = form?.querySelector('[name="branch"]');
    const course = form?.querySelector('[name="course_id"]');
    const instructor = form?.querySelector('[name="preferredInstructorId"]');
    return {
      province: form?.querySelector('[name="province"]')?.value || '',
      cityId: form?.querySelector('[name="city_id"]')?.value || '',
      branchId: branch?.selectedOptions?.[0]?.dataset?.branchId || authService.getEffectiveBranchId() || '',
      branchValue: branch?.value || '',
      courseId: course?.value || '',
      instructorId: instructor?.value || this.scheduleInstructorFilterId || '',
      modality: document.getElementById('selected-enrollment-modality')?.value || 'normal',
    };
  }

  restoreStudentModalScheduleContext() {
    const context = this.studentModalScheduleContext;
    const form = document.getElementById('student-modal-form');
    if (!context || !form) return;
    const setValueWhenPresent = (control, value, matcher = option => option.value === String(value || '')) => {
      if (!control || !value) return;
      const option = [...control.options].find(matcher);
      if (option) control.value = option.value;
    };
    setValueWhenPresent(form.querySelector('[name="province"]'), context.province);
    setValueWhenPresent(form.querySelector('[name="city_id"]'), context.cityId);
    setValueWhenPresent(
      form.querySelector('[name="branch"]'),
      context.branchValue,
      option => String(option.dataset.branchId || '') === String(context.branchId || '')
        || option.value === String(context.branchValue || ''),
    );
    setValueWhenPresent(form.querySelector('[name="course_id"]'), context.courseId);
    setValueWhenPresent(form.querySelector('[name="preferredInstructorId"]'), context.instructorId);
    const modality = document.getElementById('selected-enrollment-modality');
    if (modality) modality.value = context.modality || 'normal';
    document.querySelectorAll('#student-schedule-calendar .enrollment-modality-button[data-modality]').forEach(item => {
      const selected = item.dataset.modality === (context.modality || 'normal');
      item.classList.toggle('active', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
    this.scheduleInstructorFilterId = context.instructorId || null;
  }

  async openStudentRecordEdit(studentId) {
    const form = document.getElementById('student-modal-form');
    if (!form) return;
    this.editStudentId = studentId;
    try {
      const result = await ApiService.getStudentEditContext(studentId);
      if (!result.success) throw new Error(result.error || 'No se pudo abrir el expediente');
      const context = result.data;
      this.recordEditContext = context;
      form.reset();
      await this.setRegistrationMode('regular');
      this.openStudentModal();
      document.getElementById('student-modal-title').textContent = `${context.student.status === 'inhabilitado' ? 'Habilitar estudiante' : 'Editar estudiante'}: ${context.student.first_name} ${context.student.last_name}`;
      document.getElementById('student-modal-submit').textContent = 'Revisar cambios';
      form.querySelector('[data-edit-pending-classes]')?.remove();
      if (authService.can('SCHEDULE_CHANGE') && context.assignments?.length) {
        const pendingButton=document.createElement('button');
        pendingButton.type='button';pendingButton.className='btn btn-secondary';pendingButton.dataset.editPendingClasses='true';
        pendingButton.textContent='Cambiar horario o instructor de clases pendientes';
        pendingButton.onclick=()=>{window.history.pushState(null,null,`/student-profile/${encodeURIComponent(studentId)}?changeSchedule=1`);window.dispatchEvent(new PopStateEvent('popstate'));};
        form.querySelector('.student-modal-step[data-step="1"]')?.prepend(pendingButton);
      }
      document.getElementById('temporary-reservation-toggle')?.remove();
      form.querySelectorAll('.student-registration-types input').forEach(input => { input.disabled = true; });

      const student = context.student;
      const values = {
        firstName: student.first_name, lastName: student.last_name, cedula: student.identification,
        birthDate: String(student.birth_date || '').slice(0, 10), email: student.email,
        phone: student.phone, address: student.address, bloodType: student.blood_type, nationality: student.nationality,
        pickupBranchId: student.pickup_branch_id, disabilityPercentage: student.disability_percentage,
        referredByUserId: student.referred_by_user_id, discountBenefit: student.discount_benefit,
        comboSize: student.combo_size || 2,
      };
      Object.entries(values).forEach(([name, value]) => {
        const input = form.querySelector(`[name="${name}"]`);
        if (input && value != null) input.value = value;
      });
      if (student.referred_by_user_id) {
        this.referralStaffResults = context.referrers || [];
        this.selectReferralStaff(student.referred_by_user_id);
        if (form.elements.discountBenefit) form.elements.discountBenefit.value = student.discount_benefit || '';
      }
      const pickup = form.elements.pickupBranchId;
      if (pickup && student.pickup_branch_id && ![...pickup.options].some(option => option.value === student.pickup_branch_id)) {
        const currentPickup = context.branches?.find(item => item.id === student.pickup_branch_id);
        pickup.add(new Option(currentPickup?.name || 'Sucursal de recogida actual', student.pickup_branch_id));
        pickup.value = student.pickup_branch_id;
      }
      form.querySelectorAll('.registration-observations-field [name="notes"]').forEach(input => {
        input.value = student.notes || '';
      });
      const city = context.cities.find(item => String(item.id) === String(student.city_id));
      this.preparingRecordEdit = true;
      if (city) {
        form.elements.province.value = city.province;
        await this.renderModalCities?.(false);
        form.elements.city_id.value = city.id;
        await this.renderModalBranches?.();
      }
      this.preparingRecordEdit = false;
      const branch = form.elements.branch;
      const branchOption = [...branch.options].find(option => option.dataset.branchId === student.branch_id);
      if (branchOption) branchOption.selected = true;
      else throw new Error('La sucursal del estudiante no esta disponible para editar');
      await this.loadModalBranchCourses(branch);
      await this.loadModalReferredInstructors(student.branch_id);
      const enrollment = context.enrollments[0];
      if (enrollment) {
        const course = form.elements.course_id;
        if (![...course.options].some(option => option.value === enrollment.course_id)) {
          course.add(new Option(enrollment.course_name || 'Curso actual', enrollment.course_id));
        }
        course.value = enrollment.course_id;
        this.renderModalReferredInstructorOptions();
        const instructorId = context.assignments[0]?.instructorId || context.exam?.instructor_id;
        if (instructorId) {
          const instructor = form.elements.preferredInstructorId;
          if (![...instructor.options].some(option => option.value === instructorId)) {
            instructor.add(new Option(context.instructors.find(item => item.id === instructorId)?.name || 'Instructor actual', instructorId));
          }
          instructor.disabled = false;
          instructor.value = instructorId;
          this.scheduleInstructorFilterId = instructorId;
        }
        const modality = context.assignments[0]?.modality || 'normal';
        document.getElementById('selected-enrollment-modality').value = modality;
        await this.reloadModalSchedules(student.branch_id, instructorId || null, null, {
          practicalCycleId: context.assignments[0]?.cycleId || null,
        });
        document.getElementById('selected-enrollment-modality').value = modality;
        this.syncScheduleOptions();
        if (student.status !== 'inhabilitado') this.restoreRecordEditSchedule();
        const theory = enrollment.theory_modality === 'presencial_intensivo'
          ? String(enrollment.theory_start_time || '').startsWith('13') ? 'presencial_intensivo_13' : 'presencial_intensivo_08'
          : enrollment.theory_modality || 'por_confirmar';
        const theoryInput = form.querySelector(`[name="theorySchedule"][value="${theory}"]`);
        if (theoryInput) {
          theoryInput.disabled = false;
          theoryInput.checked = true;
          theoryInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else {
        form.querySelector('.schedule-workflow').hidden = true;
        this.goToModalStep(2);
      }
      const status = document.getElementById('registration-documents-status');
      if (status) status.textContent = context.documents.filter(item => item.hasFile).map(item => item.name).join(', ') || 'Sin documentos cargados';
      const bachillerDocument = context.documents.find(item => item.type === 'certificado_bachiller');
      const bachillerFromCedula = /cedula indica bachiller/i.test(bachillerDocument?.observations || '');
      const bachillerToggle = form.elements.cedulaIndicatesBachiller;
      if (bachillerToggle) {
        bachillerToggle.checked = bachillerFromCedula;
        bachillerToggle.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (!context.canDocuments) {
        form.querySelectorAll('.student-modal-step[data-step="3"] input[type="file"], [name="cedulaIndicatesBachiller"]')
          .forEach(input => { input.disabled = true; });
      }
      const collect = form.elements.collectPayment;
      if (collect) { collect.checked = false; collect.dispatchEvent(new Event('change', { bubbles: true })); }
      if (context.canFinance && collect) {
        const method = form.elements.paymentMethod;
        const referenceGroup = form.elements.paymentReference?.closest('.form-group');
        referenceGroup?.insertAdjacentHTML('afterend', `<div class="form-row" id="record-edit-payment-details">
          <div class="form-group" data-card-batch hidden><label class="form-label">Lote de tarjeta</label>
            <input class="form-input" name="paymentCardBatch"></div>
          <div class="form-group" data-transfer-date hidden><label class="form-label">Fecha de transferencia</label>
            <input class="form-input" type="date" name="paymentTransferDate" value="${new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil' }).format(new Date())}"></div>
        </div>`);
        const syncMethod = () => {
          const details = document.getElementById('record-edit-payment-details');
          details.querySelector('[data-card-batch]').hidden = method.value !== 'tarjeta';
          details.querySelector('[data-transfer-date]').hidden = method.value !== 'transferencia';
        };
        method?.addEventListener('change', syncMethod);
        syncMethod();
      }
      if (context.payment) {
        const discount = form.elements.discountAmount;
        if (discount) discount.value = Math.max(0, Number(context.payment.total) - Number(context.payment.final_amount)).toFixed(2);
        const summary = document.getElementById('payment-registration-summary');
        if (summary) summary.textContent = `Importe: $${Number(context.payment.final_amount).toFixed(2)} | Pagado: $${(Number(context.payment.final_amount) - Number(context.payment.balance)).toFixed(2)} | Saldo: $${Number(context.payment.balance).toFixed(2)}`;
      }
      if (!context.canFinance && form.elements.discountAmount) form.elements.discountAmount.disabled = true;
      if (!context.canSchedule && form.elements.course_id) form.elements.course_id.disabled = true;
      const editSection = new URLSearchParams(window.location.search).get('editSection');
      if (editSection === 'datos') this.goToModalStep(2);
      else if (editSection === 'horario') this.goToModalStep(1);
      if (editSection !== 'horario') form.querySelector('[name="firstName"]')?.focus();
    } catch (error) {
      this.preparingRecordEdit = false;
      if (!document.getElementById('student-modal-overlay')?.classList.contains('active')) this.openStudentModal();
      document.getElementById('student-modal-submit').disabled = true;
      this.showModalAlert('error', error.message || 'No se pudo cargar el expediente');
    }
  }

  restoreRecordEditSchedule() {
    const context = this.recordEditContext;
    const assignments = context?.assignments || [];
    if (!assignments.length) return;
    const first = assignments[0];
    const selections = assignments.map(item => ({
      id: `cycle:${item.cycleId}`, cycleId: item.cycleId, date: item.date,
      time: item.time, modality: item.modality,
    }));
    const form = document.getElementById('student-modal-form');
    const calendarCells = [...document.querySelectorAll('#student-schedule-calendar .schedule-option')];
    const matches = calendarCells.filter(cell => {
      try {
        const payload = JSON.parse(cell.dataset.schedule || '{}');
        return selections.some(item => item.cycleId === payload.cycleId && item.date === payload.date
          && item.time.replace(/\s/g, '') === String(payload.time || '').replace(/\s/g, ''));
      } catch (_) { return false; }
    });
    if (matches.length) {
      const calendar = matches[0].closest('.enrollment-calendar');
      const cycleSet = calendar?.closest('.enrollment-cycle-set');
      if (cycleSet) {
        cycleSet.dataset.activeCycleIndex = calendar.dataset.cycleIndex || '0';
        cycleSet.querySelectorAll(':scope > .enrollment-calendar').forEach(item => {
          item.style.display = item === calendar ? 'block' : 'none';
        });
      }
      matches.forEach(cell => {
        cell.disabled = false;
        cell.classList.remove('disabled');
        cell.classList.add('selected', 'record-edit-current-slot');
        cell.setAttribute('aria-pressed', 'true');
        cell.querySelector('.schedule-option-status').textContent = 'Horario actual';
        cell.querySelector('.schedule-option-capacity').textContent = 'Seleccionado';
        cell.setAttribute('aria-disabled', 'false');
        cell.setAttribute('aria-hidden', 'false');
      });
      calendar.dataset.rotationEnabled = String(new Set(selections.map(item => item.time)).size > 1);
      calendar.querySelectorAll('.schedule-rotation-toggle').forEach(toggle => {
        toggle.classList.toggle('active', calendar.dataset.rotationEnabled === 'true');
        toggle.setAttribute('aria-pressed', calendar.dataset.rotationEnabled);
      });
      this.syncRotationState(calendar);
      matches.forEach(cell => {
        cell.querySelector('.schedule-option-capacity').textContent = 'Seleccionado';
      });
      this.updateCalendarWindow(calendar);
      this.updateScheduleSelectionSummary(selections);
    }
    form.elements.scheduleId.value = `cycle:${first.cycleId}`;
    form.elements.schedulePlan.value = JSON.stringify({
      selections, rotation: new Set(selections.map(item => item.time)).size > 1,
      preferredInstructorId: first.instructorId, practicalMode: 'classes',
    });
    const summary = document.getElementById('schedule-selection-summary');
    if (summary && !matches.length) {
      summary.classList.remove('is-empty');
      summary.querySelector('strong').textContent = assignments.map(item => `${item.date} ${item.time}`).join(' | ');
    }
  }

  async openReservationActivation(reservation) {
    const form = document.getElementById('student-modal-form');
    if (!form) return;
    form.reset();
    this.activatingReservation = reservation;
    await this.setRegistrationMode('regular');
    const draft=reservation.draft_data||{};
    const parts = String(reservation.name || '').trim().split(/\s+/);
    const splitAt = Math.max(Math.ceil(parts.length / 2), 1);
    const values = {
      firstName: draft.firstName || parts.slice(0, splitAt).join(' '),
      lastName: draft.lastName || parts.slice(splitAt).join(' '),
      cedula: reservation.identification || '',
      phone: draft.phone||reservation.phone||'',birthDate:draft.birthDate||'',email:draft.email||'',address:draft.address||'',bloodType:draft.bloodType||'',nationality:draft.nationality||'',pickupBranchId:draft.pickupBranchId||authService.getEffectiveBranchId()||'',
    };
    Object.entries(values).forEach(([name, value]) => {
      const input = form.elements[name];
      if (input) input.value = value;
    });
    const title = document.getElementById('student-modal-title');
    if (title) title.textContent = 'Activar cupo reservado';
    this.openStudentModal();

    const province = form.elements.province;
    if (province && reservation.province) {
      province.value = reservation.province;
      await this.renderModalCities?.();
    }
    const city = form.elements.city_id;
    if (city && reservation.city_id) {
      city.value = reservation.city_id;
      await this.renderModalBranches?.();
    }
    const branch = form.elements.branch;
    if (branch) {
      const option = [...branch.options].find(item => item.dataset.branchId === reservation.branch_id);
      if (option) branch.value = option.value;
      await this.loadModalBranchCourses(branch);
      await this.loadModalReferredInstructors(reservation.branch_id);
    }
    const course = form.elements.course_id;
    if (course && reservation.course_id) {
      course.value = reservation.course_id;
      this.renderModalReferredInstructorOptions();
    }
    const instructor = form.elements.preferredInstructorId;
    const reservedPlan = draft.schedulePlan || {};
    const reservedDate = String(reservedPlan.selections?.[0]?.date || reservation.start_date || '').slice(0, 10);
    const weekend = [0, 6].includes(new Date(`${reservedDate}T12:00:00`).getDay());
    const modality = reservation.modality || reservedPlan.selections?.[0]?.modality || (weekend ? 'intensivo' : 'normal');
    const modalityInput = document.getElementById('selected-enrollment-modality');
    if (modalityInput) modalityInput.value = modality;
    if (instructor && reservation.instructor_id) {
      if (![...instructor.options].some(item => item.value === reservation.instructor_id)) {
        instructor.add(new Option(reservation.instructor_name || 'Instructor de la reserva', reservation.instructor_id));
      }
      instructor.value = reservation.instructor_id;
      this.scheduleInstructorFilterId = reservation.instructor_id;
      this.scheduleInstructorExplicit = true;
      await this.reloadModalSchedules(reservation.branch_id, reservation.instructor_id, null, {
        reservationId: reservation.id,
        practicalCycleId: reservation.cycle_id,
      });
    }
    const refreshedModality = document.getElementById('selected-enrollment-modality');
    if (refreshedModality) refreshedModality.value = modality;
    document.querySelectorAll('#student-schedule-calendar [data-modality].enrollment-modality-button').forEach(button => {
      const selected = button.dataset.modality === modality;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    this.syncScheduleOptions();
    this.selectReservedSchedule(reservation);
    if(draft.theorySchedule){const theory=form.querySelector(`[name="theorySchedule"][value="${draft.theorySchedule}"]`);if(theory)theory.checked=true;}
  }

  selectReservedSchedule(reservation) {
    const normalizeTime = value => {
      const times = String(value || '').match(/\d{1,2}:\d{2}(?::\d{2})?/g) || [];
      return times.map(time => time.split(':').slice(0, 2).map(part => part.padStart(2, '0')).join(':')).join('-');
    };
    const reservationStart = reservation.start_time || reservation.reserved_start_time || '';
    const reservationEnd = reservation.end_time || reservation.reserved_end_time || '';
    const expectedTime = normalizeTime(`${reservationStart} - ${reservationEnd}`);
    const reservedSelections=reservation.draft_data?.schedulePlan?.selections||[];
    document.querySelectorAll('.schedule-option.selected, .schedule-option.reservation-activation-slot').forEach(cell => {
      cell.classList.remove('selected', 'reservation-activation-slot');
    });
    const cells = [...document.querySelectorAll('#student-schedule-calendar .schedule-option')].filter(cell => {
      let payload = {};
      try { payload = JSON.parse(cell.dataset.schedule || '{}'); } catch (error) { /* dato inválido */ }
      if(String(payload.cycleId||'')!==String(reservation.cycle_id))return false;
      const cellTime = normalizeTime(cell.dataset.time || payload.time);
      if(reservedSelections.length)return reservedSelections.some(selection=>String(selection.date).slice(0,10)===String(payload.date).slice(0,10)&&normalizeTime(selection.time)===cellTime);
      return Boolean(expectedTime) && cellTime === expectedTime;
    });
    if (!cells.length) {
      this.showModalAlert('error', 'No se pudo recuperar el horario reservado. Vuelve a abrir la reserva antes de continuar.');
      return;
    }
    const calendar = cells[0].closest('.enrollment-calendar');
    const cycleSet = calendar?.closest('.enrollment-cycle-set');
    if (cycleSet) {
      const calendars = [...cycleSet.querySelectorAll('.enrollment-calendar')];
      const reservedCycleIndex = calendars.indexOf(calendar);
      if (reservedCycleIndex >= 0) {
        cycleSet.dataset.activeCycleIndex = String(calendar.dataset.cycleIndex ?? reservedCycleIndex);
        calendars.forEach((item, index) => { item.style.display = index === reservedCycleIndex ? 'block' : 'none'; });
      }
    }
    cells.forEach(cell => {
      cell.disabled = false;
      cell.classList.remove('disabled');
      cell.classList.add('selected', 'reservation-activation-slot');
      cell.setAttribute('aria-disabled', 'false');
      cell.setAttribute('aria-hidden', 'false');
      const status = cell.querySelector?.('.schedule-option-status');
      if (status) status.textContent = 'Seleccionado';
      const capacity = cell.querySelector?.('.schedule-option-capacity');
      if (capacity) capacity.textContent = 'Horario reservado';
    });
    calendar.dataset.rotationEnabled = String(Boolean(reservation.draft_data?.schedulePlan?.rotation));
    calendar.querySelectorAll('.schedule-rotation-toggle').forEach(toggle => {
      toggle.classList.toggle('active', calendar.dataset.rotationEnabled === 'true');
      toggle.setAttribute('aria-pressed', calendar.dataset.rotationEnabled);
    });
    this.updateCalendarWindow(calendar);
    this.storeSchedulePlan(calendar);
  }

  closeStudentModal() {
    this.registrationCapture?.dispose(); this.registrationCapture = null;
    clearTimeout(this.registrationIdentityTimer);
    this.registrationIdentityRequest=(this.registrationIdentityRequest || 0)+1;
    this.registrationIdentityFound=null;
    this.registrationIdentityStudent=null;
    this.registrationIdentityFields=[];
    const modal = document.getElementById('student-modal-overlay');
    const form = document.getElementById('student-modal-form');
    const alert = document.getElementById('student-modal-alert');
    if (!modal) return;
    const editedStudentId = this.recordEditContext?.student?.id || new URLSearchParams(window.location.search).get('edit');
    const shouldReturnToStudents = ['/students/new', '/student-form'].includes(window.location.pathname);
    document.getElementById('student-record-edit-review')?.remove();
    this.recordEditContext = null;
    this.studentModalScheduleContext = null;
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    modal.style.display = 'none';
    document.body.style.overflow = '';
    this.modalScheduleRequestId = (this.modalScheduleRequestId || 0) + 1;
    const scheduleHost = document.getElementById('student-schedule-calendar');
    scheduleHost?.removeAttribute('aria-busy');
    scheduleHost?.querySelectorAll('.enrollment-calendar-grid.is-refreshing').forEach(grid => grid.classList.remove('is-refreshing'));
    document.getElementById('student-registration-result-modal')?.remove();
    document.querySelectorAll('.mobile-registration-capture-overlay').forEach(overlay => overlay.remove());
    clearTimeout(this.additionalPracticeAvailabilityTimer);
    clearTimeout(this.additionalPracticeLookupTimer);
    clearTimeout(this.additionalPracticeResolutionTimer);
    form?.reset();
    const practicePreview = document.getElementById('additional-practice-calendar-preview');
    if (practicePreview) { practicePreview.hidden = true; practicePreview.innerHTML = ''; }
    this.additionalPracticeSelections = [];
    // REGLA PROTEGIDA: cerrar el modal siempre descarta el borrador completo.
    // form.reset() no basta para opciones agregadas dinamicamente ni para el
    // estado visual/interno de los calendarios de horarios.
    form?.querySelectorAll('select').forEach(select => {
      select.selectedIndex = select.options.length ? 0 : -1;
    });
    document.querySelectorAll('#student-schedule-calendar .enrollment-calendar').forEach(calendar => {
      this.resetCalendarSelection(calendar);
      calendar.dataset.dayWindowStart = '0';
    });
    document.querySelectorAll('#student-schedule-calendar .enrollment-cycle-set').forEach(set => {
      set.dataset.activeCycleIndex = '0';
      [...set.querySelectorAll(':scope > .enrollment-calendar')].forEach((calendar, index) => {
        calendar.style.display = index === 0 ? 'block' : 'none';
      });
    });
    if (form?.elements.scheduleId) form.elements.scheduleId.value = '';
    if (form?.elements.schedulePlan) form.elements.schedulePlan.value = '';
    this.scheduleInstructorFilterId = null;
    this.scheduleInstructorExplicit = false;
    this.useInstructorFirstAvailability = false;
    this.instructorFirstAvailabilityDate = null;
    this.showCantonReferralInstructors = false;
    this.modalAllSchedules = null;
    this.modalAllSchedulesKey = null;
    this.additionalPracticeStudent = null;
    this.additionalPracticeResolved = false;
    this.resolvedAdditionalPracticeIdentification = '';
    const modality = document.getElementById('selected-enrollment-modality');
    if (modality) modality.value = 'normal';
    document.querySelectorAll('#student-schedule-calendar .enrollment-modality-button[data-modality]').forEach(item => {
      const selected = item.dataset.modality === 'normal';
      item.classList.toggle('active', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
    
    // Limpiar estado de celdas de schedule
    document.querySelectorAll('.schedule-option.selected, .schedule-option.reservation-activation-slot').forEach(cell => {
      cell.classList.remove('selected', 'reservation-activation-slot');
      cell.disabled = false;
    });
    
    this.activatingReservation = null;
    this.temporaryReservationMode = false;
    this.temporaryReservationDays = 2;
    this.setTemporaryReservationFieldsOptional(false);
    const reservationToggle = document.getElementById('temporary-reservation-toggle');
    reservationToggle?.classList.remove('active');
    if (reservationToggle) reservationToggle.textContent = 'Reservar este cupo';
    this.syncRegistrationSchedulePendingControl();
    this.setRegistrationSchedulePendingMode();
    this.restoreSubmitButton(document.getElementById('student-modal-submit'));
    const title = document.getElementById('student-modal-title');
    if (title) title.textContent = 'Nuevo Estudiante';
    this.clearReferralStaff();
    form?.querySelectorAll('[name="firstName"],[name="lastName"],[name="cedula"],[name="birthDate"],[name="email"],[name="phone"],[name="address"]').forEach(input => { input.readOnly = false; });
    this.toggleAdditionalPracticeMode(false);
    document.querySelectorAll('.student-registration-type').forEach(card => {
      card.classList.toggle('is-selected', card.querySelector('input')?.value === 'regular');
    });
    document.querySelectorAll('.renewal-hidden').forEach(element => { element.hidden = false; });
    document.querySelectorAll('.renewal-observations-field').forEach(element => { element.hidden = true; });
    document.querySelector('.student-modal-steps')?.classList.remove('renewal-mode');
    const advancedFields = document.getElementById('advanced-practical-start-fields');
    if (advancedFields) advancedFields.hidden = true;
    const paymentFields = document.getElementById('student-payment-fields');
    if (paymentFields) paymentFields.style.display = 'none';
    const mobileCaptureButton = document.getElementById('mobile-registration-package-capture');
    if (mobileCaptureButton) mobileCaptureButton.textContent = 'Capturar documentos desde teléfono';
    const additionalCaptureButton = document.getElementById('mobile-additional-practice-capture');
    if (additionalCaptureButton) additionalCaptureButton.textContent = 'Capturar desde teléfono';
    form?.querySelectorAll('.registration-document-saved-status').forEach(status => { status.textContent = ''; });
    form?.querySelectorAll('[data-file-name]').forEach(label => { label.textContent = 'Ningún archivo seleccionado'; });
    this.updateScheduleSelectionSummary([]);
    form?.querySelectorAll('.form-error').forEach(el => el.textContent = '');
    this.goToModalStep(1);
    if (alert) {
      alert.style.display = 'none';
      alert.innerHTML = '';
    }
    if (this.studentModalOrigin?.parent?.isConnected) {
      const { parent, nextSibling } = this.studentModalOrigin;
      parent.insertBefore(modal, nextSibling?.parentElement === parent ? nextSibling : null);
      this.studentModalOrigin = null;
    }
    if (shouldReturnToStudents) {
      window.history.pushState(null, null, editedStudentId ? `/student-profile/${encodeURIComponent(editedStudentId)}` : '/students');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }

  scheduleReferralStaffSearch(value, delay = 250) {
    clearTimeout(this.referralStaffSearchTimer);
    const query = String(value || '').trim();
    const results = document.getElementById('student-referrer-results');
    if (query.length < 2) {
      this.referralStaffResults = [];
      if (results) {
        results.hidden = true;
        results.innerHTML = '';
      }
      return;
    }
    if (results) {
      results.hidden = false;
      results.innerHTML = '<div class="staff-referral-empty">Buscando...</div>';
    }
    this.referralStaffSearchTimer = setTimeout(async () => {
      const staff = await StudentService.searchReferralStaff(query);
      const currentValue = document.getElementById('student-referrer-search')?.value.trim();
      if (currentValue !== query) return;
      const normalizedQuery = query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const registrationMode = document.querySelector('[name="registrationMode"]:checked')?.value || 'regular';
      const benefitReferrals = registrationMode === 'regular'
        ? [
            { id: 'benefit:SPONSORSHIP_PRIZE', name: 'Premios por auspicio', role_name: 'Inscripcion sin costo', branch_name: 'Moto $0 - Carro $0', discount_benefit: 'SPONSORSHIP_PRIZE' },
            { id: 'benefit:POLICE', name: 'Policía', role_name: 'Precio especial', branch_name: 'Moto $110 · Carro $170', discount_benefit: 'POLICE' },
            { id: 'benefit:UNIVERSITY_STUDENT', name: 'Estudiante universitario', role_name: 'Precio especial', branch_name: 'Moto $117 · Carro $180', discount_benefit: 'UNIVERSITY_STUDENT' },
            { id: 'benefit:BLACK_FRIDAY', name: 'Promo Black Friday', role_name: '27 al 30 de noviembre de 2026', branch_name: 'Moto $99.99 · Carro $154.99', discount_benefit: 'BLACK_FRIDAY' },
            { id: 'benefit:HALLOWEEN', name: 'Promo Halloween', role_name: '28 al 31 de octubre de 2026', branch_name: 'Moto $114.99 · Carro $164.99', discount_benefit: 'HALLOWEEN' },
            { id: 'benefit:COMBO', name: 'Combo (2 o más personas)', role_name: 'Inscripción conjunta', branch_name: 'Moto $115 · Carro $180', discount_benefit: 'COMBO' },
          ].filter(item => (item.discount_benefit !== 'HALLOWEEN' || isHalloweenPromotionActive()) && (item.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(normalizedQuery)
            || (item.discount_benefit === 'UNIVERSITY_STUDENT' && 'universidad'.includes(normalizedQuery))))
        : [];
      this.referralStaffResults = [...benefitReferrals, ...staff];
      this.renderReferralStaffResults(this.referralStaffResults);
    }, delay);
  }

  renderReferralStaffResults(staff) {
    const results = document.getElementById('student-referrer-results');
    if (!results) return;
    results.hidden = false;
    results.innerHTML = staff.length
      ? staff.map(person => `
        <button type="button" class="staff-referral-option" data-referrer-id="${escapeHtml(person.id)}" ${person.discount_benefit === 'BLACK_FRIDAY' && !isBlackFridayPromotionActive() ? 'disabled title="Disponible del 27 al 30 de noviembre de 2026"' : ''}>
          <strong>${escapeHtml(person.name)}</strong>
          <span>${escapeHtml(person.role_name || 'Personal')} · ${escapeHtml(person.branch_name || '')}</span>
          ${person.discount_benefit === 'BLACK_FRIDAY' && !isBlackFridayPromotionActive() ? '<span>Disponible del 27 al 30 de noviembre.</span>' : ''}
        </button>`).join('')
      : '<div class="staff-referral-empty">No se encontró personal con ese nombre.</div>';
  }

  selectReferralStaff(userId) {
    const person = (this.referralStaffResults || []).find(item => String(item.id) === String(userId));
    if (!person) return;
    if (person.discount_benefit === 'BLACK_FRIDAY' && !isBlackFridayPromotionActive()) {
      this.renderReferralStaffResults(this.referralStaffResults);
      return;
    }
    const idInput = document.getElementById('student-referrer-id');
    const search = document.getElementById('student-referrer-search');
    const results = document.getElementById('student-referrer-results');
    const selected = document.getElementById('student-referrer-selected');
    const benefitInput = document.getElementById('student-discount-benefit');
    if (idInput) idInput.value = person.discount_benefit ? '' : person.id;
    if (benefitInput) benefitInput.value = person.discount_benefit || '';
    if (search) {
      search.value = '';
      search.hidden = true;
    }
    if (results) results.hidden = true;
    if (selected) {
      selected.hidden = false;
      selected.innerHTML = `<div><strong>${escapeHtml(person.name)}</strong><span>${escapeHtml(person.role_name || 'Personal')} · ${escapeHtml(person.branch_name || '')}</span></div><button type="button" data-clear-referrer aria-label="Quitar referido">&times;</button>`;
    }
    this.updateRegistrationPaymentSummary();
  }

  clearReferralStaff() {
    clearTimeout(this.referralStaffSearchTimer);
    this.referralStaffResults = [];
    const idInput = document.getElementById('student-referrer-id');
    const search = document.getElementById('student-referrer-search');
    const results = document.getElementById('student-referrer-results');
    const selected = document.getElementById('student-referrer-selected');
    const benefitInput = document.getElementById('student-discount-benefit');
    if (idInput) idInput.value = '';
    if (benefitInput) benefitInput.value = '';
    if (search) {
      search.value = '';
      search.hidden = false;
    }
    if (results) {
      results.hidden = true;
      results.innerHTML = '';
    }
    if (selected) {
      selected.hidden = true;
      selected.innerHTML = '';
    }
    this.updateRegistrationPaymentSummary();
  }

  goToNextModalStep() {
    if (this.registrationCapture?.busy) { this.showModalAlert('error','Espera a que termine la captura o lectura del documento.'); return; }
    if (this.scheduleSelectionChecking) return;
    if (document.getElementById('student-modal-form')?.dataset.initializing === 'true') return;
    const currentStep = this.getCurrentModalStep();
    if (currentStep === 1 && document.querySelector('#student-modal-form [name="additionalPractice"]')?.checked) {
      const count = this.additionalPracticeSelections?.length || 0;
      if (count < 3 || count > 8 || !this.additionalPracticeCalendarInstructor) {
        this.showModalAlert('error', 'Selecciona un instructor y entre 3 y 8 días de práctica.');
        return;
      }
    }
    if (currentStep === 1 && !this.validateScheduleFirstStep()) return;
    if (currentStep === 2 && !this.validateStudentFields()) return;
    if (currentStep === 2 && !this.validateExistingStudentCourse()) return;
    const registrationMode = document.querySelector('#student-modal-form [name="registrationMode"]:checked')?.value;
    const theorySchedule = document.querySelector('#student-modal-form [name="theorySchedule"]:checked')?.value;
    const theoryAccepted = document.querySelector('#student-modal-form')?.dataset.theoryConfirmationAccepted === 'true';
    if (currentStep === 1 && registrationMode === 'regular' && theorySchedule === 'por_confirmar' && !theoryAccepted
      && !document.getElementById('registration-schedule-pending')?.checked) {
      this.showTheoryConfirmationModal(() => this.goToNextModalStep());
      return;
    }
    if (this.isScanFirstRegistration()) {
      const order = this.scanRegistrationOrder();
      const next = order[order.indexOf(currentStep) + 1];
      if (next) this.goToModalStep(next);
    } else if (currentStep < this.getStudentModalLastStep()) this.goToModalStep(currentStep + 1);
  }

  showTheoryConfirmationModal(onAccept = () => this.goToNextModalStep()) {
    document.getElementById('theory-confirmation-modal')?.remove();
    const layer = document.createElement('div');
    layer.id = 'theory-confirmation-modal';
    layer.className = 'branch-modal-backdrop student-registration-result-backdrop';
    layer.innerHTML = `
      <section class="branch-modal student-registration-result" role="dialog" aria-modal="true" aria-labelledby="theory-confirmation-title" style="max-width:480px;">
        <h2 id="theory-confirmation-title">Teor&iacute;a por confirmar</h2>
        <p>Acepto que la teor&iacute;a quede por confirmar y se defina luego con la sucursal.</p>
        <div style="display:flex;justify-content:flex-end;gap:12px;margin-top:24px;">
          <button type="button" class="btn btn-secondary" data-cancel-theory-confirmation>Cancelar</button>
          <button type="button" class="btn btn-primary" data-accept-theory-confirmation>Acepto y continuar</button>
        </div>
      </section>`;
    document.body.appendChild(layer);
    const close = () => layer.remove();
    layer.querySelector('[data-cancel-theory-confirmation]')?.addEventListener('click', close);
    layer.querySelector('[data-accept-theory-confirmation]')?.addEventListener('click', () => {
      const form = document.getElementById('student-modal-form');
      const acceptance = form?.querySelector('[name="theoryConfirmationAccepted"]');
      if (acceptance) acceptance.value = 'true';
      if (form) form.dataset.theoryConfirmationAccepted = 'true';
      close();
      onAccept();
    });
    layer.querySelector('[data-cancel-theory-confirmation]')?.focus();
  }

  validateScheduleFirstStep() {
    const form = document.getElementById('student-modal-form');
    if (this.recordEditContext && !this.recordEditContext.enrollments.length) return true;
    const mode = form?.querySelector('[name="registrationMode"]:checked')?.value || 'regular';
    if (mode === 'license-renewal') {
      this.goToModalStep(2);
      return false;
    }
    if (mode === 'additional-practice') return true;
    const required = [
      ['province', 'Selecciona una provincia.'],
      ['city_id', 'Selecciona un cantón.'],
      ['branch', 'Selecciona una sucursal.'],
      ['course_id', 'Selecciona un curso.'],
    ];
    for (const [name, message] of required) {
      const field = form?.querySelector(`[name="${name}"]`);
      if (!field?.value) {
        field?.parentElement?.querySelector('.form-error')?.replaceChildren(document.createTextNode(message));
        field?.focus();
        this.showModalAlert('error', message);
        return false;
      }
    }
    const schedulePending = Boolean(form?.elements.schedulePending?.checked)
      && !this.recordEditContext && !this.activatingReservation && !this.registrationIdentityStudent;
    if (!form?.elements.scheduleId?.value && !schedulePending) {
      const error = document.getElementById('schedule-error');
      if (error) error.textContent = 'Selecciona uno de los horarios disponibles.';
      this.showModalAlert('error', 'Selecciona uno de los horarios disponibles.');
      return false;
    }
    return true;
  }

  syncRegistrationSchedulePendingControl() {
    const form = document.getElementById('student-modal-form');
    const control = form?.querySelector('#registration-schedule-pending-control');
    const toggle = form?.querySelector('#registration-schedule-pending');
    if (!control || !toggle) return;
    control.hidden = Boolean(this.recordEditContext || this.activatingReservation || this.registrationIdentityStudent);
    if (control.hidden && toggle.checked) {
      toggle.checked = false;
      this.setRegistrationSchedulePendingMode();
    }
  }

  setRegistrationSchedulePendingMode() {
    const form = document.getElementById('student-modal-form');
    const toggle = form?.querySelector('#registration-schedule-pending');
    const pending = Boolean(toggle?.checked) && !this.recordEditContext
      && !this.activatingReservation && !this.registrationIdentityStudent;
    if (toggle && toggle.checked !== pending) toggle.checked = pending;
    form?.querySelector('.practical-schedule-panel')?.toggleAttribute('hidden', pending);
    form?.querySelector('.schedule-setup-grid')?.toggleAttribute('hidden', pending);
    form?.querySelector('#registration-instructor-search')?.closest('.form-group')?.toggleAttribute('hidden', pending);
    form?.querySelector('.schedule-workflow-card--theory')?.toggleAttribute('hidden', pending);
    const pendingNote = form?.querySelector('#registration-schedule-pending-note');
    if (pendingNote) pendingNote.hidden = !pending;
    const reservationButton = form?.querySelector('#temporary-reservation-toggle');
    if (reservationButton) reservationButton.hidden = pending;
    const summary = form?.querySelector('#schedule-selection-summary');
    if (pending) {
      form.querySelectorAll('.enrollment-calendar .schedule-option.selected').forEach(option => option.classList.remove('selected'));
      if (form.elements.scheduleId) form.elements.scheduleId.value = '';
      if (form.elements.schedulePlan) form.elements.schedulePlan.value = '';
      holdScheduleSelection([], null);
      const advanced = form.querySelector('#advanced-practical-start-enabled');
      if (advanced) advanced.checked = false;
      const advancedFields = form.querySelector('#advanced-practical-start-fields');
      if (advancedFields) advancedFields.hidden = true;
      const startDate = form.querySelector('#practical-start-date');
      if (startDate) startDate.value = '';
      const pendingTheory = form.querySelector('[name="theorySchedule"][value="por_confirmar"]');
      if (pendingTheory) {
        pendingTheory.checked = true;
        pendingTheory.closest('.enrollment-modality-button')?.classList.add('active');
      }
      if (summary) {
        summary.classList.add('is-empty');
        const title = summary.querySelector('strong');
        if (title) title.textContent = 'Horario práctico pendiente de asignar';
        const detail = summary.querySelector('.schedule-selection-instructor');
        if (detail) detail.hidden = true;
      }
      const error = form.querySelector('#schedule-error');
      if (error) error.textContent = '';
    } else if (summary) {
      summary.classList.add('is-empty');
      const title = summary.querySelector('strong');
      if (title) title.textContent = 'Aún no has elegido un horario';
      const detail = summary.querySelector('.schedule-selection-instructor');
      if (detail) detail.hidden = true;
    }
  }

  /* OCR pilot removed */
  async readCedulaAndAutofill(files = null) {
    const form = document.getElementById('student-modal-form');
    const status = document.getElementById('cedula-ocr-status');
    const button = document.getElementById('read-cedula-data');
    const selected = files || [form?.querySelector('[name="cedulaFrontFile"]')?.files?.[0], form?.querySelector('[name="cedulaBackFile"]')?.files?.[0]].filter(Boolean);
    if (!selected.length) {
      if (status) status.textContent = 'Toma o selecciona las fotos frontal y posterior. También puedes continuar sin autocompletar.';
      return;
    }
    try {
      if (button) button.disabled = true;
      if (status) status.textContent = 'Leyendo cédula... 0%';
      const data = await CedulaOcrHelper.recognize(selected, progress => { if (status) status.textContent = `Leyendo cédula... ${progress}%`; });
      this.applyCedulaSuggestions(data);
      const count = [data.identification,data.firstName,data.lastName,data.birthDate,data.bloodType].filter(Boolean).length;
      if (status) status.textContent = count ? `Se encontraron ${count} datos. Revísalos en el paso 2 antes de continuar.` : 'No se reconocieron datos con seguridad. Puedes ingresarlos manualmente.';
      if (count) this.goToModalStep(2);
    } catch (error) {
      if (status) status.textContent = error.message || 'No fue posible leer la cédula. Puedes continuar manualmente.';
    } finally { if (button) button.disabled = false; }
  }

  applyCedulaSuggestions(data = {}) {
    const form = document.getElementById('student-modal-form');
    const values = { cedula:data.identification, firstName:data.firstName, lastName:data.lastName, birthDate:data.birthDate, bloodType:data.bloodType };
    form?.querySelectorAll('.ocr-suggested').forEach(input=>{input.value='';input.classList.remove('ocr-suggested');});
    Object.entries(values).forEach(([name,value]) => { const input=form?.querySelector(`[name="${name}"]`);if(input&&value&&!input.value){input.value=value;input.classList.add('ocr-suggested');input.dispatchEvent(new Event('change',{bubbles:true}));} });
  }

  goToPreviousModalStep() {
    const currentStep = this.getCurrentModalStep();
    if (this.isScanFirstRegistration()) {
      const order = this.scanRegistrationOrder(); const previous = order[order.indexOf(currentStep) - 1];
      if (previous) this.goToModalStep(previous);
      return;
    }
    if (currentStep > 1) this.goToModalStep(currentStep - 1);
  }

  goToModalStep(step) {
    if (this.scheduleSelectionChecking) return;
    {
      const tabs = document.querySelector('#student-modal-form .student-modal-steps');
      const order = this.isScanFirstRegistration() ? this.scanRegistrationOrder() : [1, 2, 3, 4];
      order.forEach((id, index) => {
        const tab = tabs?.querySelector(`[data-step="${id}"]`);
        if (tab) { tab.textContent = `${index + 1}. ${id === 1 ? 'Horario' : id === 2 ? 'Datos' : id === 3 ? (this.isScanFirstRegistration() ? 'Escaneo' : 'Documentos') : 'Pago'}`; tabs.append(tab); }
      });
    }
    const lastStep = this.getStudentModalLastStep();
    const targetStep = Math.max(1, Math.min(this.isScanFirstRegistration() ? 4 : lastStep, step || 1));
    if (targetStep === 3) this.mountInlineRegistrationCapture();
    document.querySelectorAll('.student-modal-step').forEach(section => {
      section.classList.toggle('active', Number(section.dataset.step) === targetStep);
    });
    document.querySelectorAll('.student-modal-step-tab').forEach(tab => {
      tab.classList.toggle('active', Number(tab.dataset.step) === targetStep);
    });

    const backBtn = document.getElementById('student-modal-back');
    const nextBtn = document.getElementById('student-modal-next');
    const submitBtn = document.getElementById('student-modal-submit');
    const renewal = document.querySelector('#student-modal-form [name="registrationMode"]:checked')?.value === 'license-renewal';
    if (backBtn) backBtn.style.display = targetStep === 1 || renewal ? 'none' : 'inline-flex';
    if (nextBtn) nextBtn.style.display = targetStep === lastStep ? 'none' : 'inline-flex';
    if (submitBtn) submitBtn.style.display = targetStep === lastStep ? 'inline-flex' : 'none';
    if (submitBtn && this.temporaryReservationMode) submitBtn.textContent = 'Reservar cupo';
  }

  openTemporaryReservationDaysModal() {
    if (this.temporaryReservationMode) {
      this.toggleTemporaryReservationMode(this.temporaryReservationDays || 2);
      return;
    }
    document.getElementById('temporary-reservation-days-modal')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'temporary-reservation-days-modal';
        overlay.className = 'modal-overlay active modal-overlay-secondary';
    overlay.innerHTML = `
      <div class="modal" style="max-width:420px" role="dialog" aria-modal="true" aria-labelledby="reservation-days-title">
        <div class="modal-header"><h3 class="modal-title" id="reservation-days-title">Duraci&oacute;n de la reserva</h3><button type="button" class="modal-close" data-close-reservation-days>&times;</button></div>
        <div class="modal-body">
          <label class="form-label required" for="temporary-reservation-days">&iquest;Cu&aacute;ntos d&iacute;as deseas reservar el cupo?</label>
          <input class="form-input" id="temporary-reservation-days" type="number" min="1" max="30" step="1" value="${this.temporaryReservationDays || 2}" required>
          <small style="display:block;margin-top:.45rem;color:var(--gray-500)">Puedes elegir entre 1 y 30 d&iacute;as.</small>
          <div class="form-error" id="temporary-reservation-days-error"></div>
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-secondary" data-close-reservation-days>Cancelar</button><button type="button" class="btn btn-primary" id="confirm-temporary-reservation-days">Continuar</button></div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelectorAll('[data-close-reservation-days]').forEach(button => button.addEventListener('click', close));
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    const input = overlay.querySelector('#temporary-reservation-days');
    input?.focus();
    overlay.querySelector('#confirm-temporary-reservation-days')?.addEventListener('click', () => {
      const days = Number(input?.value);
      if (!Number.isInteger(days) || days < 1 || days > 30) {
        overlay.querySelector('#temporary-reservation-days-error').textContent = 'Ingresa una cantidad entre 1 y 30 dias.';
        return;
      }
      if (this.toggleTemporaryReservationMode(days)) close();
    });
  }

  toggleTemporaryReservationMode() {
    const days = Number(arguments[0] || 2);
    const form=document.getElementById('student-modal-form'),button=document.getElementById('temporary-reservation-toggle');
    const preferredSelect=form?.elements.preferredInstructorId;
    if(preferredSelect&&!preferredSelect.value){
      const preview=[...document.querySelectorAll('#student-schedule-calendar .schedule-instructor-preview.available:not([hidden])')]
        .find(item => item.closest('.enrollment-calendar')?.style.display !== 'none' && item.dataset.instructorId);
      const previewInstructorId=preview?.dataset.instructorId||'';
      if(previewInstructorId){
        if(![...preferredSelect.options].some(option=>option.value===previewInstructorId)){
          preferredSelect.add(new Option(preview.dataset.instructorName||'Instructor previsto',previewInstructorId));
        }
        preferredSelect.value=previewInstructorId;
        this.scheduleInstructorFilterId=previewInstructorId;
      }
    }
    if(!preferredSelect?.value){this.showModalAlert('error','No se encontró un instructor disponible para reservar el cupo.');return false;}
    if(!form?.elements.scheduleId?.value){this.showModalAlert('error','Selecciona primero un horario disponible.');return false;}
    this.temporaryReservationMode=!this.temporaryReservationMode;
    this.temporaryReservationDays=this.temporaryReservationMode?days:2;
    this.setTemporaryReservationFieldsOptional(this.temporaryReservationMode);
    button?.classList.toggle('active',this.temporaryReservationMode);
    if(button)button.textContent=this.temporaryReservationMode?`Reserva temporal activada · ${days} días`:'Reservar este cupo';
    const submit=document.getElementById('student-modal-submit');
    if(submit)submit.textContent=this.temporaryReservationMode?'Reservar cupo':(authService.can('PAYMENT_CREATE')?'Completar registro':'Registrar Estudiante');
    const alert=document.getElementById('student-modal-alert');
    if(alert){alert.className='alert alert-info';alert.innerHTML=`<div class="alert-content">${this.temporaryReservationMode?`Completa los datos. Al finalizar se reservará el cupo durante ${days} días sin crear al estudiante.`:'Se continuará con el registro normal del estudiante.'}</div>`;alert.style.display='flex';}
    return true;
  }

  setTemporaryReservationFieldsOptional(optional) {
    const form = document.getElementById('student-modal-form');
    if (!form) return;
    ['birthDate', 'bloodType'].forEach(name => {
      const input = form.querySelector(`[name="${name}"]`);
      if (input) input.required = !optional;
      input?.closest('.form-group')?.querySelector('.form-label')?.classList.toggle('required', !optional);
    });
  }

  setNormalCourseRequiredFields(required) {
    const form = document.getElementById('student-modal-form');
    if (!form) return;
    ['email', 'phone', 'address'].forEach(name => {
      const input = form.querySelector(`[name="${name}"]`);
      if (input) input.required = required;
      input?.closest('.form-group')?.querySelector('.form-label')?.classList.toggle('required', required);
    });
  }

  mountInlineRegistrationCapture() {
    const form = document.getElementById('student-modal-form');
    if (!form || !authService.can('DOCUMENT_CREATE') || this.activatingReservation
      || form.querySelector('[name="registrationMode"]:checked')?.value !== 'regular') return;
    if (form.querySelector('[data-inline-registration-capture] [data-local-scanner-dialog]')) return;
    this.registrationCapture?.dispose();
    const pane = form.querySelector('.student-modal-step[data-step="3"]');
    let host = pane.querySelector('[data-inline-registration-capture]');
    if (!host) {
      host = document.createElement('div'); host.dataset.inlineRegistrationCapture = ''; host.className = 'regular-enrollment-only'; pane.prepend(host);
      const alternatives = pane.querySelector('.registration-document-options');
      if (alternatives) {
        const details = document.createElement('details'); details.className = 'registration-capture-alternatives regular-enrollment-only';
        const summary = document.createElement('summary'); summary.textContent = 'Adjuntar un PDF o capturar desde otro teléfono';
        alternatives.before(details); details.append(summary, alternatives);
      }
    }
    // La captura integrada reemplaza los controles duplicados; conservar los
    // campos en el formulario permite guardar los PDF con el flujo existente.
    pane.querySelectorAll(':scope > .student-modal-section-title, :scope > .registration-capture-alternatives, :scope > .registration-bachiller-check, :scope > .registration-certificate-field, :scope > #registration-documents-status').forEach(element => {
      if (this.recordEditContext && (element.matches('.registration-bachiller-check') || element.id === 'registration-documents-status')) return;
      element.style.display = 'none';
    });
    const isCurrent = () => form.isConnected && authService.can('DOCUMENT_CREATE') && form.querySelector('[name="registrationMode"]:checked')?.value === 'regular';
    this.registrationCapture = openScannerDeviceDialog({ container: host, photos: true, pilot: this.isScanRegistrationPilot(),
      onPhoneCapture: () => this.openRegistrationMobileCapturePackage({ forceQr: true }),
      onCertificate: fileUrl => {
        if (!isCurrent()) return;
        form.elements.certificadoBachillerMobileFileUrl.value = fileUrl;
        if (fileUrl && form.elements.certificadoBachillerFile) form.elements.certificadoBachillerFile.value = '';
      },
      onInvalidate: () => {
        if (!form.isConnected) return;
        form.elements.registrationDocumentsMobileFileUrl.value = '';
        form.elements.registrationDocumentsMobileIncludesBloodCard.value = '';
      },
      onDocument: (fileUrl, includesBloodCard) => {
        if (!isCurrent()) return;
        form.elements.registrationDocumentsMobileFileUrl.value = fileUrl;
        form.elements.registrationDocumentsMobileIncludesBloodCard.value = String(includesBloodCard);
        form.elements.registrationDocumentsPdfFile.value = '';
        document.getElementById('registration-documents-status').textContent = this.recordEditContext ? 'PDF preparado. Se guardará al confirmar los cambios.' : 'PDF preparado. Se guardará al confirmar el registro.';
      },
      onData: values => {
        if (!isCurrent() || !this.isScanRegistrationPilot()) return;
        if (values.identification && !Validator.isValidCedula(values.identification)) { window.alert('Revisa la cédula y su dígito verificador.'); return; }
        for (const [key,value] of Object.entries(values)) {
          const input = form.elements[key === 'identification' ? 'cedula' : key];
          if (input && value) { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        document.getElementById('registration-documents-status').textContent = 'Datos reconocidos completados automáticamente en el formulario.';
      },
    });
  }

  isScanRegistrationPilot() {
    return isCedulaOcrPilotUser(authService.getCurrentUser()?.userId) && authService.can('DOCUMENT_CREATE')
      && !this.recordEditContext && !this.activatingReservation
      && document.querySelector('#student-modal-form [name="registrationMode"]:checked')?.value === 'regular';
  }

  isScanFirstRegistration() {
    return !this.recordEditContext && !this.activatingReservation
      && document.querySelector('#student-modal-form [name="registrationMode"]:checked')?.value === 'regular';
  }

  scanRegistrationOrder() { return authService.can('PAYMENT_CREATE') ? [1, 3, 2, 4] : [1, 3, 2]; }

  getStudentModalLastStep() {
    if (this.isScanFirstRegistration()) return this.scanRegistrationOrder().at(-1);
    if (document.querySelector('#student-modal-form [name="registrationMode"]:checked')?.value === 'license-renewal') return 2;
    return authService.can('PAYMENT_CREATE') ? 4 : 3;
  }

  getCurrentModalStep() {
    const activeStep = document.querySelector('.student-modal-step.active');
    return Number(activeStep?.dataset.step || 1);
  }

  getVisibleRegistrationNotes() {
    const visibleField = [...document.querySelectorAll('.registration-observations-field')]
      .find(field => !field.hidden && field.offsetParent !== null);
    return String(visibleField?.querySelector('[name="notes"]')?.value || '').trim();
  }

  syncScheduleOptions() {
    const courseSelect = document.querySelector('#student-modal-form [name="course_id"]');
    const selectedCourse = courseSelect?.selectedOptions?.[0]?.dataset?.courseType || '';
    const selectedModality = document.getElementById('selected-enrollment-modality')?.value || 'normal';
    const scheduleError = document.getElementById('schedule-error');
    let visibleCount = 0;
    document.querySelectorAll('.enrollment-calendar').forEach(calendar => {
      const cycleSet = calendar.closest('.enrollment-cycle-set');
      const activeCycleIndex = Number(cycleSet?.dataset.activeCycleIndex || 0);
      const isActiveCycle = !cycleSet || Number(calendar.dataset.cycleIndex || 0) === activeCycleIndex;
      const isCourseMatch = Boolean(selectedCourse)
        && calendar.dataset.course === selectedCourse
        && (calendar.dataset.modality || 'normal') === selectedModality
        && isActiveCycle;
      calendar.style.display = isCourseMatch ? 'block' : 'none';
      if (!isCourseMatch) this.resetCalendarSelection(calendar);
    });

    document.querySelectorAll('.schedule-option').forEach(option => {
      const calendar = option.closest('.enrollment-calendar');
      const isCourseMatch = Boolean(selectedCourse)
        && option.dataset.course === selectedCourse
        && (calendar?.dataset.modality || 'normal') === selectedModality;
      option.style.display = isCourseMatch ? 'flex' : 'none';
      if (isCourseMatch) visibleCount += 1;
    });
    if (scheduleError) {
      scheduleError.textContent = selectedCourse || visibleCount
        ? ''
        : 'Primero selecciona si el estudiante tomara carro o moto.';
    }
    const selectedCalendar = [...document.querySelectorAll('.enrollment-calendar')]
      .find(calendar => calendar.style.display !== 'none' && calendar.querySelector('.schedule-option.selected'));
    if (selectedCalendar) this.storeSchedulePlan(selectedCalendar);
    this.updateScheduleSelection();
  }

  async shiftEnrollmentCycle(button, direction) {
    const currentCalendar = button?.closest('.enrollment-calendar');
    const cycleSet = currentCalendar?.closest('.enrollment-cycle-set');
    if (!cycleSet || !Number.isFinite(direction) || this.changingEnrollmentCycle) return;
    this.changingEnrollmentCycle = true;
    try {
    const navigation = this.modalDemandNavigation;
    if (navigation && !this.recordEditContext) {
      const index = navigation.cycles.findIndex(cycle => String(cycle.id) === String(currentCalendar.dataset.cycleId));
      const next = navigation.cycles[index + direction];
      if (next) {
        await this.reloadModalSchedules(navigation.branchId, this.scheduleInstructorFilterId, null, {
          demandCycleId: next.id, demandDirection: direction,
        });
      } else if (direction > 0) {
        await this.loadNextEnrollmentCycle(button, index);
      }
      return;
    }
    const calendars = [...cycleSet.querySelectorAll(':scope > .enrollment-calendar')];
    const currentIndex = Number(cycleSet.dataset.activeCycleIndex ?? currentCalendar.dataset.cycleIndex ?? 0);
    const nextIndex = Math.max(0, Math.min(calendars.length - 1, currentIndex + direction));
    if (nextIndex === currentIndex && direction > 0 && button.dataset.loadNext === 'true') {
      await this.loadNextEnrollmentCycle(button, currentIndex);
      return;
    }
    if (nextIndex === currentIndex) return;
    calendars.forEach(calendar => this.resetCalendarSelection(calendar));
    const nextCalendar = calendars[nextIndex];
    if (!nextCalendar) return;
    const nextCycleId = nextCalendar?.dataset.cycleId;
    const nextInstructorId = this.scheduleInstructorExplicit ? this.scheduleInstructorFilterId : nextCalendar?.querySelector('.course-instructor-chip.active, .course-instructor-chip')?.dataset.courseInstructorId || null;
    if (nextInstructorId && String(nextInstructorId) !== String(this.scheduleInstructorFilterId || '')) {
      this.scheduleInstructorExplicit = false;
      const form = document.getElementById('student-modal-form');
      const branchId = form?.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId;
      const preferredSelect = document.getElementById('preferred-instructor-select');
      if (preferredSelect && [...preferredSelect.options].some(option => option.value === String(nextInstructorId))) {
        preferredSelect.value = String(nextInstructorId);
      }
      if (branchId) await this.reloadModalSchedules(branchId, nextInstructorId, null);
      const refreshedCalendar = [...document.querySelectorAll('.enrollment-calendar')]
        .find(calendar => String(calendar.dataset.cycleId || '') === String(nextCycleId || ''));
      const refreshedSet = refreshedCalendar?.closest('.enrollment-cycle-set');
      if (refreshedSet && refreshedCalendar) {
        refreshedSet.dataset.activeCycleIndex = String(refreshedCalendar.dataset.cycleIndex || 0);
      }
    } else {
      cycleSet.dataset.activeCycleIndex = String(nextIndex);
      calendars.forEach(calendar => {
        calendar.style.display = calendar === nextCalendar ? 'block' : 'none';
      });
    }
    const form = document.getElementById('student-modal-form');
    if (form?.elements.scheduleId) form.elements.scheduleId.value = '';
    if (form?.elements.schedulePlan) form.elements.schedulePlan.value = '';
    this.syncScheduleOptions();
    } finally {
      this.changingEnrollmentCycle = false;
    }
  }

  async loadNextEnrollmentCycle(button, currentIndex) {
    if (this.loadingNextEnrollmentCycle) return;
    const calendar = button.closest('.enrollment-calendar');
    const currentCycleId = calendar?.dataset.cycleId;
    const courseKey = calendar?.dataset.course;
    const modality = calendar?.dataset.modality || 'normal';
    const form = document.getElementById('student-modal-form');
    const branchId = form?.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId;
    const instructorId = form?.querySelector('[name="preferredInstructorId"]')?.value || null;
    if (!branchId || !courseKey) return;

    if (this.modalDemandNavigation && !this.recordEditContext) {
      this.loadingNextEnrollmentCycle = true;
      try {
        await this.reloadModalSchedules(branchId, instructorId, null, {
          extend: true, demandCycleId: currentCycleId, demandDirection: 1, demandAfterCurrent: true,
        });
      } finally {
        this.loadingNextEnrollmentCycle = false;
      }
      return;
    }

    const originalText = button.textContent;
    const showNextLoadedCycle = () => {
      const nextSet = document.querySelector(`.enrollment-cycle-set[data-course="${courseKey}"][data-modality="${modality}"]`);
      const calendars = [...(nextSet?.querySelectorAll(':scope > .enrollment-calendar') || [])];
      const refreshedCurrentIndex = calendars.findIndex(item => String(item.dataset.cycleId || '') === String(currentCycleId || ''));
      const baseIndex = refreshedCurrentIndex >= 0 ? refreshedCurrentIndex : currentIndex;
      const nextCalendar = calendars[baseIndex + 1];
      if (!nextSet || !nextCalendar) return false;
      calendars.forEach(item => this.resetCalendarSelection(item));
      nextSet.dataset.activeCycleIndex = String(nextCalendar.dataset.cycleIndex || baseIndex + 1);
      this.syncScheduleOptions();
      return true;
    };
    try {
      this.loadingNextEnrollmentCycle = true;
      button.disabled = true;
      button.textContent = 'Cargando...';

      // El calendario puede conservar una respuesta anterior mientras el servidor
      // ya tiene cursos posteriores. Se actualiza primero y solo se publica otro
      // ciclo cuando verdaderamente no existe uno para avanzar.
      await this.reloadModalSchedules(branchId, instructorId, null, { forceAllSchedulesRefresh: true });
      if (showNextLoadedCycle()) return;

      const result = await ApiService.getCourseEnrollmentOptions({
        branch_id: branchId,
        vehicle_type: courseKey,
        modality,
        ...(instructorId ? { instructor_id: instructorId } : {}),
        extend: true,
      });
      if (!result.success) throw new Error(result.error || 'No se pudo crear el siguiente curso.');
      await this.reloadModalSchedules(branchId, instructorId, null, { forceAllSchedulesRefresh: true });
      if (!showNextLoadedCycle()) {
        throw new Error('No fue posible publicar otro curso con los recursos disponibles.');
      }
    } catch (error) {
      const currentErrorHost = document.getElementById('schedule-error');
      if (currentErrorHost) currentErrorHost.textContent = error.message || 'No se pudo cargar el siguiente curso.';
    } finally {
      this.loadingNextEnrollmentCycle = false;
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  }

  updateScheduleSelection() {
    const error = document.getElementById('schedule-error');
    if (error) error.textContent = '';
  }

  bindScheduleOptionInteraction(option) {
    if (!option || option.dataset.listenerAttached) return;
    option.addEventListener('click', event => {
      clearTimeout(this.scheduleClickTimer);
      if (event.detail > 1) return;
      // Espera el gesto de doble clic antes de retener una fila completa.
      this.scheduleClickTimer = setTimeout(() => {
        if (option.isConnected) this.handleScheduleCellClick(option);
      }, 550);
    });
    option.addEventListener('dblclick', event => {
      event.preventDefault();
      clearTimeout(this.scheduleClickTimer);
      this.toggleExamOnlyCell(option);
    });
    option.addEventListener('touchend', event => {
      const key = `${option.dataset.date}:${option.dataset.time}`;
      const now = Date.now();
      if (this.lastScheduleTap?.key === key && now - this.lastScheduleTap.time < 450) {
        event.preventDefault();
        this.lastScheduleTap = null;
        clearTimeout(this.scheduleClickTimer);
        this.toggleExamOnlyCell(option);
        return;
      }
      this.lastScheduleTap = { key, time: now };
    }, { passive: false });
    option.dataset.listenerAttached = 'true';
  }

  toggleExamOnlyCell(option) {
    if (this.scheduleSelectionChecking) return;
    const isSelectedExam = document.getElementById('selected-practical-mode')?.value === 'exam_only'
      && option.classList.contains('selected');
    if (isSelectedExam) {
      this.setPracticalMode('classes');
      return;
    }
    this.setPracticalMode('exam_only');
    this.handleScheduleCellClick(option);
  }

  setPracticalMode(mode) {
    const examOnly = mode === 'exam_only';
    const input = document.getElementById('selected-practical-mode');
    if (input) input.value = examOnly ? 'exam_only' : 'classes';
    document.querySelectorAll('[data-practical-mode]').forEach(button => button.classList.toggle('active', button.dataset.practicalMode === input?.value));
    const help = document.getElementById('exam-only-help');
    if (help) help.hidden = !examOnly;
    const instructor = document.getElementById('preferred-instructor-select');
    if (instructor) instructor.required = examOnly;
    const instructorLabel = document.getElementById('preferred-instructor-label');
    if (instructorLabel) instructorLabel.innerHTML = examOnly
      ? 'Instructor para Solo examen <span aria-hidden="true">*</span>'
      : 'Instructor solicitado <small>(opcional)</small>';
    const instructorHelp = document.getElementById('practice-instructor-help');
    if (instructorHelp) instructorHelp.textContent = examOnly
      ? 'Para Solo examen es obligatorio seleccionar el instructor.'
      : 'Puedes elegirlo o dejar que el sistema lo asigne.';
    const scheduleHelp = document.getElementById('practice-schedule-help');
    if (scheduleHelp) scheduleHelp.textContent = examOnly
      ? 'Selecciona una sola celda para Solo examen, incluso si el bloque ya tiene una clase.'
      : 'Selecciona una hora disponible en el curso correspondiente.';
    document.querySelectorAll('.schedule-option').forEach(option => {
      const blockedForClass = option.dataset.normalDisabled === 'true';
      const isFullScheduleCell = option.classList.contains('enrollment-calendar-unavailable-cell');
      option.disabled = !examOnly && blockedForClass && !isFullScheduleCell;
      option.classList.toggle('disabled', !examOnly && blockedForClass);
      option.setAttribute('aria-disabled', String(!examOnly && blockedForClass));
      option.classList.toggle('exam-selectable', examOnly);
    });
    document.querySelectorAll('.schedule-rotation-toggle').forEach(toggle => {
      toggle.hidden = examOnly;
      if (examOnly) { toggle.classList.remove('active'); toggle.setAttribute('aria-pressed', 'false'); }
    });
    document.querySelectorAll('.enrollment-calendar').forEach(calendar => this.resetCalendarSelection(calendar));
  }

  shiftCalendarWindow(calendar, direction) {
    if (!calendar) return;
    const dayCount = Number(calendar.dataset.dayCount || 0);
    const pageSize = window.matchMedia('(max-width: 768px)').matches ? 2 : 5;
    const maximumStart = Math.max(0, Math.floor((dayCount - 1) / pageSize) * pageSize);
    const currentStart = Number(calendar.dataset.dayWindowStart || 0);
    const nextStart = direction > 0
      ? Math.min(maximumStart, currentStart + pageSize)
      : Math.max(0, currentStart - pageSize);
    calendar.dataset.dayWindowStart = String(nextStart);
    this.updateCalendarWindow(calendar);
  }

  updateCalendarWindow(calendar) {
    if (!calendar) return;
    const dayCount = Number(calendar.dataset.dayCount || 0);
    const start = Number(calendar.dataset.dayWindowStart || 0);
    const pageSize = window.matchMedia('(max-width: 768px)').matches ? 2 : 5;
    const end = Math.min(dayCount, start + pageSize);
    const grid = calendar.querySelector('.enrollment-calendar-grid');
    if (grid) grid.style.setProperty('--cycle-count', String(Math.max(1, end - start)));
    calendar.querySelectorAll('[data-day-index]').forEach(element => {
      const dayIndex = Number(element.dataset.dayIndex);
      element.classList.toggle('calendar-day-hidden', dayIndex < start || dayIndex >= end);
    });
    const label = calendar.querySelector('.calendar-window-label');
    if (label) label.textContent = dayCount > pageSize
      ? `Días ${start + 1} al ${end} de ${dayCount}`
      : `${dayCount} ${dayCount === 1 ? 'día' : 'días'}`;
    const previous = calendar.querySelector('.calendar-window-btn[data-direction="-1"]');
    const next = calendar.querySelector('.calendar-window-btn[data-direction="1"]');
    if (previous) previous.disabled = start <= 0;
    if (next) next.disabled = end >= dayCount;
    this.updateMobileTimePicker(calendar);
  }

  updateMobileTimePicker(calendar) {
    if (!calendar) return;
    const controls = calendar.querySelector('.calendar-window-controls');
    if (!controls) return;
    const compact = window.matchMedia('(max-width: 768px)').matches
      && authService.getCurrentUser()?.role === 'instructor' && authService.can('STUDENT_CREATE')
      && !this.isRotationEnabled(calendar) && !this.useInstructorFirstAvailability
      && document.getElementById('selected-practical-mode')?.value !== 'exam_only';
    calendar.classList.toggle('mobile-time-picker-active', compact);
    let picker = calendar.querySelector('.mobile-time-picker');
    if (!compact) { if (picker) picker.hidden = true; return; }
    if (!picker) {
      picker = document.createElement('div');
      picker.className = 'mobile-time-picker';
      controls.before(picker);
    }
    picker.hidden = false;
    const times = new Map();
    calendar.querySelectorAll('.schedule-option').forEach(cell => {
      if (cell.disabled || cell.classList.contains('disabled') || Number(cell.dataset.normalAvailable) <= 0) return;
      const selected = cell.classList.contains('selected');
      times.set(cell.dataset.time, Boolean(times.get(cell.dataset.time)) || selected);
    });
    picker.innerHTML = `<strong>Horario del curso</strong><div class="mobile-time-options">${[...times].map(([time, selected]) =>
      `<button type="button" class="mobile-time-option ${selected ? 'selected' : ''}" data-mobile-time="${escapeHtml(time)}" aria-pressed="${selected}"><span>${escapeHtml(time)}</span><span>${selected ? 'Seleccionado' : 'Disponible'}</span></button>`).join('')}</div>${times.size ? '' : '<p>No hay turnos disponibles.</p>'}`;
  }

  async handleScheduleCellClick(option) {
    if (document.getElementById('student-schedule-calendar')?.getAttribute('aria-busy') === 'true') return;
    if (this.scheduleSelectionChecking || option?.dataset.selectionHeld) return;
    const previousSelection = [...(option?.closest('.enrollment-calendar')?.querySelectorAll('.schedule-option.selected') || [])];
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    if (!option || (!examOnly && (option.disabled || option.classList.contains('disabled')))) return;
    const calendar = option.closest('.enrollment-calendar');
    const rotationEnabled = this.isRotationEnabled(calendar);
    const error = document.getElementById('schedule-error');
    if (error) error.textContent = '';

    if (examOnly) {
      document.querySelectorAll('.schedule-option.selected').forEach(cell => cell.classList.remove('selected'));
      option.classList.add('selected');
      await this.confirmCalendarSelection(calendar, previousSelection, option);
      return;
    }

    if (!rotationEnabled) {
      calendar.querySelectorAll('.schedule-option').forEach(cell => {
        cell.classList.toggle('selected', cell.dataset.time === option.dataset.time
          && cell.dataset.date >= option.dataset.date);
      });
      if (!await this.confirmCalendarSelection(calendar, previousSelection, option)) return;
      await this.extendFixedScheduleCalendar(calendar);
      return;
    }

    const selectedForDay = [...calendar.querySelectorAll(`.schedule-option.selected[data-date="${option.dataset.date}"]`)];
    if (option.classList.contains('selected')) {
      option.classList.remove('selected');
      await this.confirmCalendarSelection(calendar, previousSelection, option);
      return;
    }
    if (selectedForDay.length >= 2) {
      if (error) error.textContent = 'Solo puedes escoger dos bloques por día.';
      return;
    }
    const requiredClasses = Number(calendar.dataset.requiredClasses || calendar.dataset.dayCount || 8);
    const selectedCount = calendar.querySelectorAll('.schedule-option.selected').length;
    if (selectedCount >= requiredClasses) {
      if (error) error.textContent = `El curso requiere exactamente ${requiredClasses} clases. Quita una selección antes de agregar otra.`;
      return;
    }
    option.classList.add('selected');
    if (!this.hasAtMostFourDoubleDays(calendar)) {
      option.classList.remove('selected');
      if (error) error.textContent = 'Puedes doblar horas en máximo cuatro días. Selecciona hasta 8 clases (2 bloques por día máximo en 4 días diferentes).';
      return;
    }
    const selectedTimes = new Set([...calendar.querySelectorAll('.schedule-option.selected')].map(cell => cell.dataset.time));
    if (selectedTimes.size > 2) {
      option.classList.remove('selected');
      if (error) error.textContent = 'En horario rotativo solo puedes escoger maximo dos horas distintas.';
      return;
    }
    await this.confirmCalendarSelection(calendar, previousSelection, option);
  }

  async confirmCalendarSelection(calendar, previousSelection, option) {
    const proposed = [...calendar.querySelectorAll('.schedule-option.selected')];
    const plan = this.storeSchedulePlan(calendar, true);
    calendar.querySelectorAll('.schedule-option').forEach(cell => cell.classList.toggle('selected', previousSelection.includes(cell)));
    const instructorId = this.getCalendarInstructorButton(calendar)?.dataset.courseInstructorId
      || this.scheduleInstructorFilterId || document.getElementById('preferred-instructor-select')?.value;
    const label = option.querySelector('.schedule-option-status');
    const oldLabel = label?.textContent;
    const next = document.getElementById('student-modal-next');
    const nextDisabled = next?.disabled;
    const wasInert = calendar.inert;
    this.scheduleSelectionChecking = true;
    calendar.setAttribute('aria-busy','true');
    calendar.inert = true;
    if (label) label.textContent = 'Comprobando cupo...';
    if (next) next.disabled = true;
    try {
      await confirmScheduleSelection(plan, instructorId);
      const currentInstructorId = this.getCalendarInstructorButton(calendar)?.dataset.courseInstructorId
        || this.scheduleInstructorFilterId || document.getElementById('preferred-instructor-select')?.value;
      if (!calendar.isConnected || currentInstructorId !== instructorId) {
        holdScheduleSelection([], null);
        return false;
      }
      calendar.querySelectorAll('.schedule-option').forEach(cell => cell.classList.toggle('selected', proposed.includes(cell)));
      this.storeSchedulePlan(calendar);
      return true;
    } catch (error) {
      const message = document.getElementById('schedule-error');
      if (message) message.textContent = error.message;
      return false;
    } finally {
      this.scheduleSelectionChecking = false;
      calendar.removeAttribute('aria-busy');
      calendar.inert = wasInert;
      if (label) label.textContent = oldLabel;
      if (next) next.disabled = nextDisabled;
    }
  }

  async extendFixedScheduleCalendar(calendar) {
    const schedulePlan = this.parseSchedulePlan(document.getElementById('selected-schedule-plan')?.value);
    if (!calendar || schedulePlan.rotation || !schedulePlan.selections.length) return;
    const visibleDates = [...calendar.querySelectorAll('.schedule-option[data-date]')]
      .map(option => option.dataset.date).filter(Boolean).sort();
    const selectedDates = schedulePlan.selections.map(selection => selection.date).filter(Boolean).sort();
    if (!visibleDates.length || !selectedDates.length
      || selectedDates[selectedDates.length - 1] <= visibleDates[visibleDates.length - 1]) return;

    const branchId = document.getElementById('modal-branch-select')?.selectedOptions?.[0]?.dataset?.branchId
      || this.studentModalScheduleContext?.branchId
      || authService.getEffectiveBranchId();
    if (!branchId) return;
    const instructorId = this.scheduleInstructorFilterId
      || document.getElementById('preferred-instructor-select')?.value
      || null;
    const cycleId = schedulePlan.selections[0].cycleId;
    const selectedKeys = new Set(schedulePlan.selections.map(selection => `${selection.date}|${selection.time}`));
    await this.reloadModalSchedules(branchId, instructorId, selectedDates[0], { practicalCycleId: cycleId });
    const refreshed = [...document.querySelectorAll(`.enrollment-calendar[data-cycle-id="${cycleId}"]`)]
      .find(item => item.style.display !== 'none')
      || document.querySelector(`.enrollment-calendar[data-cycle-id="${cycleId}"]`);
    if (!refreshed) return;
    refreshed.querySelectorAll('.schedule-option').forEach(cell => {
      cell.classList.toggle('selected', selectedKeys.has(`${cell.dataset.date}|${cell.dataset.time}`));
    });
    this.storeSchedulePlan(refreshed);
    this.updateCalendarWindow(refreshed);
  }

  hasAtMostFourDoubleDays(calendar) {
    const selectionsByDate = new Map();
    calendar.querySelectorAll('.schedule-option.selected').forEach(cell => {
      const items = selectionsByDate.get(cell.dataset.date) || [];
      items.push(cell);
      selectionsByDate.set(cell.dataset.date, items);
    });
    const doubledDays = [...selectionsByDate.values()].filter(items => items.length === 2);
    // Solo validar que no haya más de 4 días dobles. Permitir días no consecutivos.
    if (doubledDays.length > 4) return false;
    return true;
  }

  resetCalendarSelection(calendar) {
    if (!calendar) return;
    calendar.querySelectorAll('.schedule-option.selected').forEach(option => option.classList.remove('selected'));
    calendar.querySelectorAll('.schedule-rotation-toggle').forEach(toggle => {
      toggle.classList.remove('active');
      toggle.setAttribute('aria-pressed', 'false');
    });
    this.syncRotationState(calendar);
    this.storeSchedulePlan(calendar);
  }

  syncRotationState(calendar) {
    if (!calendar) return;
    this.updateMobileTimePicker(calendar);
    const enabled = this.isRotationEnabled(calendar);
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    calendar.classList.toggle('rotation-enabled', enabled);
    const message = calendar.querySelector('.schedule-rotation-message');
    if (message) message.hidden = !enabled;
    calendar.querySelectorAll('.schedule-option').forEach(option => {
      const normalDisabled = option.dataset.normalDisabled === 'true';
      const available = Number(enabled ? option.dataset.dailyAvailable : option.dataset.normalAvailable);
      const isFullScheduleCell = option.classList.contains('enrollment-calendar-unavailable-cell');
      const blockedForClass = !enabled && normalDisabled;
      option.disabled = blockedForClass && !examOnly && !isFullScheduleCell;
      option.classList.toggle('disabled', blockedForClass && !examOnly);
      option.classList.toggle('normal-slot-unavailable', blockedForClass && !examOnly && !isFullScheduleCell);
      option.setAttribute('aria-disabled', String(blockedForClass && !examOnly));
      option.setAttribute('aria-hidden', 'false');
      const capacity = option.querySelector('.schedule-option-capacity');
      if (capacity) capacity.textContent = `${available} ${available === 1 ? 'cupo disponible' : 'cupos disponibles'}`;
    });
  }

  storeSchedulePlan(calendar, previewOnly = false) {
    const selected = calendar
      ? [...calendar.querySelectorAll('.schedule-option.selected')]
      : [];
    let plan = selected.map(option => {
      try {
        return JSON.parse(option.dataset.schedule || '{}');
      } catch (error) {
        return { id: option.dataset.scheduleId, time: option.dataset.time, date: option.dataset.date };
      }
    });
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    if (calendar && plan.length && !examOnly && !this.isRotationEnabled(calendar)) {
      const requiredClasses = Number(calendar.dataset.requiredClasses || calendar.dataset.dayCount || 1);
      const orderedPlan = [...plan].sort((left, right) => String(left.date).localeCompare(String(right.date)));
      const first = orderedPlan[0];
      const dates = [];
      const selectedDates = [...new Set(orderedPlan
        .filter(item => item.time === first.time)
        .map(item => item.date)
        .filter(Boolean))]
        .sort();
      if (selectedDates.length >= requiredClasses) {
        dates.push(...selectedDates.slice(0, requiredClasses));
      } else {
        const serverDates=[...new Set([...calendar.querySelectorAll('.schedule-option')].map(option=>{
          try{return JSON.parse(option.dataset.schedule||'{}');}catch{return {};}
        }).filter(item=>item.cycleId===first.cycleId&&item.time===first.time&&item.date>=first.date).map(item=>item.date))].sort();
        dates.push(...serverDates.slice(0,requiredClasses));
      }
      plan = dates.map((date, index) => ({
        ...first,
        // Conserva el identificador cycle:* para que el guardado utilice la
        // reserva transaccional de ciclos y no el flujo legado de horarios.
        id: first.id,
        date,
        dayIndex: index,
        practicalStartDate: dates[0],
      }));
    }
    if (previewOnly) return plan;
    const scheduleIdInput = document.getElementById('selected-schedule-id');
    const schedulePlanInput = document.getElementById('selected-schedule-plan');
    if (scheduleIdInput) scheduleIdInput.value = plan[0]?.id || '';
    if (schedulePlanInput) schedulePlanInput.value = JSON.stringify({
      rotation: this.isRotationEnabled(calendar),
      preferredInstructorId: this.getCalendarInstructorButton(calendar)?.dataset.courseInstructorId
        || this.scheduleInstructorFilterId || document.getElementById('preferred-instructor-select')?.value || null,
      practicalMode: document.getElementById('selected-practical-mode')?.value || 'classes',
      selections: plan,
    });
    const count = calendar?.querySelector('.schedule-selection-count');
    if (count) {
      const requiredClasses = document.getElementById('selected-practical-mode')?.value === 'exam_only'
        ? 1
        : Number(calendar.dataset.requiredClasses || calendar.dataset.dayCount || 8);
      const minimumClasses = this.isRotationEnabled(calendar) ? Math.ceil(requiredClasses / 2) : requiredClasses;
      count.textContent = `${plan.length}/${requiredClasses} seleccionadas · mínimo ${minimumClasses}`;
    }
    this.updateReferredInstructorBlockPreview(calendar);
    this.updateInstructorAssignmentPreview(calendar, plan);
    this.updateScheduleSelectionSummary(plan, calendar);
    holdScheduleSelection(plan, this.getCalendarInstructorButton(calendar)?.dataset.courseInstructorId
      || this.scheduleInstructorFilterId || document.getElementById('preferred-instructor-select')?.value);
  }

  updateScheduleSelectionSummary(plan = [], selectedCalendar = null) {
    document.querySelectorAll('.enrollment-calendar').forEach(calendar => this.updateMobileTimePicker(calendar));
    const summary = document.getElementById('schedule-selection-summary');
    if (!summary) return;
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    const instructor = document.getElementById('preferred-instructor-select');
    const calendar = selectedCalendar || [...document.querySelectorAll('.enrollment-calendar')]
      .find(item => item.dataset.cycleId === plan[0]?.cycleId && item.style.display !== 'none');
    const selectedInstructor = this.getCalendarInstructorButton(calendar);
    const instructorName = selectedInstructor?.textContent?.trim() || (instructor?.value
      ? instructor.options[instructor.selectedIndex]?.textContent?.trim()
      : '');
    let title = 'Aún no has elegido un horario';
    if (plan.length) {
      title = examOnly
        ? `Solo examen · ${plan[0]?.date || ''} · ${plan[0]?.time || ''}`
        : `${plan.length} ${plan.length === 1 ? 'clase seleccionada' : 'clases seleccionadas'}${plan[0]?.time ? ` · ${plan[0].time}` : ''}`;
    }
    summary.classList.toggle('is-empty', plan.length === 0);
    summary.querySelector('strong').textContent = title;
    let detail = summary.querySelector('.schedule-selection-instructor');
    if (instructorName && !detail) {
      detail = document.createElement('span');
      detail.className = 'schedule-selection-instructor';
      summary.querySelector('div').append(detail);
    }
    if (detail) {
      detail.textContent = instructorName;
      detail.hidden = !instructorName;
    }
  }

  getCalendarInstructorButton(calendar) {
    if (!calendar) return null;
    const buttons = [...calendar.querySelectorAll('[data-course-instructor-id]')];
    if(this.scheduleInstructorExplicit&&this.scheduleInstructorFilterId){
      const id=String(this.scheduleInstructorFilterId);
      const matching=buttons.find(button=>String(button.dataset.courseInstructorId)===id);
      if(matching)return matching;
      const instructor=(this.modalBranchInstructors||[]).find(item=>String(item.id)===id);
      const selected=document.createElement('button');
      selected.dataset.courseInstructorId=id;
      selected.textContent=instructor?.name||document.getElementById('preferred-instructor-select')?.selectedOptions?.[0]?.textContent||'';
      return selected;
    }
    const active = buttons.find(button => button.classList.contains('active'));
    if (active) return active;
    if (calendar.dataset.modality !== 'intensivo') return null;
    return buttons.find(button => String(button.dataset.courseInstructorId)
      === String(this.scheduleInstructorFilterId || '')) || buttons[0] || null;
  }

  async updateInstructorAssignmentPreview(calendar, plan = []) {
    const preview = calendar?.querySelector('.schedule-instructor-preview');
    if (!preview) return;
    const requestId = String(Date.now());
    preview.dataset.requestId = requestId;
    if (!plan.length) {
      preview.hidden = true;
      preview.innerHTML = '';
      delete preview.dataset.instructorId;
      delete preview.dataset.instructorName;
      return;
    }

    const preferredSelect = document.getElementById('preferred-instructor-select');
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    const activeInstructorButton = this.getCalendarInstructorButton(calendar);
    const preferredInstructorId = examOnly
      ? activeInstructorButton?.dataset.courseInstructorId || this.scheduleInstructorFilterId || preferredSelect?.value || null
      : activeInstructorButton?.dataset.courseInstructorId || this.scheduleInstructorFilterId || preferredSelect?.value || null;
    const preferredName = examOnly
      ? activeInstructorButton?.textContent?.trim() || preferredSelect?.selectedOptions?.[0]?.textContent?.trim() || ''
      : preferredInstructorId
        ? activeInstructorButton?.textContent?.trim() || preferredSelect.selectedOptions?.[0]?.textContent?.trim()
        : '';
    if (examOnly && preferredInstructorId) {
      preview.hidden = false;
      preview.className = 'schedule-instructor-preview available';
      preview.dataset.instructorId = preferredInstructorId;
      preview.dataset.instructorName = preferredName || 'Instructor seleccionado';
      preview.innerHTML = `<span>Instructor para Solo examen</span><strong>${escapeHtml(preferredName || 'Instructor seleccionado')}</strong><small>Se conservar&aacute; exactamente este instructor al completar el registro.</small>`;
      return;
    }
    const isReservedInstructor = this.activatingReservation
      && String(preferredInstructorId || '') === String(this.activatingReservation.instructor_id || '');
    if (isReservedInstructor && preferredName) {
      preview.hidden = false;
      preview.className = 'schedule-instructor-preview available';
      preview.innerHTML = `<span>Instructor de la reserva</span><strong>${escapeHtml(preferredName)}</strong><small>Se conservar&aacute; al registrar al estudiante.</small>`;
      return;
    }
    preview.hidden = false;
    preview.className = 'schedule-instructor-preview loading';
    preview.innerHTML = '<span>Buscando instructor disponible...</span>';
    try {
      const response = await ApiService.previewCourseCycleInstructor({
        cycleId: plan[0]?.cycleId,
        selections: plan,
        preferredInstructorId,
        reservationId: this.activatingReservation?.id || null,
      });
      if (preview.dataset.requestId !== requestId) return;
      if(this.scheduleInstructorExplicit&&(!response.data?.instructorId||String(response.data.instructorId)!==String(preferredInstructorId)))throw Error('El instructor seleccionado no está disponible para toda esta selección. Elige otro horario.');
      const instructorName = response.data?.instructorName || preferredName;
      const instructorId = response.data?.instructorId || preferredInstructorId || '';
      if (instructorId) {
        preview.dataset.instructorId = instructorId;
        preview.dataset.instructorName = instructorName || preferredName || 'Instructor previsto';
      } else {
        delete preview.dataset.instructorId;
        delete preview.dataset.instructorName;
      }
      preview.className = `schedule-instructor-preview ${instructorName ? 'available' : 'unavailable'}`;
      preview.innerHTML = instructorName
        ? `<span>Instructor previsto</span><strong>${escapeHtml(instructorName)}</strong><small>Se confirmar&aacute; al completar el registro.</small>`
        : '<strong>No hay un instructor disponible para toda la selecci&oacute;n.</strong>';
    } catch (error) {
      if (preview.dataset.requestId !== requestId) return;
      delete preview.dataset.instructorId;
      delete preview.dataset.instructorName;
      preview.className = 'schedule-instructor-preview unavailable';
      preview.innerHTML = `<strong>${escapeHtml(error.message || 'No se pudo comprobar el instructor.')}</strong>`;
    }
  }

  updateReferredInstructorBlockPreview(calendar) {
    if (!calendar) return;
    calendar.querySelectorAll('.schedule-option').forEach(option => {
      option.classList.remove('referred-block-preview', 'rotation-block-preview');
      const capacityLabel = option.querySelector('.schedule-option-capacity');
      if (capacityLabel?.dataset.originalText) {
        capacityLabel.textContent = capacityLabel.dataset.originalText;
        delete capacityLabel.dataset.originalText;
      }
    });
    // Un examen es una cita aislada: no reserva visualmente la misma fila en
    // los demás días ni descuenta cupos de las clases prácticas.
    const examOnly = document.getElementById('selected-practical-mode')?.value === 'exam_only';
    if (examOnly) return;
    const rotationEnabled = this.isRotationEnabled(calendar);
    const selectedTimes = new Set(
      [...calendar.querySelectorAll('.schedule-option.selected')].map(option => option.dataset.time)
    );
    calendar.querySelectorAll('.schedule-option').forEach(option => {
      // En horario normal se reserva visualmente la fila completa. En
      // rotativo solo se resaltan las clases elegidas para no comunicar que
      // el estudiante tomó una hora fija durante todo el curso.
      const isReserved = rotationEnabled
        ? option.classList.contains('selected')
        : selectedTimes.has(option.dataset.time);
      if (isReserved) {
        option.classList.add('referred-block-preview');
        if (rotationEnabled) option.classList.add('rotation-block-preview');
        const capacityLabel = option.querySelector('.schedule-option-capacity');
        if (capacityLabel) {
          capacityLabel.dataset.originalText = capacityLabel.textContent;
          const match = capacityLabel.textContent.match(/(\d+)\/(\d+)/);
          if (match) capacityLabel.textContent = `${Math.max(Number(match[1]) - 1, 0)}/${match[2]} cupos tras reservar`;
        }
      }
    });
  }

  isRotationEnabled(calendar) {
    return Boolean(calendar?.querySelector('.schedule-rotation-toggle.active'));
  }

  getScheduleCourseKey(course) {
    return this.getCourseCatalogType({ name: course }) === 'moto' ? 'moto' : 'carro';
  }

  getCourseCatalogType(course = {}) {
    const explicitType = String(course.vehicle_type || course.vehicleType || '').trim().toLowerCase();
    if (['moto', 'carro', 'tipo-f'].includes(explicitType)) return explicitType;

    const normalizedName = String(course.name || course.course || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    if (/\btipo\s*f\b/.test(normalizedName)) return 'tipo-f';
    if (/\bclase\s*a\b|\bmoto(?:cicleta)?\b/.test(normalizedName)) return 'moto';
    if (/\bclase\s*b\b|\bautomovil\b|\bauto\b|\bcarro\b/.test(normalizedName)) return 'carro';
    return '';
  }

  updateDisabilityCertificateRequirement() {
    const form = document.getElementById('student-modal-form');
    const option = form?.querySelector('[name="course_id"]')?.selectedOptions?.[0];
    const typeFFields = document.getElementById('type-f-document-grid');
    const input = form?.querySelector('[name="certificadoDiscapacidadFile"]');
    const percentageInput = form?.querySelector('[name="disabilityPercentage"]');
    const required = option?.dataset?.catalogType === 'tipo-f';
    if (typeFFields) typeFFields.hidden = !required;
    if (input) {
      input.required = required;
      if (!required) input.value = '';
    }
    if (percentageInput) percentageInput.required = required;
    const error = document.getElementById('disability-certificate-error');
    if (error) error.textContent = '';
    const percentageError = document.getElementById('disability-percentage-error');
    if (percentageError) percentageError.textContent = '';
  }

  getCourseBusinessDays(startDate, endDate, courseKey = 'carro', modality = 'normal') {
    if (!startDate || !endDate) return [];
    if (modality === 'intensivo') {
      const start = new Date(`${startDate}T00:00:00`);
      const names = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
      const offsets = courseKey === 'carro' ? [0, 1, 7, 8] : [0, 1, 7];
      return offsets.map((offset, index) => {
        const date = new Date(start);
        date.setDate(date.getDate() + offset);
        return {
          date: date.toISOString().slice(0, 10),
          name: names[date.getDay()],
          label: date.toISOString().slice(5, 10),
          isExamDay: index === offsets.length - 1,
        };
      });
    }
    const days = [];
    const cursor = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    const names = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
    while (cursor <= end) {
      const day = cursor.getDay();
      if (day !== 0 && day !== 6) {
        const date = cursor.toISOString().slice(0, 10);
        days.push({
          date,
          name: names[day],
          label: date.slice(5),
        });
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    if (days.length) days[days.length - 1].isExamDay = true;
    return days;
  }

  validateStudentFields() {
    const form = document.getElementById('student-modal-form');
    if (!form) return false;
    const formData = new FormData(form);
    const additionalPractice = formData.get('additionalPractice') === 'on';
    const renewal = formData.get('registrationMode') === 'license-renewal';
    const temporaryReservation = this.temporaryReservationMode;
    form.querySelectorAll('.form-error').forEach(el => el.textContent = '');

    const validations = {
      firstName: [{ type: 'required', message: 'El nombre es requerido' }],
      lastName: [{ type: 'required', message: 'El apellido es requerido' }],
      cedula: [
        { type: 'required', message: 'La cédula es requerida' },
        { type: 'cedula', message: 'Cédula inválida: revisa los diez dígitos y el último dígito verificador' },
      ],
      birthDate: temporaryReservation || renewal || additionalPractice ? [] : [{ type: 'birthDate', message: 'Debes ser mayor de 16 años' }],
      email: additionalPractice || renewal ? [] : [
        { type: 'required', message: 'El email es requerido' },
        { type: 'email', message: 'Email inválido' },
      ],
      phone: additionalPractice || renewal ? [] : [
        { type: 'required', message: 'El teléfono es requerido' },
        { type: 'phone', message: 'Teléfono inválido' },
      ],
      address: additionalPractice || renewal ? [] : [{ type: 'required', message: 'La dirección es requerida' }],
      bloodType: temporaryReservation || additionalPractice || renewal ? [] : [{ type: 'required', message: 'Debes seleccionar el tipo de sangre' }],
      pickupBranchId: this.modalPickupEnabled === false || additionalPractice || renewal || (this.recordEditContext && !this.recordEditContext.student.pickup_branch_id)
        ? [] : [{ type: 'required', message: 'Selecciona dónde recoger al estudiante' }],
      course_id: additionalPractice || renewal || (this.recordEditContext && !this.recordEditContext.enrollments.length)
        ? [] : [{ type: 'required', message: 'Debes seleccionar un curso' }],
      city_id: [{ type: 'required', message: 'Debes seleccionar una ciudad' }],
      branch: [{ type: 'required', message: 'Debes seleccionar una sucursal' }],
    };

    let hasErrors = false;
    let firstError = '';
    for (const [fieldName, rules] of Object.entries(validations)) {
      const input = form.querySelector(`[name="${fieldName}"]`);
      if (!input) continue;
      const result = Validator.validate(input.value.trim(), rules);
      if (!result.isValid) {
        const errorTarget = input.closest('.form-group')?.querySelector('.form-error')
          || input.parentElement?.querySelector('.form-error');
        if (errorTarget) errorTarget.textContent = result.errors[0];
        firstError ||= result.errors[0];
        hasErrors = true;
      }
    }
    if (firstError) this.showModalAlert('error', firstError);
    return !hasErrors;
  }

  async handleStudentSubmit(event) {
    if (document.getElementById('student-schedule-calendar')?.getAttribute('aria-busy') === 'true') {
      event.preventDefault();
      this.showModalAlert('error', 'Espera a que termine de consultar el horario.');
      return;
    }
    if (this.registrationCapture?.busy) { event?.preventDefault(); this.showModalAlert('error','Espera a que termine la captura o lectura antes de registrar.'); return; }
    if (this.scheduleSelectionChecking) { event.preventDefault(); return; }
    if (document.getElementById('student-modal-form')?.dataset.initializing === 'true') {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    const form = event.target;
    const formData = new FormData(form);
    const alert = document.getElementById('student-modal-alert');
    const submitBtn = document.getElementById('student-modal-submit');
    if (alert) alert.style.display = 'none';

    if (!this.validateStudentFields()) {
      this.goToModalStep(2);
      return;
    }

    if (this.editStudentId) {
      if (!this.recordEditContext) {
        this.showModalAlert('error', 'No se cargo el expediente. Cierra y vuelve a abrir Editar.');
        return;
      }
      await this.handleStudentRecordEditSubmit(form, formData, submitBtn);
      return;
    }

    if (formData.get('additionalPractice') === 'on') {
      await this.handleAdditionalPracticeSubmit(form, formData, submitBtn);
      return;
    }

    const topTransferCheck = document.getElementById('student-transfer-payment');
    if (!this.validateExistingStudentCourse()) return;
    const topTransferReferenceInput = document.getElementById('student-transfer-reference-input');
    const topTransferAmountInput = document.getElementById('student-transfer-amount-input');
    if (!authService.can('PAYMENT_CREATE') && topTransferCheck?.checked && !String(topTransferReferenceInput?.value || '').trim()) {
      const transferReferenceError = document.getElementById('student-transfer-reference-error');
      if (transferReferenceError) transferReferenceError.textContent = 'Escribe el numero de comprobante.';
      this.showModalAlert('error', 'Escribe el numero de comprobante de la transferencia.');
      this.goToModalStep(2);
      topTransferReferenceInput?.focus();
      return;
    }
    if (!authService.can('PAYMENT_CREATE') && topTransferCheck?.checked) {
      const amount = Number(topTransferAmountInput?.value || 0);
      if (!Number.isFinite(amount) || amount <= 0) {
        const transferError = document.getElementById('student-transfer-reference-error');
        if (transferError) transferError.textContent = 'Ingresa el valor transferido.';
        this.showModalAlert('error', 'Ingresa el valor de la transferencia.');
        this.goToModalStep(2);
        topTransferAmountInput?.focus();
        return;
      }
    }

    if (formData.get('registrationMode') === 'license-renewal') {
      await this.handleLicenseRenewalSubmit(form, formData, submitBtn);
      return;
    }

    if (this.temporaryReservationMode) {
      await this.handleTemporaryReservationSubmit(form, formData, submitBtn);
      return;
    }

    const registrationDocumentsUrl = formData.get('registrationDocumentsMobileFileUrl');
    const registrationDocumentsPdf = formData.get('registrationDocumentsPdfFile');
    const selectedCatalogType = form.querySelector('[name="course_id"]')?.selectedOptions?.[0]?.dataset?.catalogType;
    const disabilityCertificate = formData.get('certificadoDiscapacidadFile');
    const disabilityPercentage = Number(formData.get('disabilityPercentage'));
    if (selectedCatalogType === 'tipo-f' && !disabilityCertificate?.name) {
      const certificateError = document.getElementById('disability-certificate-error');
      if (certificateError) certificateError.textContent = 'Adjunta el certificado de discapacidad.';
      this.showModalAlert('error', 'El certificado de discapacidad es obligatorio para la licencia Tipo F.');
      this.goToModalStep(3);
      return;
    }
    if (selectedCatalogType === 'tipo-f' && (!Number.isInteger(disabilityPercentage) || disabilityPercentage < 1 || disabilityPercentage > 100)) {
      const percentageError = document.getElementById('disability-percentage-error');
      if (percentageError) percentageError.textContent = 'Ingresa un porcentaje entre 1 y 100.';
      this.showModalAlert('error', 'El porcentaje de discapacidad es obligatorio para la licencia Tipo F.');
      this.goToModalStep(3);
      return;
    }
    const hasRegistrationPdf = Boolean(registrationDocumentsPdf?.name);
    if (hasRegistrationPdf && !this.isPdfFile(registrationDocumentsPdf)) {
      const documentError = document.getElementById('cedula-scan-error');
      if (documentError) documentError.textContent = 'El documento de cedula y carnet debe ser un archivo PDF.';
      this.showModalAlert('error', 'El documento de cédula y carnet debe ser un archivo PDF.');
      this.goToModalStep(3);
      return;
    }
    if (hasRegistrationPdf && registrationDocumentsPdf.size > 9 * 1024 * 1024) {
      const documentError = document.getElementById('cedula-scan-error');
      if (documentError) documentError.textContent = 'El PDF no puede superar 9 MB. Comprímelo o captura los documentos desde el teléfono.';
      this.showModalAlert('error', 'El PDF no puede superar 9 MB. Comprímelo o captura los documentos desde el teléfono.');
      this.goToModalStep(3);
      return;
    }
    let cedulaDoc, bloodTypeCardDoc;
    if (registrationDocumentsUrl) cedulaDoc = bloodTypeCardDoc = { hasMobile: true, mobileFileUrl: registrationDocumentsUrl };
    else if (hasRegistrationPdf) cedulaDoc = bloodTypeCardDoc = { hasPdf: true, pdfFile: registrationDocumentsPdf };
    else {
      cedulaDoc = this.validateTwoSideDocument(formData, 'cedula', 'cedula-scan-error', false);
      if (!cedulaDoc.valid) return;
      bloodTypeCardDoc = this.validateTwoSideDocument(formData, 'bloodTypeCard', 'blood-type-card-error', false);
      if (!bloodTypeCardDoc.valid) return;
    }

    if (formData.get('cedulaIndicatesBachiller') && !(cedulaDoc?.hasMobile || cedulaDoc?.hasPdf || cedulaDoc?.hasImages)) {
      this.showModalAlert('error', 'Carga la cedula para confirmar que indica bachiller.');
      this.goToModalStep(3);
      return;
    }

    const scheduleId = formData.get('scheduleId');
    const schedulePlan = this.parseSchedulePlan(formData.get('schedulePlan'));
    const schedulePendingRequested = formData.get('schedulePending') === 'on';
    const schedulePending = schedulePendingRequested && !this.recordEditContext
      && !this.activatingReservation && !this.registrationIdentityStudent;
    if (schedulePendingRequested && !schedulePending) {
      this.showModalAlert('error', 'La opción de registrar sin horario está disponible para una matrícula nueva. Selecciona un horario para esta operación.');
      this.goToModalStep(1);
      return;
    }
    const normalizePendingTheorySchedule = value => {
      const normalized = String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      if (!normalized) return 'por_confirmar';
      if (['por_confirmar', 'por_asignar', 'por_definir', 'pendiente', 'teoria_por_confirmar', 'teoria_por_asignar', 'teoria_pendiente'].includes(normalized)) return 'por_confirmar';
      if (normalized.includes('por_') && (normalized.includes('confirmar') || normalized.includes('asignar') || normalized.includes('definir'))) return 'por_confirmar';
      return value;
    };
    const theorySchedule = normalizePendingTheorySchedule(formData.get('theorySchedule'));
    const theoryConfirmationAccepted = form.dataset.theoryConfirmationAccepted === 'true'
      || formData.get('theoryConfirmationAccepted') === 'true'
      || formData.get('theoryConfirmationAccepted') === 'on';
    const examOnly = formData.get('practicalMode') === 'exam_only';
    const selectedInstructorCalendar = [...document.querySelectorAll('.enrollment-calendar')]
      .find(calendar => calendar.style.display !== 'none');
    const activeInstructorButton = this.getCalendarInstructorButton(selectedInstructorCalendar);
    const preferredInstructorId = examOnly
      ? activeInstructorButton?.dataset.courseInstructorId || this.scheduleInstructorFilterId || formData.get('preferredInstructorId') || null
      : activeInstructorButton?.dataset.courseInstructorId || this.scheduleInstructorFilterId || formData.get('preferredInstructorId') || null;
    const advancedPracticalStartEnabled = formData.get('advancedPracticalStartEnabled') === 'on';
    const practicalStartDate = advancedPracticalStartEnabled ? String(formData.get('practicalStartDate') || '') : '';
    if (advancedPracticalStartEnabled && !practicalStartDate) {
      const scheduleError = document.getElementById('schedule-error');
      if (scheduleError) scheduleError.textContent = 'Selecciona la fecha real en que comenzarán las prácticas.';
      this.showModalAlert('error', 'Selecciona la fecha real en que comenzarán las prácticas.');
      this.goToModalStep(1);
      return;
    }
    const activeCalendar = [...document.querySelectorAll('.enrollment-calendar')]
      .find(calendar => calendar.style.display !== 'none');
    const requiredClasses = examOnly ? 1 : Number(activeCalendar?.dataset.requiredClasses || activeCalendar?.dataset.dayCount || 8);
    const rotationEnabled = Boolean(schedulePlan.rotation) && !examOnly;
    const minimumClasses = rotationEnabled ? Math.ceil(requiredClasses / 2) : requiredClasses;
    if (schedulePending && examOnly) {
      this.showModalAlert('error', 'Para registrar sin horario práctico, selecciona el modo de clases y deja el examen para cuando se asigne el instructor.');
      this.goToModalStep(1);
      return;
    }
    const invalidSelectionCount = schedulePending ? false : examOnly
      ? schedulePlan.selections.length !== 1
      : schedulePlan.selections.length < minimumClasses || schedulePlan.selections.length > requiredClasses;
    if (invalidSelectionCount) {
      const scheduleError = document.getElementById('schedule-error');
      const message = examOnly
        ? 'Para Solo examen debes seleccionar una única fecha y horario.'
        : rotationEnabled
          ? `En horario rotativo debes seleccionar entre ${minimumClasses} y ${requiredClasses} clases prácticas.`
          : `Debes seleccionar exactamente ${requiredClasses} clases prácticas en total.`;
      if (scheduleError) scheduleError.textContent = message;
      this.showModalAlert('error', message);
      this.goToModalStep(1);
      return;
    }
    const selectedBranchId = form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId || null;
    const selectedPracticalCycleId = schedulePlan.selections[0]?.cycleId || activeCalendar?.dataset.cycleId || null;
    const availableSchedules = schedulePending ? []
      : await this.getSchedulesForModal(selectedBranchId, preferredInstructorId, practicalStartDate || null, selectedPracticalCycleId);
    if (examOnly && !preferredInstructorId) {
      const scheduleError = document.getElementById('schedule-error');
      if (scheduleError) scheduleError.textContent = 'Selecciona el instructor para Solo examen.';
      this.showModalAlert('error', 'Selecciona el instructor para Solo examen.');
      this.goToModalStep(1);
      return;
    }
    const selectedCellsAreAvailable = schedulePending ? true : examOnly ? schedulePlan.selections.length === 1 : this.activatingReservation
      && String(preferredInstructorId) === String(this.activatingReservation.instructor_id)
      && schedulePlan.selections.every(selection => String(selection.cycleId) === String(this.activatingReservation.cycle_id))
      ? schedulePlan.selections.length > 0 && schedulePlan.selections.every(selection => String(selection.cycleId) === String(this.activatingReservation.cycle_id))
      : schedulePlan.selections.length > 0
      && schedulePlan.selections.every(selection => {
        const schedule = availableSchedules.find(item =>
          String(item.cycleId) === String(selection.cycleId)
          && item.time === selection.time);
        const dateAvailability = schedule?.availabilityByDate?.[selection.date];
        const visibleDates = Object.keys(schedule?.availabilityByDate || {}).sort();
        const continuesAfterVisibleCourse = Boolean(schedule && visibleDates.length
          && selection.date > visibleDates[visibleDates.length - 1]);
        return schedule && (continuesAfterVisibleCourse
          || (dateAvailability && Number(dateAvailability.available) > 0));
      });
    if (!schedulePending && (!scheduleId || !selectedCellsAreAvailable)) {
      const scheduleError = document.getElementById('schedule-error');
      if (scheduleError) scheduleError.textContent = 'Uno de los días y horas seleccionados ya no está disponible';
      this.showModalAlert('error', 'Uno de los días y horas seleccionados ya no está disponible.');
      this.goToModalStep(1);
      return;
    }
    if (!schedulePending && theorySchedule === 'por_confirmar' && !theoryConfirmationAccepted) {
      this.showTheoryConfirmationModal(() => form.requestSubmit(submitBtn));
      return;
    }
    schedulePlan.theorySchedule = schedulePending ? 'por_confirmar' : theorySchedule || 'por_confirmar';
    schedulePlan.theoryConfirmationAccepted = theoryConfirmationAccepted;
    schedulePlan.practicalMode = schedulePending ? 'classes' : examOnly ? 'exam_only' : 'classes';
    schedulePlan.preferredInstructorId = schedulePending ? null : preferredInstructorId;
    if (schedulePending) {
      schedulePlan.selections = [];
      schedulePlan.rotation = false;
    }
    const selectedScheduleModality = schedulePlan.selections[0]?.modality
      || document.querySelector(`.enrollment-calendar[data-cycle-id="${schedulePlan.selections[0]?.cycleId || ''}"]`)?.dataset?.modality
      || 'normal';
    schedulePlan.practicalStartDate = schedulePending ? null : practicalStartDate
      || (selectedScheduleModality === 'normal' ? schedulePlan.selections[0]?.practicalStartDate : null)
      || null;
    schedulePlan.practicalStartReason = practicalStartDate ? String(formData.get('practicalStartReason') || '').trim() : null;

    const shouldCollectPayment = formData.get('discountBenefit') !== 'SPONSORSHIP_PRIZE' && authService.can('PAYMENT_CREATE') && formData.get('collectPayment') === 'on';
    const discountAmount = Number(formData.get('discountAmount') || 0);
    const discountBenefit = String(formData.get('discountBenefit') || '');
    if (discountBenefit === 'BLACK_FRIDAY' && !isBlackFridayPromotionActive()) {
      this.showModalAlert('error', 'Black Friday solo está vigente del 27 al 30 de noviembre de 2026.');
      this.goToModalStep(1);
      return;
    }
    const selectedCourseOption = form.querySelector('[name="course_id"]')?.selectedOptions?.[0];
    const selectedCoursePrice = Number(selectedCourseOption?.dataset?.price || 0);
    const benefitCatalogType = selectedCourseOption?.dataset?.catalogType || selectedCourseOption?.dataset?.courseType;
    const benefitApplies = Boolean(discountBenefit && ['moto', 'carro'].includes(benefitCatalogType));
    if (discountBenefit && !benefitApplies) {
      this.showModalAlert('error', 'El convenio solo aplica a los cursos de Moto y Carro.');
      this.goToModalStep(1);
      return;
    }
    const minimumFinalAmount = benefitCatalogType === 'carro' && !benefitApplies ? 175 : 0;
    const maximumDiscount = Math.max(selectedCoursePrice - minimumFinalAmount, 0);
    const discountError = document.getElementById('payment-discount-error');
    if (discountError) discountError.textContent = '';
    if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > maximumDiscount) {
      const message = selectedCourseOption?.dataset?.courseType === 'carro'
        ? `El curso de automóvil no puede quedar por debajo de $175.00. Descuento máximo: $${maximumDiscount.toFixed(2)}.`
        : `El descuento debe estar entre $0 y $${maximumDiscount.toFixed(2)}.`;
      if (discountError) discountError.textContent = message;
      this.showModalAlert('error', message);
      this.goToModalStep(4);
      return;
    }
    if (shouldCollectPayment) {
      const amount = Number(formData.get('paymentAmount'));
      const method = formData.get('paymentMethod');
      const methodOption = document.querySelector('[name="paymentMethod"]')?.selectedOptions?.[0];
      const transferCheck = document.getElementById('student-transfer-payment');
      const transferReferenceInput = document.getElementById('student-transfer-reference-input');
      const reference = String(transferCheck?.checked ? (transferReferenceInput?.value || formData.get('paymentReference') || '') : (formData.get('paymentReference') || '')).trim();
      const isTransferMethod = String(method || '').toLowerCase().includes('transfer')
        || String(methodOption?.textContent || '').toLowerCase().includes('transferencia');
      const amountError = document.getElementById('payment-amount-error');
      const methodError = document.getElementById('payment-method-error');
      const transferReferenceError = document.getElementById('student-transfer-reference-error');
      if (amountError) amountError.textContent = '';
      if (methodError) methodError.textContent = '';
      if (transferReferenceError) transferReferenceError.textContent = '';
      if (!Number.isFinite(amount) || amount <= 0) {
        if (amountError) amountError.textContent = 'Ingresa un valor mayor a cero.';
        this.showModalAlert('error', 'Ingresa un valor de pago mayor a cero.');
        this.goToModalStep(4);
        return;
      }
      if (amount > selectedCoursePrice - discountAmount) {
        if (amountError) amountError.textContent = 'El valor recibido no puede superar el total después del descuento.';
        this.showModalAlert('error', 'El valor recibido no puede superar el total después del descuento.');
        this.goToModalStep(4);
        return;
      }
      if (!method) {
        if (methodError) methodError.textContent = 'Selecciona la forma de pago.';
        this.showModalAlert('error', 'Selecciona la forma de pago.');
        this.goToModalStep(4);
        return;
      }
      if (transferCheck?.checked && !reference) {
        if (transferReferenceError) transferReferenceError.textContent = 'Escribe el numero de comprobante.';
        this.showModalAlert('error', 'Escribe el numero de comprobante de la transferencia.');
        this.goToModalStep(2);
        transferReferenceInput?.focus();
        return;
      }
      if ((isTransferMethod || methodOption?.dataset.requiresReference === 'true') && !reference) {
        const referenceError = document.getElementById('payment-reference-error');
        if (referenceError) referenceError.textContent = 'Ingresa el numero de comprobante.';
        this.showModalAlert('error', 'Ingresa el numero de comprobante de la transferencia.');
        this.goToModalStep(4);
        return;
      }
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creando estudiante...';
    }

    const topTransferReference = !authService.can('PAYMENT_CREATE') && topTransferCheck?.checked
      ? String(topTransferReferenceInput?.value || '').trim()
      : '';
    const topTransferAmount = topTransferReference ? Number(topTransferAmountInput?.value || 0) : 0;
    const registrationNotes = [
      this.getVisibleRegistrationNotes(),
      topTransferReference ? `Transferencia declarada. Comprobante: ${topTransferReference}` : '',
    ].filter(Boolean).join('\n');

    const registrationUserId = authService.getCurrentUser()?.userId;
    const result = await StudentService.createStudent({
      firstName: formData.get('firstName'),
      lastName: formData.get('lastName'),
      cedula: formData.get('cedula'),
      birthDate: formData.get('birthDate'),
      email: formData.get('email'),
      phone: formData.get('phone'),
      address: formData.get('address'),
      bloodType: formData.get('bloodType'),
      nationality: formData.get('nationality'),
      pickupBranchId: formData.get('pickupBranchId'),
      course_id: formData.get('course_id'),
      schedulePlan,
      schedulePending,
      disabilityPercentage: selectedCatalogType === 'tipo-f' ? disabilityPercentage : null,
      city_id: this.modalLocationCatalog?.branches?.find(branch => String(branch.id) === String(selectedBranchId))?.city_id || formData.get('city_id'),
      branch_id: selectedBranchId || authService.getEffectiveBranchId() || null,
      branch: formData.get('branch'),
      referredByUserId: formData.get('referredByUserId') || null,
      discountBenefit: discountBenefit || null,
      comboSize: discountBenefit==='COMBO'?Number(formData.get('comboSize')):null,
      reservationId: this.activatingReservation?.id || null,
      discount: discountAmount,
      notes: registrationNotes,
      registrationTransfer: topTransferReference ? {
        amount: topTransferAmount,
        reference: topTransferReference,
      } : null,
    });

    if (!result.success) {
      this.showModalAlert('error', result.error || 'No se pudo registrar el estudiante');
      this.restoreSubmitButton(submitBtn);
      return;
    }

    const student = result.data;
    let registrationStage = 'documents';

    try {
      const tasks = [];
      const addFile = (type, name, source, extra = {}) => {
        if (typeof source === 'string' ? Boolean(source) : source?.size > 0) tasks.push({ type, name, source, ...extra });
      };
      const addSides = (type, name, doc) => {
        if (doc.hasMobile) addFile(type, name, doc.mobileFileUrl);
        else if (doc.hasPdf) addFile(type, name, doc.pdfFile);
        else if (doc.hasImages) tasks.push({ type, name, images: [doc.frontFile, doc.backFile] });
      };
      if (registrationDocumentsUrl || hasRegistrationPdf) {
        addFile('registro_documentos', 'Cedula y carnet de tipo sanguineo', registrationDocumentsUrl || registrationDocumentsPdf,
          { includesBloodCard: registrationDocumentsUrl ? formData.get('registrationDocumentsMobileIncludesBloodCard') === 'true' : true });
      } else {
        addSides('cedula', 'Cedula de identidad', cedulaDoc);
        addSides('carnet_tipo_sangre', 'Carnet de tipo sanguineo', bloodTypeCardDoc);
      }
      // Keep the certificate after identity, including on a retry.
      if (formData.get('cedulaIndicatesBachiller')) tasks.push({ type: 'certificado_bachiller', name: 'Confirmacion de bachiller en cedula', cedulaIndicatesBachiller: true });
      else addFile('certificado_bachiller', 'Certificado de estudio', formData.get('certificadoBachillerMobileFileUrl') || formData.get('certificadoBachillerFile'));
      if (selectedCatalogType === 'tipo-f') addFile('certificado_discapacidad', 'Certificado de discapacidad', disabilityCertificate);
      if (tasks.length) {
        const jobId = await registrationUploadQueue.enqueue({ studentId: student.id, userId: registrationUserId,
          studentName: [formData.get('firstName'), formData.get('lastName')].filter(Boolean).join(' '), tasks });
        void registrationUploadQueue.run(jobId);
      }
      if (submitBtn) submitBtn.textContent = schedulePending ? 'Finalizando registro...' : 'Reservando horario...';
      if (!student.scheduleReserved && !schedulePending) registrationStage = 'instructor';
      const scheduleReservation = student.scheduleReserved ? {instructor:student.assignedInstructor}
        : schedulePending ? null
          : await this.selectStudentSchedule(student.id, scheduleId, {...schedulePlan,enrollmentId:student.enrollment_id});
      student.schedulePending = schedulePending || Boolean(student.schedulePending);
      student.assignedInstructor = scheduleReservation?.instructor || null;
      // ================================================================
      // REGLA PROTEGIDA: CIERRE OBLIGATORIO DEL MODAL DE NUEVO ESTUDIANTE
      // No mover, eliminar ni condicionar este cierre. Cuando el servidor
      // confirma el horario, el modal debe cerrarse antes de ejecutar pagos,
      // notificaciones o cualquier otra tarea secundaria.
      // Prueba: frontend/tests/student-registration-modal.test.mjs
      // ================================================================
      this.closeStudentModal();
      const registrationModal = document.getElementById('student-modal-overlay');
      if (registrationModal) {
        registrationModal.classList.remove('active');
        registrationModal.setAttribute('aria-hidden', 'true');
        registrationModal.style.display = 'none';
      }
    } catch (error) {
      if (registrationStage === 'instructor' && !student.scheduleReserved) {
        await this.showRegisteredWithoutInstructor(student.id);
        return;
      }
      this.showModalAlert('error', error.message || 'El estudiante se registró, pero hubo un problema guardando documentos u horario.');
      this.restoreSubmitButton(submitBtn);
      return;
    }


    if (student.registration_transfer_id) {
      const { showTransferReceipt } = await import('../../services/TransferReceipt.js');
      await showTransferReceipt(student.registration_transfer_id);
    }
    if (shouldCollectPayment) {
      if (submitBtn) submitBtn.textContent = 'Registrando pago...';
      const paymentResult = await PaymentService.registerPayment({
        studentId: student.id,
        enrollmentId: student.enrollment_id,
        cedula: student.cedula || student.identification || formData.get('cedula'),
        amount: formData.get('paymentAmount'),
        cardBatch: formData.get('paymentCardBatch') || formData.get('cardBatch'),
        method: formData.get('paymentMethod'),
        reference: document.getElementById('student-transfer-payment')?.checked
          ? document.getElementById('student-transfer-reference-input')?.value
          : formData.get('paymentReference'),
        cashier: authService.getCurrentUser()?.name || 'Secretaría de sucursal',
        // Actualiza la lista solamente después de cerrar este modal.
        notify: false,
      });
      if (!paymentResult.success) {
        this.showModalAlert(
          'error',
          `El estudiante se registró${student.schedulePending ? ' con el horario práctico pendiente' : ' y su horario quedó registrado'}, pero el pago quedó pendiente: ${paymentResult.error || 'no se pudo completar el cobro'}.`
        );
        if (submitBtn) submitBtn.textContent = 'Registro guardado';
        setTimeout(() => {
          const url = `/student-profile/${student.id}`;
          window.history.pushState(null, null, url);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, 5000);
        return;
      }
    }

    try {
      NotificationService.createNotification(
        student.id,
        'Registro Completado',
        student.schedulePending
          ? 'El registro fue completado. El horario práctico quedó pendiente de asignar desde el perfil del estudiante.'
          : 'La inscripcion y el horario quedaron guardados. Consulta el estado de los documentos en tus notificaciones.',
        'info'
      );
    } catch (error) {
      console.warn('El registro terminó, pero no se pudo crear la notificación local:', error);
    }

    if (student.access?.created) {
      this.showStudentAccess(student);
      if (shouldCollectPayment) PaymentService.notifyPaymentChanged();
    } else {
      this.showModalAlert('success', shouldCollectPayment
        ? student.schedulePending
          ? 'Estudiante y pago registrados. El horario práctico quedó pendiente; podrás asignarlo desde su perfil.'
          : 'Estudiante, horario y pago registrados exitosamente'
        : student.schedulePending
          ? 'Estudiante registrado. El horario práctico quedó pendiente; podrás asignarlo desde su perfil.'
          : 'Estudiante registrado exitosamente');
      if (shouldCollectPayment) PaymentService.notifyPaymentChanged();
      setTimeout(() => {
        const url = `/student-profile/${student.id}`;
        window.history.pushState(null, null, url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, 5000);
    }
  }

  async collectStudentRecordEdit(form, formData) {
    const context = this.recordEditContext;
    const student = context.student;
    const branchId = form.elements.branch?.selectedOptions?.[0]?.dataset?.branchId || student.branch_id;
    const personal = {
      identification: formData.get('cedula'), firstName: formData.get('firstName'),
      lastName: formData.get('lastName'), birthDate: formData.get('birthDate') || null,
      email: formData.get('email') || null, phone: formData.get('phone') || null,
      address: formData.get('address') || null, bloodType: formData.get('bloodType') || null, nationality: formData.get('nationality') || null,
      city_id: formData.get('city_id') || student.city_id,
      branch_id: branchId, pickupBranchId: formData.get('pickupBranchId') || student.pickup_branch_id || null,
      referredByUserId: formData.get('referredByUserId') || null,
      notes: form.querySelector('.regular-enrollment-observations-field [name="notes"]')?.value.trim() || null,
    };
    if (context.canFinance) personal.discountBenefit = formData.get('discountBenefit') || null;
    if (context.canFinance) personal.comboSize=personal.discountBenefit==='COMBO'?Number(formData.get('comboSize')):null;
    const typeF = form.elements.course_id?.selectedOptions?.[0]?.dataset?.catalogType === 'tipo-f';
    if (form.elements.disabilityPercentage && !form.elements.disabilityPercentage.disabled
      && (typeF || student.disability_percentage != null)) {
      personal.disabilityPercentage = formData.get('disabilityPercentage') || null;
    }
    const payload = { revision: context.revision, personal, documents: [] };
    if (student.status === 'inhabilitado' && context.enrollments.length) payload.reactivate = true;
    const enrollment = context.enrollments[0];
    if (enrollment) {
      let plan;
      try { plan = JSON.parse(form.elements.schedulePlan?.value || '{}'); }
      catch (_) { throw new Error('El horario seleccionado no es valido'); }
      const original = context.assignments.map(item => `${item.cycleId}|${item.date}|${item.time.replace(/\s/g, '')}`).sort();
      const selected = (plan.selections || []).map(item => `${item.cycleId}|${item.date}|${String(item.time).replace(/\s/g, '')}`).sort();
      const oldInstructor = context.assignments[0]?.instructorId || context.exam?.instructor_id;
      const selectedCalendar = [...form.querySelectorAll('.enrollment-calendar')]
        .find(calendar => calendar.style.display !== 'none'
          && calendar.dataset.cycleId === plan.selections?.[0]?.cycleId);
      const newInstructor = this.getCalendarInstructorButton(selectedCalendar)?.dataset.courseInstructorId
        || plan.preferredInstructorId || this.scheduleInstructorFilterId
        || form.elements.preferredInstructorId?.value || oldInstructor;
      const newCourse = form.elements.course_id?.value || enrollment.course_id;
      const oldTheory = enrollment.theory_modality === 'presencial_intensivo'
        ? String(enrollment.theory_start_time || '').startsWith('13') ? 'presencial_intensivo_13' : 'presencial_intensivo_08'
        : enrollment.theory_modality || 'por_confirmar';
      const theory = form.querySelector('[name="theorySchedule"]:checked')?.value || oldTheory;
      const academicChanged = Boolean(payload.reactivate) || newCourse !== enrollment.course_id || branchId !== student.branch_id
        || newInstructor !== oldInstructor || JSON.stringify(selected) !== JSON.stringify(original) || theory !== oldTheory;
      if (academicChanged) {
        if (!context.canSchedule) throw new Error('No tienes permiso para cambiar el curso u horario');
        if (!plan.selections?.length || !newInstructor) throw new Error('Selecciona el nuevo horario e instructor');
        if (newCourse !== enrollment.course_id && selected[0] === original[0]) {
          throw new Error('Selecciona un horario del nuevo curso');
        }
        payload.academic = { courseId: newCourse, theorySelection: theory,
          schedulePlan: { ...plan, preferredInstructorId: newInstructor,
            practicalStartDate: plan.selections[0]?.practicalStartDate || plan.practicalStartDate || null,
            practicalMode: formData.get('practicalMode') || plan.practicalMode || 'classes' } };
      }
      if (context.canFinance && context.payment && form.elements.discountAmount) {
        const coursePrice = newCourse === enrollment.course_id
          ? Number(context.payment.total)
          : Number(form.elements.course_id?.selectedOptions?.[0]?.dataset?.price || enrollment.course_price);
        const finalAmount = coursePrice - Number(form.elements.discountAmount.value || 0);
        if (newCourse === enrollment.course_id && finalAmount !== Number(context.payment.final_amount)) {
          payload.finance = { finalAmount };
        }
        if (formData.get('collectPayment') === 'on') {
          payload.newPayment = { amount: Number(formData.get('paymentAmount')),
            method: formData.get('paymentMethod'), reference: formData.get('paymentReference'),
            cardBatch: formData.get('paymentCardBatch'), transferDate: formData.get('paymentTransferDate') };
        }
      }
    }
    const addDocument = async (type, file, name) => {
      if (!file?.name) return;
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) throw new Error('Carga documentos PDF, JPG o PNG');
      payload.documents.push({ type, name: name || file.name, fileUrl: await this.readFileAsDataUrl(file) });
    };
    const packageFile = formData.get('registrationDocumentsPdfFile');
    const packageUrl = formData.get('registrationDocumentsMobileFileUrl');
    if (packageFile?.name || String(packageUrl || '').startsWith('data:')) {
      payload.documents.push({ type: 'registro_documentos', name: 'Cedula y carnet de tipo sanguineo',
        fileUrl: packageFile?.name ? await this.readFileAsDataUrl(packageFile) : packageUrl,
        includesBloodCard: formData.get('registrationDocumentsMobileIncludesBloodCard') !== 'false' });
    } else {
      for (const [prefix, type] of [['cedula', 'cedula'], ['bloodTypeCard', 'carnet_tipo_sangre']]) {
        const pdf = formData.get(`${prefix}PdfFile`);
        const front = formData.get(`${prefix}FrontFile`);
        const back = formData.get(`${prefix}BackFile`);
        const mobileUrl = formData.get(`${prefix}MobileFileUrl`);
        if (pdf?.name) await addDocument(type, pdf);
        else if (String(mobileUrl || '').startsWith('data:')) payload.documents.push({ type, name: type, fileUrl: mobileUrl });
        else if (front?.name || back?.name) {
          if (!front?.name || !back?.name) throw new Error('Adjunta el frente y reverso del documento');
          const blob = await this.createScanPdf(front, back, type);
          payload.documents.push({ type, name: `${type}.pdf`, fileUrl: await this.readFileAsDataUrl(blob) });
        }
      }
    }
    const certificate = [...form.querySelectorAll('[name="certificadoBachillerFile"]')]
      .map(input => input.files?.[0]).find(file => file?.name);
    const certificateUrl = formData.get('certificadoBachillerMobileFileUrl');
    if (certificate?.name) await addDocument('certificado_bachiller', certificate);
    else if (String(certificateUrl || '').startsWith('data:')) payload.documents.push({ type: 'certificado_bachiller', name: 'Certificado de bachiller', fileUrl: certificateUrl });
    await addDocument('certificado_discapacidad', formData.get('certificadoDiscapacidadFile'));
    const hadBachillerByCedula = /cedula indica bachiller/i.test(
      context.documents.find(item => item.type === 'certificado_bachiller')?.observations || '');
    const replacedCedula = payload.documents.some(item => item.type === 'cedula' || item.type === 'registro_documentos');
    if (formData.get('cedulaIndicatesBachiller') === 'on' && (!hadBachillerByCedula || replacedCedula)
      && !payload.documents.some(item => item.type === 'certificado_bachiller')) {
      payload.cedulaIndicatesBachiller = true;
    }
    if (payload.documents.reduce((sum, item) => sum + item.fileUrl.length, 0) > 14 * 1024 * 1024) {
      throw new Error('Los documentos seleccionados superan el limite de 10 MB');
    }
    return payload;
  }

  async handleStudentRecordEditSubmit(form, formData, submitBtn) {
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Revisando...';
    try {
      const payload = await this.collectStudentRecordEdit(form, formData);
      const response = await ApiService.previewStudentEdit(this.editStudentId, payload);
      if (!response.success) throw new Error(response.error || 'No se pudieron revisar los cambios');
      this.showStudentRecordEditReview(payload, response.data);
    } catch (error) {
      this.showModalAlert('error', error.data?.error?.message || error.message || 'No se pudieron revisar los cambios');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Revisar cambios';
    }
  }

  showStudentRecordEditReview(payload, preview) {
    document.getElementById('student-record-edit-review')?.remove();
    const layer = document.createElement('div');
    layer.id = 'student-record-edit-review';
    layer.className = 'branch-modal-backdrop student-registration-result-backdrop';
    layer.innerHTML = `<section class="branch-modal student-registration-result student-record-edit-review-dialog" role="dialog" aria-modal="true"
      aria-labelledby="student-edit-review-title" style="display:block;align-self:center;flex:none;width:min(760px,calc(100vw - 24px));height:auto;min-height:0;max-height:85vh;overflow:auto">
      <h2 id="student-edit-review-title">Has realizado estos cambios</h2>
      <div style="overflow-x:auto"><table><thead><tr><th>Dato</th><th>Antes</th><th>Ahora</th></tr></thead><tbody>${preview.changes.map(change =>
        `<tr><th>${escapeHtml(change.field)}</th><td>${escapeHtml(change.before ?? 'Sin dato')}</td><td>${escapeHtml(change.after ?? 'Sin dato')}</td></tr>`).join('')}</tbody></table></div>
      <p style="margin-top:20px">¿Quieres confirmar y guardar estos cambios?</p>
      <div role="alert" data-edit-error hidden></div>
      <div style="display:flex;justify-content:flex-end;gap:12px;margin-top:20px;flex-wrap:wrap">
        <button type="button" class="btn btn-secondary" data-back>Volver a editar</button>
        <button type="button" class="btn btn-primary" data-confirm>Confirmar y guardar</button>
      </div></section>`;
    document.body.appendChild(layer);
    layer.querySelector('[data-back]').onclick = () => layer.remove();
    layer.querySelector('[data-confirm]').onclick = async () => {
      const confirm = layer.querySelector('[data-confirm]');
      const errorHost = layer.querySelector('[data-edit-error]');
      confirm.disabled = true;
      confirm.textContent = 'Guardando...';
      try {
        const result = await ApiService.saveStudentEdit(this.editStudentId, {
          payload, confirmationToken: preview.confirmationToken,
        });
        if (!result.success) throw new Error(result.error || 'No se pudo guardar el expediente');
        layer.remove();
        this.closeStudentModal();
      } catch (error) {
        errorHost.textContent = error.data?.error?.message || error.message || 'No se pudieron guardar los cambios';
        errorHost.hidden = false;
        confirm.disabled = false;
        confirm.textContent = 'Confirmar y guardar';
      }
    };
    layer.querySelector('[data-confirm]').focus();
  }

  async handleTemporaryReservationSubmit(form, formData, submitBtn) {
    const schedulePlan=this.parseSchedulePlan(formData.get('schedulePlan'));
    const instructorId=formData.get('preferredInstructorId')||document.querySelector('#student-schedule-calendar .schedule-instructor-preview.available:not([hidden])')?.dataset.instructorId||'';
    const branchId=form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId||null;
    const normalizePendingTheorySchedule=value=>{const normalized=String(value||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');if(!normalized)return'por_confirmar';if(['por_confirmar','por_asignar','por_definir','pendiente','teoria_por_confirmar','teoria_por_asignar','teoria_pendiente'].includes(normalized))return'por_confirmar';if(normalized.includes('por_')&&(normalized.includes('confirmar')||normalized.includes('asignar')||normalized.includes('definir')))return'por_confirmar';return value;};
    const theorySchedule=normalizePendingTheorySchedule(formData.get('theorySchedule'));
    if(!instructorId){this.showModalAlert('error','Selecciona el instructor que reservará el cupo.');this.goToModalStep(1);return;}
    if(!formData.get('scheduleId')||!schedulePlan.selections.length){this.showModalAlert('error','Selecciona un horario disponible.');this.goToModalStep(1);return;}
    schedulePlan.preferredInstructorId=instructorId;schedulePlan.theorySchedule=theorySchedule||'por_confirmar';
    if(submitBtn){submitBtn.disabled=true;submitBtn.textContent='Reservando cupo...';}
    const result=await StudentService.createTemporaryReservation({
      identification:formData.get('cedula'),firstName:formData.get('firstName'),lastName:formData.get('lastName'),
      birthDate:formData.get('birthDate'),email:formData.get('email'),phone:formData.get('phone'),address:formData.get('address'),
      bloodType:formData.get('bloodType'),nationality:formData.get('nationality'),pickupBranchId:formData.get('pickupBranchId'),cityId:this.currentBranchRecord?.city_id||formData.get('city_id'),branchId,registrationBranchId:authService.getCurrentUser()?.branch_id||null,courseId:formData.get('course_id'),
      instructorId,referredByUserId:formData.get('referredByUserId')||null,notes:this.getVisibleRegistrationNotes(),schedulePlan,
      reservationDays:this.temporaryReservationDays||2,
    });
    if(!result.success){this.showModalAlert('error',result.error||'No se pudo reservar el cupo.');this.restoreSubmitButton(submitBtn);return;}
    this.temporaryReservationMode=false;
    this.showModalAlert('success',`Cupo reservado correctamente por ${this.temporaryReservationDays||2} días. No se creó el estudiante ni se registró un pago.`);
    setTimeout(()=>{window.history.pushState(null,null,'/students?status=reservado');window.dispatchEvent(new PopStateEvent('popstate'));},1800);
  }

  async handleAdditionalPracticeSubmit(form, formData, submitBtn) {
    if (!this.additionalPracticeResolved) {
      this.showModalAlert('error', 'Primero busca la cédula para comprobar si la persona ya existe.');
      this.goToModalStep(2);
      return;
    }
    const documentFile = formData.get('additionalPracticeDocumentsFile');
    const mobileDocumentUrl = formData.get('additionalPracticeMobileFileUrl');
    const hasMobileDocument = typeof mobileDocumentUrl === 'string' && mobileDocumentUrl.startsWith('data:application/pdf');
    const instructorId = this.additionalPracticeCalendarInstructor;
    const vehicleType = form.querySelector('#additional-practice-course-preview')?.value;
    const selections = [...(this.additionalPracticeSelections || [])].sort((a,b) => a.date.localeCompare(b.date));
    const sessions = selections.map(item => ({date:item.date,start_time:String(item.time || '').match(/\d{1,2}:\d{2}/)?.[0] || ''}));
    const days = sessions.length;
    const selectedDates = sessions.map(item=>item.date);
    const dailyTime = sessions[0]?.start_time;
    const branchId = form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId || authService.getEffectiveBranchId();
    const hasDocumentFile = Boolean(documentFile && documentFile.size > 0);
    if (!hasMobileDocument && (hasDocumentFile || mobileDocumentUrl) && !this.isPdfFile(documentFile) && !this.isImageFile(documentFile)) {
      this.showModalAlert('error', 'Selecciona un PDF o toma una foto del documento.');
      this.goToModalStep(3);
      return;
    }
    if (!instructorId || !['carro','moto'].includes(vehicleType) || days < 3 || days > 8 || sessions.some(item=>!item.start_time)) {
      this.showModalAlert('error', 'Selecciona un instructor y entre 3 y 8 días de práctica.');
      this.goToModalStep(1);
      return;
    }
    try {
      const availability = await ApiService.previewAdditionalPracticeSchedule({
        branch_id:branchId,instructor_id:instructorId,vehicle_type:vehicleType,sessions,
        student_id:this.additionalPracticeStudent?.id || null,
      });
      if (!availability.success || !availability.data?.available) throw new Error(
        availability.data?.conflicts?.length ? 'El horario ya está ocupado en: '+availability.data.conflicts.join(', ') : 'No se pudo validar el horario.');
    } catch(error) {
      this.showModalAlert('error',error.message || 'No se pudo validar el horario.');
      this.goToModalStep(1);
      return;
    }
    const collectPayment = authService.can('PAYMENT_CREATE') && formData.get('collectPayment') === 'on';
    const method = collectPayment ? formData.get('paymentMethod') : 'pendiente';
    if (collectPayment && !method) {
      const methodError = document.getElementById('payment-method-error');
      if (methodError) methodError.textContent = 'Selecciona la forma de pago.';
      this.showModalAlert('error', 'Selecciona la forma de pago.');
      this.goToModalStep(4);
      return;
    }
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Guardando prácticas...'; }

    let student = this.additionalPracticeStudent;
    if (!student) {
      const creation = await StudentService.createStudent({
        firstName: formData.get('firstName'), lastName: formData.get('lastName'), cedula: formData.get('cedula'),
        birthDate: formData.get('birthDate'), email: formData.get('email'), phone: formData.get('phone'),
        address: formData.get('address'), nationality: formData.get('nationality'), bloodType: 'N/D', city_id: formData.get('city_id'), branch: formData.get('branch'),
        registrationType: 'ADDITIONAL_PRACTICE',
        referredByUserId: formData.get('referredByUserId') || null,
        notes: this.getVisibleRegistrationNotes(),
      });
      if (!creation.success) { this.showModalAlert('error', creation.error || 'No se pudo registrar la persona.'); this.restoreSubmitButton(submitBtn); return; }
      student = creation.data;
    }
    try {
      const documentTitle = this.additionalPracticeStudent
        ? 'Licencia para prácticas adicionales'
        : 'Cédula y licencia para prácticas adicionales';
      if (hasMobileDocument) {
        await this.uploadModalDocumentFromDataUrl(student.id, 'licencia', mobileDocumentUrl, documentTitle);
      } else if (hasDocumentFile) {
        let documentToUpload = documentFile;
        if (this.isImageFile(documentFile)) {
          const pdfBlob = await this.createSinglePhotoPdf(documentFile, 'Documento para prácticas adicionales');
          documentToUpload = new File([pdfBlob], `practicas-adicionales-${student.id}.pdf`, { type: 'application/pdf', lastModified: Date.now() });
        }
        await this.uploadModalDocument(student.id, 'licencia', documentToUpload, documentTitle);
      }
      const practice = await StudentService.createAdditionalPractice(student.id, {
        branch_id: form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId || authService.getEffectiveBranchId(),
        instructor_id: instructorId, number_of_days: days,
        vehicle_type: vehicleType, sessions,
        schedule_dates: selectedDates,
        start_date: selectedDates[0], daily_start_time: dailyTime, payment_method: method,
        customer_type: this.isFormerAdditionalPracticeStudent() ? 'FORMER_STUDENT' : 'EXTERNAL',
        former_student_declared: !this.additionalPracticeStudent?.former_student && this.isFormerAdditionalPracticeStudent(),
        referred_by_user_id: formData.get('referredByUserId') || null,
        notes: this.getVisibleRegistrationNotes(),
      });
      if (!practice.success) throw new Error(practice.error || 'No se pudo registrar la práctica adicional.');
      if (practice.data?.access?.created) student.access = practice.data.access;
    } catch (error) {
      this.showModalAlert('error', error.message || 'No se pudo completar el registro de prácticas.');
      this.restoreSubmitButton(submitBtn);
      return;
    }
    if (student.access?.created) {
      this.showStudentAccess(student);
      return;
    }
    this.showModalAlert('success', `Prácticas registradas por ${days} días. Total: $${days === 8 ? 136 : days * (this.isFormerAdditionalPracticeStudent() ? 17 : 20)}.`);
    setTimeout(() => {
      window.history.pushState(null, null, `/student-profile/${student.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, 5000);
  }

  async handleLicenseRenewalSubmit(form, formData, submitBtn) {
    const branchId = form.querySelector('[name="branch"]')?.selectedOptions?.[0]?.dataset?.branchId;
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Registrando renovación...'; }
    const result = await StudentService.createLicenseRenewal({
      identification: formData.get('cedula'), firstName: formData.get('firstName'), lastName: formData.get('lastName'),
      birthDate: formData.get('birthDate'), email: formData.get('email'), phone: formData.get('phone'),
      address: formData.get('address'), nationality: formData.get('nationality'), city_id: formData.get('city_id'), branch_id: branchId,
      notes: this.getVisibleRegistrationNotes(),
    });
    if (!result.success) {
      this.showModalAlert('error', result.error || 'No se pudo registrar la renovación de licencia.');
      this.restoreSubmitButton(submitBtn);
      return;
    }
    this.showModalAlert('success', 'Renovación de licencia registrada correctamente.');
    setTimeout(() => { window.history.pushState(null, null, '/students'); window.dispatchEvent(new PopStateEvent('popstate')); }, 1500);
  }

  parseSchedulePlan(value) {
    try {
      const parsed = JSON.parse(value || '{}');
      return {
        rotation: Boolean(parsed.rotation),
        selections: Array.isArray(parsed.selections) ? parsed.selections : [],
        preferredInstructorId: parsed.preferredInstructorId || null,
      };
    } catch (error) {
      return { rotation: false, selections: [] };
    }
  }

  validateTwoSideDocument(formData, prefix, errorId, required) {
    const pdfFile = formData.get(`${prefix}PdfFile`);
    const frontFile = formData.get(`${prefix}FrontFile`);
    const backFile = formData.get(`${prefix}BackFile`);
    const mobileFileUrl = formData.get(`${prefix}MobileFileUrl`);
    const error = document.getElementById(errorId);
    if (error) error.textContent = '';

    const hasMobile = typeof mobileFileUrl === 'string' && mobileFileUrl.startsWith('data:application/pdf');
    const hasPdf = this.isPdfFile(pdfFile);
    const hasFront = this.isImageFile(frontFile);
    const hasBack = this.isImageFile(backFile);
    const hasImages = hasFront && hasBack;
    const hasPartialImages = hasFront || hasBack;

    if (required && !hasMobile && !hasPdf && !hasImages) {
      if (error) error.textContent = 'Sube el PDF o las imágenes frontal y reverso.';
      this.showModalAlert('error', 'Sube el PDF o las imágenes frontal y reverso.');
      this.goToModalStep(3);
      return { valid: false };
    }

    if (!hasPdf && hasPartialImages && !hasImages) {
      if (error) error.textContent = 'Para generar el PDF debes subir frontal y reverso.';
      this.showModalAlert('error', 'Para generar el PDF debes subir las imágenes frontal y reverso.');
      this.goToModalStep(3);
      return { valid: false };
    }

    return { valid: true, hasMobile, mobileFileUrl, hasPdf, hasImages, pdfFile, frontFile, backFile };
  }

  async saveTwoSideDocument(studentId, type, doc, filename, title) {
    if (!doc.hasMobile && !doc.hasPdf && !doc.hasImages) return;
    if (doc.hasMobile) {
      await this.uploadModalDocumentFromDataUrl(studentId, type, doc.mobileFileUrl, title);
      return;
    }
    if (doc.hasPdf) {
      await this.uploadModalDocument(studentId, type, doc.pdfFile, title);
      return;
    }
    const pdfBlob = await this.createScanPdf(doc.frontFile, doc.backFile, title);
    const pdfFile = new File([pdfBlob], filename, { type: 'application/pdf', lastModified: Date.now() });
    await this.uploadModalDocument(studentId, type, pdfFile, title);
  }

  async uploadModalDocumentFromDataUrl(studentId, type, fileUrl, name) {
    const response = await ApiService.createDocument(studentId, { type, name, fileUrl }, { compact: true });
    if (!response.success) throw new Error(response.error || `No se pudo guardar ${name}`);
  }

  async uploadRegistrationDocumentPackage(studentId, source, includesBloodCard = true) {
    const fileUrl = typeof source === 'string' ? source : await this.readFileAsDataUrl(source);
    if (fileUrl.length > 12 * 1024 * 1024) {
      throw new Error('El PDF combinado es demasiado grande. El máximo permitido es 9 MB.');
    }
    const response = await ApiService.createDocument(studentId, {
      type: 'registro_documentos',
      name: includesBloodCard ? 'Cédula y carnet de tipo sanguíneo' : 'Cédula de identidad',
      fileUrl,
      includesBloodCard,
    }, { compact: true });
    if (!response.success) throw new Error(response.error || 'No se pudo guardar el PDF combinado');
  }

  async uploadModalDocument(studentId, type, file, name) {
    if (!file || !file.name) return;
    const fileUrl = await this.readFileAsDataUrl(file);
    const response = await ApiService.createDocument(studentId, { type, name: name || file.name, fileUrl }, { compact: true });
    if (!response.success) throw new Error(response.error || `No se pudo guardar ${name || file.name}`);
  }

  async selectStudentSchedule(studentId, scheduleId, schedulePlan = null) {
    const hasCycleSelection = Array.isArray(schedulePlan?.selections)
      && schedulePlan.selections.some(selection => Boolean(selection?.cycleId));
    if (String(scheduleId).startsWith('cycle:') || hasCycleSelection) {
      const response = await ApiService.reserveCourseCycleSchedule({ studentId, enrollmentId:schedulePlan?.enrollmentId || null,schedulePlan });
      if (!response.success) throw new Error(response.error || 'No se pudo reservar el cupo del curso');
      try { NotificationService.notifyScheduleSelected(studentId); }
      catch (error) { console.warn('El horario se guardó, pero no se pudo crear la notificación local:', error); }
      return response.data || null;
    }

    try {
      const response = await ApiService.selectSchedule(scheduleId, studentId);
      if (!response.success) throw new Error(response.error || 'No se pudo seleccionar el horario');
    } catch (error) {
      const fallback = ScheduleService.selectSchedule(studentId, scheduleId);
      if (!fallback.success) throw new Error(fallback.error || 'No se pudo seleccionar el horario');
      await StudentService.updateStudentStatus(studentId, 'horario_seleccionado');
    }
    try { NotificationService.notifyScheduleSelected(studentId); }
    catch (error) { console.warn('El horario se guardó, pero no se pudo crear la notificación local:', error); }
    return null;
  }

  async showRegisteredWithoutInstructor(studentId) {
    // Creation was confirmed. Closing prevents a second submission of the same registration.
    this.closeStudentModal();
    let message = 'El estudiante se registró, pero no se pudo confirmar la asignación del instructor. Revisa su expediente.';
    try {
      const result = await ApiService.getStudentSchedule(studentId);
      if (result.success) {
        message = result.data?.assignment_id
          ? 'El estudiante se registró. Se encontró un horario guardado; revisa el instructor en su expediente.'
          : 'El estudiante se registró, pero no se le asignó un instructor.';
      }
    } catch (_) { /* A lost response does not prove that the assignment failed. */ }
    this.showModalAlert('warning', message);
    const layer = document.getElementById('student-registration-result-modal');
    const title = layer?.querySelector('#student-result-title');
    if (title) title.textContent = 'Estudiante registrado';
    const content = layer?.querySelector('.student-registration-result');
    if (content) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn btn-primary'; button.textContent = 'Abrir expediente';
      button.addEventListener('click', () => {
        layer.remove(); document.body.style.overflow = '';
        window.history.pushState(null, null, '/student-profile/' + encodeURIComponent(studentId));
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      content.appendChild(button);
    }
    window.dispatchEvent(new CustomEvent('erp:dataChanged', { detail: { collection: 'students', studentId } }));
  }

  showModalAlert(type, message) {
    const isSuccess = type === 'success';
    if (isSuccess) this.closeStudentModal();

    const alert = document.getElementById('student-modal-alert');
    if (alert && !isSuccess) {
      alert.className = `alert alert-${type}`;
      alert.innerHTML = `<div class="alert-content">${message}</div>`;
      alert.style.display = 'flex';
    }

    document.getElementById('student-registration-result-modal')?.remove();
    const layer = document.createElement('div');
    layer.id = 'student-registration-result-modal';
    layer.className = 'branch-modal-backdrop student-registration-result-backdrop';
    layer.innerHTML = `
      <section class="branch-modal student-registration-result" role="alertdialog" aria-modal="true" aria-labelledby="student-result-title" style="max-width:460px;text-align:center;">
        <button type="button" class="student-registration-success__close" data-close-student-result aria-label="Cerrar mensaje">&times;</button>
        <div style="font-size:44px;margin-bottom:12px;">${isSuccess ? '✓' : '!'}</div>
        <h2 id="student-result-title">${isSuccess ? 'Registro exitoso' : 'No se pudo completar el registro'}</h2>
        <p style="margin:12px 0 18px;">${message}</p>
      </section>`;
    document.body.appendChild(layer);
    document.body.style.overflow = 'hidden';
    const closeResult = () => {
      layer.remove();
      if (isSuccess) this.closeStudentModal();
      else document.body.style.overflow = '';
    };
    layer.querySelector('[data-close-student-result]')?.addEventListener('click', closeResult);
    layer.querySelector('[data-close-student-result]')?.focus();
  }

  showStudentAccess(student) {
    this.closeStudentModal();
    document.getElementById('student-registration-result-modal')?.remove();
    const layer = document.createElement('div');
    layer.id = 'student-registration-result-modal';
    layer.className = 'branch-modal-backdrop student-registration-result-backdrop';
    const instructorSummary = student.assignedInstructor?.name
      ? `<div class="student-registration-success__notice"><strong>Instructor asignado</strong><small>${escapeHtml(student.assignedInstructor.name)}</small></div>`
      : '';
    const registrationSummary = student.schedulePending
      ? 'El estudiante, su matrícula y su cuenta fueron creados. El horario práctico queda pendiente para asignarlo desde el expediente.'
      : 'El estudiante, su horario, instructor y cuenta fueron registrados correctamente.';
    layer.innerHTML = `<section class="branch-modal student-registration-success" role="dialog" aria-modal="true" aria-labelledby="student-access-title"><button type="button" class="student-registration-success__close" id="close-student-access" aria-label="Cerrar modal">×</button><div class="student-registration-success__icon">✓</div><div class="student-registration-success__title"><span>Registro completado</span><h2 id="student-access-title">Estudiante y acceso creados</h2><p>${escapeHtml(registrationSummary)}</p></div>${instructorSummary}<div class="student-registration-success__notice"><strong>Credenciales de ingreso</strong><small>Entrégalas al estudiante. La contraseña deberá cambiarse al ingresar por primera vez.</small></div><div class="student-access-credentials"><label>Usuario<strong>${escapeHtml(student.access.username)}</strong></label><label>Contraseña temporal<strong>${escapeHtml(student.access.temporaryPassword)}</strong></label></div><p class="student-copy-status" id="student-copy-status" aria-live="polite"></p><p class="form-error" id="student-indications-error" role="alert"></p><div class="student-registration-success__actions"><button type="button" class="btn btn-light" id="copy-student-access">Copiar credenciales</button>${student.enrollment_id ? '<button type="button" class="btn btn-secondary" id="send-registration-indications">Enviar indicaciones</button>' : ''}<button type="button" class="btn btn-primary" id="accept-student-access">Abrir expediente</button></div></section>`;
    document.body.appendChild(layer);
    document.body.style.overflow = 'hidden';
    const closeAccessModal = () => {
      layer.remove();
      this.closeStudentModal();
    };
    layer.querySelector('#close-student-access').onclick = closeAccessModal;
    layer.querySelector('#send-registration-indications')?.addEventListener('click', async event => {
      const button=event.currentTarget;
      if (button.disabled) return;
      const status=layer.querySelector('#student-indications-error');
      button.disabled=true;
      if (status) status.textContent='';
      try {
        const result=await ApiService.sendRegistrationIndications(student.id,student.enrollment_id);
        if (!result.success) throw new Error(result.error || 'No se pudieron enviar las indicaciones.');
      } catch (error) {
        if (status) status.textContent=error.data?.error?.message || error.message || 'No se pudieron enviar las indicaciones.';
        button.disabled=false;
      }
    });
    layer.querySelector('#copy-student-access').onclick = async event => {
      const text = `Usuario: ${student.access.username}\nContraseña temporal: ${student.access.temporaryPassword}`;
      const status = layer.querySelector('#student-copy-status');
      try {
        let copied = false;
        if (navigator.clipboard?.writeText && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          copied = true;
        } else {
          const helper = document.createElement('textarea');
          helper.value = text;
          helper.setAttribute('readonly', '');
          helper.style.position = 'fixed';
          helper.style.left = '-9999px';
          helper.style.top = '0';
          document.body.appendChild(helper);
          helper.focus();
          helper.select();
          helper.setSelectionRange(0, helper.value.length);
          copied = document.execCommand('copy');
          helper.remove();
        }
        if (!copied) throw new Error('El navegador no permitió copiar las credenciales.');
        event.currentTarget.textContent = '✓ Credenciales copiadas';
        status.textContent = 'Listas para enviarlas al estudiante.';
      } catch {
        status.textContent = 'No se pudieron copiar automáticamente. Mantén presionadas las credenciales para copiarlas manualmente.';
      }
    };
    layer.querySelector('#accept-student-access').onclick = () => {
      layer.remove();
      this.closeStudentModal();
      setTimeout(() => {
        window.history.pushState(null, null, `/student-profile/${student.id}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, 50);
    };
  }

  restoreSubmitButton(submitBtn) {
    if (!submitBtn) return;
    submitBtn.disabled = false;
    submitBtn.textContent = this.temporaryReservationMode ? 'Reservar cupo' : (authService.can('PAYMENT_CREATE') ? 'Completar registro' : 'Registrar Estudiante');
  }

  isImageFile(file) {
    if (!file || !file.name) return false;
    return ['image/jpeg', 'image/png'].includes(file.type) || /\.(jpe?g|png)$/i.test(file.name);
  }

  isPdfFile(file) {
    if (!file || !file.name) return false;
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  }

  async createScanPdf(frontFile, backFile, title) {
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
      `BT /F1 18 Tf 48 805 Td (${this.escapePdfText(title)}) Tj ET`,
      'BT /F1 10 Tf 48 785 Td (Documento generado desde fotografias del frontal y reverso.) Tj ET',
      'BT /F1 12 Tf 48 755 Td (Frontal) Tj ET',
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

  async createSinglePhotoPdf(file, title) {
    const image = await this.prepareImageForPdf(file);
    const pageWidth = 595;
    const pageHeight = 842;
    const box = this.fitImageInBox(image.width, image.height, 515, 700);
    const x = (pageWidth - box.width) / 2;
    const y = (pageHeight - box.height) / 2 - 15;
    const encoder = new TextEncoder();
    const content = [
      `BT /F1 18 Tf 40 805 Td (${this.escapePdfText(title)}) Tj ET`,
      `q ${box.width.toFixed(2)} 0 0 ${box.height.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im1 Do Q`,
    ].join('\n');
    const objects = [
      encoder.encode('<< /Type /Catalog /Pages 2 0 R >>'),
      encoder.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
      encoder.encode('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> /Font << /F1 5 0 R >> >> /Contents 6 0 R >>'),
      this.buildPdfImageObject(image),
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
    chunks.push(encoder.encode(['xref', `0 ${objects.length + 1}`, '0000000000 65535 f ']
      .concat(offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n `))
      .concat(['trailer', `<< /Size ${objects.length + 1} /Root 1 0 R >>`, 'startxref', String(xrefPosition), '%%EOF', '']).join('\n')));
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

  createObjectUrlFromDataUrl(dataUrl) {
    const [metadata, base64] = String(dataUrl || '').split(',');
    if (!base64) throw new Error('El PDF recibido no es valido.');
    const mimeType = metadata.match(/^data:([^;]+)/)?.[1] || 'application/pdf';
    return URL.createObjectURL(new Blob([this.base64ToBytes(base64)], { type: mimeType }));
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
      const timeoutId = window.setTimeout(() => {
        reader.abort();
        reject(new Error('El archivo tardó demasiado en procesarse. Intenta con un archivo de menor tamaño.'));
      }, 30000);
      reader.onload = () => { window.clearTimeout(timeoutId); resolve(reader.result); };
      reader.onerror = () => { window.clearTimeout(timeoutId); reject(new Error('No se pudo leer el archivo seleccionado.')); };
      reader.onabort = () => window.clearTimeout(timeoutId);
      reader.readAsDataURL(file);
    });
  }

  escapePdfText(text) {
    return String(text).replace(/[()\\]/g, '\\$&');
  }

  renderStudentRows(students) {
    let previousBranch = null;
    return students.map(student => {
      const registrationBranch = student.salesBranchName || student.registeredByBranchName || 'Sucursal no registrada';
      const registrationCity = student.salesBranchCity || student.registeredByCityName || 'Ciudad no registrada';
      const groupTitle = this.groupBy === 'instructor'
        ? (student.instructorName || 'Sin instructor') !== previousBranch
          ? `<div class="student-branch-group">Instructor: ${escapeHtml(student.instructorName || 'Sin instructor')}</div>`
          : ''
        : registrationBranch !== previousBranch
          ? `<div class="student-branch-group">${escapeHtml(registrationCity)} · ${escapeHtml(registrationBranch)}</div>`
          : '';
      previousBranch = this.groupBy === 'instructor' ? (student.instructorName || 'Sin instructor') : registrationBranch;
      return `${groupTitle}
        <div class="table-row clickable-row" data-student-id="${escapeHtml(student.id)}" style="cursor:pointer;">
          <div class="table-cell"><div class="student-name"><div class="avatar" style="width: 32px; height: 32px; font-size: 0.75rem;">${escapeHtml(this.getInitials(student.firstName + ' ' + student.lastName))}</div><div><div class="font-weight-600">${escapeHtml(student.firstName)} ${escapeHtml(student.lastName)}</div><div class="text-sm text-gray-500">${escapeHtml(student.email || 'N/A')}</div></div></div></div>
          <div class="table-cell">${escapeHtml(StringHelper.normalizeCedula(student.cedula))}</div>
          <div class="table-cell">${escapeHtml(student.createdByName || 'No registrado')}</div>
          <div class="table-cell">${escapeHtml(registrationBranch)}</div>
          <div class="table-cell">${escapeHtml(student.instructorName || 'Sin instructor')}</div>
          <div class="table-cell">${DateHelper.format(student.createdAt, 'DD/MM/YYYY')}</div>
          <div class="table-cell"><span class="badge ${this.getStatusBadgeClass(student.status)}">${this.getStatusLabel(student.status)}</span></div>
        </div>`;
    }).join('');
  }

  formatReservationCreatedAt(value) {
    if (!value) return 'Sin registro';
    const timestamp = new Date(value);
    if (Number.isNaN(timestamp.getTime())) return 'Sin registro';
    return new Intl.DateTimeFormat('es-EC', {
      timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(timestamp);
  }

  renderReservationRows(reservations = []) {
    return reservations.map(reservation => `
      <div class="table-row student-reservation-table-row">
        <div class="table-cell"><div class="student-name"><div class="avatar" style="width:32px;height:32px;font-size:.75rem;">${this.getInitials(reservation.name || 'CR')}</div><div><div class="font-weight-600">${escapeHtml(reservation.name || 'Nombre pendiente')}</div><div class="text-sm text-gray-500">Reservado por: ${escapeHtml(reservation.created_by_name || 'Sin registro')}</div><div class="text-sm text-gray-500">${escapeHtml(this.formatReservationCreatedAt(reservation.created_at))}</div></div></div></div>
        <div class="table-cell">${escapeHtml(reservation.identification || 'Cédula pendiente')}${reservation.phone ? `<br>${escapeHtml(reservation.phone)}` : ''}</div>
        <div class="table-cell">${escapeHtml(reservation.instructor_name || 'Sin instructor')}</div>
        <div class="table-cell"><div><strong>${escapeHtml(reservation.course_name || 'Curso pendiente')}</strong><div class="text-sm text-gray-500">${escapeHtml(reservation.cycle_code || '')}</div></div></div>
        <div class="table-cell">${DateHelper.format(reservation.start_date, 'DD/MM/YYYY')}</div>
        <div class="table-cell">${reservation.start_time ? `${escapeHtml(reservation.start_time)}–${escapeHtml(reservation.end_time)}` : 'Pendiente'}</div>
        <div class="table-cell"><span class="badge student-reservation-status">Reservado</span>${reservation.expires_at?`<div class="text-sm text-gray-500">Vence ${DateHelper.format(reservation.expires_at,'DD/MM/YYYY')}</div>`:''}</div>
        <div class="table-cell"><div class="student-reservation-actions"><button type="button" class="btn btn-primary btn-small" data-activate-reservation="${escapeHtml(reservation.id)}">Activar</button><button type="button" class="btn btn-danger btn-small" data-delete-reservation="${escapeHtml(reservation.id)}">Eliminar</button></div></div>
      </div>`).join('');
  }

  getResultCountLabel(count, reservations = false) {
    if (reservations) return `${count} ${count === 1 ? 'reservado' : 'reservados'}`;
    return `${count} ${count === 1 ? 'estudiante' : 'estudiantes'}`;
  }

  getCountByStatus(counts, status) {
    return (counts || []).filter(row => String(row.status || '').toLowerCase() === status)
      .reduce((total, row) => total + Number(row.count || 0), 0);
  }

  renderStudentSummary(students, reservations = [], activeStatus = '') {
    const enrolledStatuses = new Set(['matriculado', 'en_curso', 'active', 'activo']);
    const documentStatuses = new Set(['pendiente_documentacion', 'pendiente_documentos', 'pendiente_doc', 'pending_documents']);
    const rows = Array.isArray(students)
      ? students
      : Array.isArray(students?.students) ? students.students : [];
    let total = rows.length;
    let enrolled = rows.filter(student => enrolledStatuses.has(String(student.status || '').toLowerCase())).length;
    let pendingPayment = rows.filter(student => student.hasCollectibleDebt === true || student.has_collectible_debt === true).length;
    let pendingDocuments = rows.filter(student => documentStatuses.has(String(student.status || '').toLowerCase())).length;
    let reservationCount = reservations.length;
    if (students && !Array.isArray(students) && Array.isArray(students.counts)) {
      const counts = students.counts || [];
      const visibleCounts = counts.filter(row => String(row.status || '').toLowerCase() !== 'inhabilitado');
      total = visibleCounts.reduce((sum, row) => sum + Number(row.count || 0), 0);
      enrolled = visibleCounts.filter(row => enrolledStatuses.has(String(row.status || '').toLowerCase()))
        .reduce((sum, row) => sum + Number(row.count || 0), 0);
      pendingPayment = visibleCounts.filter(row => row.has_collectible_debt === true)
        .reduce((sum, row) => sum + Number(row.count || 0), 0);
      pendingDocuments = visibleCounts.filter(row => documentStatuses.has(String(row.status || '').toLowerCase()))
        .reduce((sum, row) => sum + Number(row.count || 0), 0);
      reservationCount = Number(students.reservations || 0);
    }

    return `
      <button type="button" class="student-summary-card student-summary-card--total ${!activeStatus ? 'is-active' : ''}" data-status="" aria-pressed="${!activeStatus}">
        <span class="student-summary-icon">E</span>
        <div><strong>${total}</strong><span>Estudiantes visibles</span></div>
      </button>
      <button type="button" class="student-summary-card student-summary-card--enrolled ${activeStatus === 'active' ? 'is-active' : ''}" data-status="active" aria-pressed="${activeStatus === 'active'}">
        <span class="student-summary-icon">✓</span>
        <div><strong>${enrolled}</strong><span>Matriculados o en curso</span></div>
      </button>
      <button type="button" class="student-summary-card student-summary-card--payment ${activeStatus === 'payment_pending' ? 'is-active' : ''}" data-status="payment_pending" aria-pressed="${activeStatus === 'payment_pending'}">
        <span class="student-summary-icon">$</span>
        <div><strong>${pendingPayment}</strong><span>Con deuda pendiente</span></div>
      </button>
      <button type="button" class="student-summary-card student-summary-card--documents ${activeStatus === 'documents_pending' ? 'is-active' : ''}" data-status="documents_pending" aria-pressed="${activeStatus === 'documents_pending'}">
        <span class="student-summary-icon">D</span>
        <div><strong>${pendingDocuments}</strong><span>Con documentos pendientes</span></div>
      </button>
      <button type="button" class="student-summary-card student-summary-card--reservations ${activeStatus === 'reservado' ? 'is-active' : ''}" data-status="reservado" aria-pressed="${activeStatus === 'reservado'}">
        <span class="student-summary-icon">R</span>
        <div><strong>${reservationCount}</strong><span>Cupos reservados</span></div>
      </button>
      <button type="button" class="student-summary-card student-summary-card--disabled" data-open-disabled-students aria-haspopup="dialog">
        <span class="student-summary-icon" aria-hidden="true">!</span>
        <div><strong>${this.disabledStudentCount ?? '-'}</strong><span>Inhabilitados</span></div>
      </button>`;
  }

  compareStudentsByCreationDate(first, second) {
    const firstCreatedAt = new Date(first.createdAt || 0).getTime() || 0;
    const secondCreatedAt = new Date(second.createdAt || 0).getTime() || 0;
    return secondCreatedAt - firstCreatedAt
      || `${first.firstName} ${first.lastName}`.localeCompare(`${second.firstName} ${second.lastName}`);
  }

  startAutomaticRefresh() {
    this.refreshInProgress = false;
  }

  async refreshRealtime() {
      if (!document.getElementById('students-list-content')) return;
      if (document.visibilityState !== 'visible' || this.refreshInProgress) return;

      try {
        this.refreshInProgress = true;
        {
          const form = document.getElementById('student-filter-form');
          if (form) {
            const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
            await this.refreshStudentTable(
              this.getStudentListParams(Object.fromEntries(new FormData(form))),
              page,
            );
          }
        }
      } catch (error) {
        console.warn('No se pudo actualizar automáticamente la lista de estudiantes:', error.message);
      } finally {
        this.refreshInProgress = false;
      }
  }

  createSnapshot(students) {
    return students
      .map(student => `${student.id}:${student.status}`)
      .sort()
      .join('|');
  }

  createReservationsSnapshot(reservations) {
    return reservations
      .map(reservation => `${reservation.id}:${reservation.start_time || ''}:${reservation.end_time || ''}`)
      .sort()
      .join('|');
  }

  unmount() {
    this.registrationCapture?.dispose(); this.registrationCapture = null;
    if (this.refreshTimer) window.clearInterval(this.refreshTimer);
    super.unmount();
  }

  updateNotificationBadge() {
    return SidebarLayout.updateNotificationBadge();
  }

  getInitials(name) {
    return name
      .split(' ')
      .map(word => word.charAt(0))
      .join('')
      .toUpperCase()
      .substring(0, 2);
  }

  getStatusLabel(status) {
    const labels = {
      inhabilitado: 'Inhabilitado',
      pendiente_documentacion: 'Pendiente Doc.',
      pendiente_pago: 'Pendiente Pago',
      pago_parcial: 'Pago Parcial',
      pago_confirmado: 'Pago Confirmado',
      horario_seleccionado: 'Horario seleccionado',
      matriculado: 'Matriculado',
      en_curso: 'En Curso',
    };
    return labels[status] || status;
  }

  getStatusBadgeClass(status) {
    const classes = {
      inhabilitado: 'badge-danger',
      pendiente_documentacion: 'badge-warning',
      pendiente_pago: 'badge-danger',
      pago_parcial: 'badge-warning',
      pago_confirmado: 'badge-info',
      horario_seleccionado: 'badge-info',
      matriculado: 'badge-success',
      en_curso: 'badge-success',
    };
    return classes[status] || 'badge-primary';
  }

  cleanup() {
    this.disabledStudentsDialog?.close();
    this.disabledStudentsDialog?.remove();
    // Cerrar el modal de estudiantes si está abierto
    const modal = document.getElementById('student-modal-overlay');
    if (modal && modal.classList.contains('active')) {
      this.closeStudentModal();
    }
    // Limpiar todos los overlays de modales
    document.querySelectorAll('.modal-overlay, .branch-modal-backdrop, .student-modal-overlay').forEach(el => {
      if (el.parentNode) {
        el.parentNode.removeChild(el);
      }
    });
    // Restaurar estado de overflow
    document.body.style.overflow = '';
    // Limpiar timers
    clearTimeout(this.referralStaffSearchTimer);
    clearTimeout(this.additionalPracticeResolutionTimer);
    clearTimeout(this.additionalPracticeAvailabilityTimer);
  }
}

export default StudentsView;
