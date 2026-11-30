/**
 * apiService - Adaptador frontend para la API REST
 * Proporciona métodos específicos del negocio usando ApiClient
 */

import { apiClient } from './ApiClient.js';

class ApiService {
  static getProfileIndications(id) {
    return apiClient.get(`/students/${id}/profile-indications`);
  }
  static sendProfileIndications(id,enrollmentId) {
    return apiClient.post(`/students/${id}/profile-indications`,{enrollmentId});
  }

  static async getWeekendGroup(cycleId, instructorId) {
    return apiClient.get(`/course-cycles/${encodeURIComponent(cycleId)}/weekend-group/${encodeURIComponent(instructorId)}`);
  }
  static async updateWeekendGroup(cycleId, instructorId, data) {
    return apiClient.put(`/course-cycles/${encodeURIComponent(cycleId)}/weekend-group/${encodeURIComponent(instructorId)}`, data);
  }
  static async sendRegistrationIndications(studentId, enrollmentId) {
    return apiClient.post(`/students/${encodeURIComponent(studentId)}/registration-indications`, {enrollmentId});
  }

  // ── AUTH ──
  static async login(username, password, proof = {}) {
    return apiClient.login(username, password, proof);
  }

  static async getMe() {
    return apiClient.get('/auth/me');
  }

  static async updateProfile(data) {
    return apiClient.put('/auth/profile', data);
  }

  static async updatePassword(currentPassword, newPassword, verification = {}) {
    return apiClient.put('/auth/password', { currentPassword, newPassword, ...verification });
  }

  // ── STUDENTS ──
  static async getStudents(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/students${qs ? '?' + qs : ''}`);
  }

  static async getStudentListSummary(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/students/list-summary${qs ? '?' + qs : ''}`);
  }

  static async getStudentReservations(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/students/reservations${qs ? '?' + qs : ''}`);
  }

  static async createTemporaryStudentReservation(data) {
    return apiClient.post('/students/reservations', data);
  }

  static async cancelStudentReservation(id) {
    return apiClient.delete(`/students/reservations/${id}`);
  }

  static async getStudent(id) {
    return apiClient.get(`/students/${id}`);
  }

  static async getBranchAdminAttendance(id) {
    return apiClient.get(`/students/${id}/branch-admin-attendance`);
  }

  static async registerBranchAdminAttendance(id) {
    return apiClient.post(`/students/${id}/branch-admin-attendance`, {});
  }

  static async resetStudentAccess(id) {
    return apiClient.post(`/students/${id}/reset-access`, {});
  }

  static async disableStudent(id) {
    return apiClient.post(`/students/${id}/disable`, {});
  }

  static async enableStudent(id) {
    return apiClient.post(`/students/${id}/enable`, {});
  }

  static async globalStudentIdentification(identification) {return apiClient.get('/students/global-identification?'+new URLSearchParams({identification}));}

  static async studentIdentityStatus(identification) {
    return apiClient.get('/students/identity-status?'+new URLSearchParams({identification}));
  }

  static async searchStudents(query, params = {}) {
    const qs = new URLSearchParams({ query, ...params }).toString();
    return apiClient.get(`/students/search?${qs}`);
  }

  static async createStudent(data) {
    return apiClient.post('/students', data);
  }

  static async resolveAdditionalPracticeStudent(identification) {
    return apiClient.get(`/students/additional-practices/resolve?identification=${encodeURIComponent(identification)}`);
  }

  static async createAdditionalPractice(studentId, data) {
    return apiClient.post(`/students/${studentId}/additional-practices`, data);
  }
  static async createLicenseRenewal(data) { return apiClient.post('/students/license-renewals', data); }

  static async checkAdditionalPracticeAvailability(params) {
    return apiClient.get(`/students/additional-practices/availability?${new URLSearchParams(params)}`);
  }

  static async previewAdditionalPracticeSchedule(data) {
    return apiClient.post('/students/additional-practices/schedule-preview', data);
  }

  static async updateStudent(id, data) {
    return apiClient.put(`/students/${id}`, data);
  }

  static async getStudentEditContext(id) {
    return apiClient.get(`/students/${encodeURIComponent(id)}/edit-context`);
  }

  static async getStudentEditOptions(id,params) {
    return apiClient.get(`/students/${encodeURIComponent(id)}/edit-options?${new URLSearchParams(params)}`);
  }

  static async previewStudentEdit(id,data) {
    return apiClient.post(`/students/${encodeURIComponent(id)}/edit-preview`,data);
  }

  static async saveStudentEdit(id,data) {
    return apiClient.put(`/students/${encodeURIComponent(id)}/record`,data);
  }

  static async updateStudentStatus(id, status) {
    return apiClient.put(`/students/${id}/status`, { status });
  }

  static async deleteStudent(id) {
    return apiClient.delete(`/students/${id}`);
  }

  static async getStudentHistory(id) {
    return apiClient.get(`/students/${id}/history`);
  }

  static async getBranches() {
    return apiClient.get('/students/branches/all');
  }

  static async getMissedPracticalClasses(params = {}) {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value != null));
    return apiClient.get(`/schedules/missed-practical-classes?${query}`);
  }

  static async getMissedClassAvailability(sessionId, params) {
    return apiClient.get(`/schedules/missed-practical-classes/${encodeURIComponent(sessionId)}/availability?${new URLSearchParams(params)}`);
  }

  static async rescheduleMissedClass(sessionId, data) {
    return apiClient.post(`/schedules/missed-practical-classes/${encodeURIComponent(sessionId)}/reschedule`, data);
  }

  // ── DOCUMENTS ──
  static async getStudentDocuments(studentId) {
    return apiClient.get(`/students/${studentId}/documents`);
  }

  static async createDocument(studentId, data, options = {}) {
    return apiClient.post(`/students/${studentId}/documents${options.compact ? '?compact=true' : ''}`, data);
  }

  static async getStudentInstructors(branchId = null) {
    const query = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : '';
    return apiClient.get(`/students/instructors/branch${query}`);
  }

  static async searchReferralStaff(query) {
    return apiClient.get(`/students/referral-staff?query=${encodeURIComponent(query)}`);
  }

  static async appendBloodCardToRegistrationPdf(studentId, data) {
    return apiClient.post(`/students/${studentId}/documents/append-blood-card`, data);
  }

  static async deleteDocument(id) {
    return apiClient.delete(`/documents/${id}`);
  }

  static async createMobileDocumentUploadToken(data) {
    return apiClient.post('/documents/mobile-upload-token', data);
  }

  static async getMobileDocumentUploadToken(token) {
    return apiClient.get(`/documents/mobile-upload/${encodeURIComponent(token)}`);
  }

  static async completeMobileDocumentUpload(token, data) {
    return apiClient.post(`/documents/mobile-upload/${encodeURIComponent(token)}`, data);
  }

  static async getMobileDocumentUploadResult(token) {
    return apiClient.get(`/documents/mobile-upload-token/${encodeURIComponent(token)}/result`);
  }

  // ── PAYMENTS ──
  static async getPendingPayments() {
    return apiClient.get('/payments/pending');
  }

  static async getStudentBalance(studentId,enrollmentId=null) {
    return apiClient.get(`/students/${studentId}/balance${enrollmentId ? `?enrollmentId=${encodeURIComponent(enrollmentId)}` : ''}`);
  }

  static async getStudentPayments(studentId) {
    return apiClient.get(`/students/${studentId}/payments`);
  }

  static async getCities() {
    return apiClient.get('/students/locations/cities');
  }

  static async getBranches() {
    return apiClient.get('/students/branches/all');
  }

  static async getBranchCourses(branchId) {
    return apiClient.get(`/students/branches/${branchId}/courses`);
  }

  static async registerPayment(data) {
    data.operationKey ||= crypto.randomUUID();
    return apiClient.post('/payments/register', data);
  }

  static async getPaymentMethods(branchId = '') {
    return apiClient.get(`/payments/methods${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`);
  }

  static async getPaymentStatistics() {
    return apiClient.get('/payments/statistics');
  }

  static async getPaymentHistory() {
    return apiClient.get('/payments/history');
  }

  static async getCashWorkspace(search = '') {
    return apiClient.get('/payments/cash-workspace?search=' + encodeURIComponent(search));
  }

  static async createTransferVerification(data) {
    return apiClient.post('/payments/transfer-verifications', data);
  }

  static async reviewTransferVerification(id, decision, note = '', bank = null) {
    return apiClient.put(`/payments/transfer-verifications/${id}/review`, { decision, note, bank });
  }

  static async approveTransferVerification(id, decision, note = '') {
    return apiClient.put(`/payments/transfer-verifications/${id}/approve`, { decision, note });
  }

  static async exportTransferVerifications(date = '') {
    return apiClient.downloadGet(`/payments/transfer-verifications/export${date ? `?date=${encodeURIComponent(date)}` : ''}`);
  }

  static async correctPaymentDetail(id, data) {
    return apiClient.put(`/payments/details/${id}/correct`, data);
  }

  static async cancelPayment(id, reason) {
    return apiClient.put(`/payments/${id}/cancel`, { reason });
  }

  static async getPendingPaymentVoidRequests() {
    return apiClient.get('/payments/void-requests/pending');
  }

  static async reviewPaymentVoidRequest(id, decision, note = '') {
    return apiClient.put(`/payments/void-requests/${id}/review`, { decision, note });
  }

  static async getMyReviewedPaymentVoidRequests() {
    return apiClient.get('/payments/void-requests/mine/reviewed');
  }

  static async acknowledgePaymentVoidRequest(id) {
    return apiClient.put(`/payments/void-requests/${id}/acknowledge`, {});
  }

  static async voidPaymentDirectly(id, reason) {
    return apiClient.put(`/payments/${id}/void-direct`, { reason });
  }

  // ── RECEIPTS ──
  static async getReceipts() {
    return apiClient.get('/receipts');
  }

  static async getReceipt(id) {
    return apiClient.get(`/receipts/${id}`);
  }

  static async getReceiptPrintHTML(id) {
    return apiClient.get(`/receipts/${id}/print`);
  }

  static async getStudentReceipts(studentId) {
    return apiClient.get(`/receipts/student/${studentId}`);
  }

  static async getDocumentStudentSummaries() {
    return apiClient.get('/documents');
  }

  // ── SCHEDULES ──
  static async getSchedules() {
    return apiClient.get('/schedules');
  }

  static async getSchedulesByCourse(course) {
    return apiClient.get(`/schedules/course/${course}`);
  }

  static async getStudentSchedule(studentId) {
    return apiClient.get(`/schedules/student/${studentId}`);
  }

  static async selectSchedule(scheduleId, studentId) {
    return apiClient.post(`/schedules/${scheduleId}/select`, { studentId });
  }

  static async cancelScheduleAssignment(scheduleId, studentId) {
    return apiClient.delete(`/schedules/${scheduleId}/student/${studentId}`);
  }

  // ── COURSE CYCLES ──
  static async getCourseCycles(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/course-cycles${qs ? '?' + qs : ''}`);
  }

  static async getCourseCycleDashboard(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/course-cycles/dashboard${qs ? '?' + qs : ''}`);
  }

  static async getCourseEnrollmentOptions(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/course-cycles/enrollment-options${qs ? '?' + qs : ''}`);
  }

  static async getTheoryEnrollmentOptions(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/course-cycles/theory-options${qs ? '?' + qs : ''}`);
  }

  static async changeStudentTheory(studentId, selection) {
    return apiClient.post(`/course-cycles/student/${studentId}/theory`, { selection });
  }

  static async getInstructorFirstAvailability(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/course-cycles/instructor-first-availability?${qs}`);
  }

  // ── NOTIFICATIONS ──
  static async reserveCourseCycleSchedule(data) {
    return apiClient.post('/course-cycles/reservations', data);
  }

  static async previewCourseCycleInstructor(data) {
    return apiClient.post('/course-cycles/instructor-preview', data);
  }

  static async getStudentScheduleChangeOptions(studentId, instructorId = '') {
    return apiClient.get(`/course-cycles/student/${studentId}/schedule-change-options${instructorId ? `?instructor_id=${encodeURIComponent(instructorId)}` : ''}`);
  }

  static async changeStudentScheduleDay(data) {
    return apiClient.post('/course-cycles/schedule-changes', data);
  }

  static async getNotifications() {
    return apiClient.get('/notifications');
  }

  static async getUnreadNotifications() {
    return apiClient.get('/notifications/unread');
  }

  static async getInstructorScheduleChangeNotifications() {
    return apiClient.get('/notifications/schedule-changes/unread');
  }

  static async markNotificationAsRead(id) {
    return apiClient.put(`/notifications/${id}/read`);
  }

  // ── INSTRUCTORS ──
  static async getInstructors(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiClient.get(`/instructors${qs ? '?' + qs : ''}`);
  }

  static async getInstructorCalendar(instructorId, cycleId = null, modality = 'normal') {
    const params = new URLSearchParams();
    if (cycleId) params.set('cycleId', cycleId);
    params.set('modality', modality);
    const query = params.toString();
    return apiClient.get(`/instructors/${instructorId}/calendar${query ? `?${query}` : ''}`);
  }

  static async getMonthlyInstructorAvailability(month, modality = 'normal', vehicleType = 'carro') {
    return apiClient.get(`/instructors/availability/monthly?month=${encodeURIComponent(month)}&modality=${encodeURIComponent(modality)}&vehicleType=${encodeURIComponent(vehicleType)}`);
  }

  static async getInstructorPerformance(instructorId, month) {
    return apiClient.get(`/instructors/${instructorId}/performance?month=${encodeURIComponent(month)}`);
  }

  static async getInstructorPerformanceReport(instructorId, month) {
    return apiClient.get(`/instructors/${instructorId}/performance-report?month=${encodeURIComponent(month)}`);
  }

  static async exportInstructorPerformanceReport(instructorId, month) {
    return apiClient.download(`/instructors/${instructorId}/performance-report/export`, { month });
  }

  static async assignInstructor(data) {
    return apiClient.post('/instructors/assignments', data);
  }

  static async updateInstructorGroupAssignments(changes) {
    return apiClient.put('/instructors/groups', { changes });
  }

  static async getInstructorAvailabilityOverrides(instructorId, startDate, endDate) {
    const params = new URLSearchParams();
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    return apiClient.get(`/instructors/${instructorId}/availability-overrides?${params.toString()}`);
  }

  static async saveInstructorAvailabilityOverrides(instructorId, overrides, startDate, endDate, scope = 'daily', slots = []) {
    return apiClient.put(`/instructors/${instructorId}/availability-overrides`, { overrides, startDate, endDate, scope, slots });
  }

  static async reserveInstructorCalendarSeat(instructorId, data) {
    return apiClient.post(`/instructors/${instructorId}/calendar-reservations`, data);
  }
}

export default ApiService;
