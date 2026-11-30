const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const ExcelJS=require('exceljs');
const branch='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
let raw=[],calls=[],audit=[];
const dbPath=require.resolve('../config/database');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:async(sql,params)=>{calls.push({sql,params});return{rows:sql.startsWith('SELECT b.id,b.name FROM branches')?[{id:branch,name:'Caja autorizada'}]:raw};}}};
const Audit=require('../services/AuditService');Audit.log=async record=>audit.push(record);
const Report=require('../services/CashSalesReportService');
const auth={permissions:['PAYMENT_VIEW'],branchId:branch};
const query={from:'2026-11-01',to:'2026-11-29',type:'sales'};
const row=(id,extra={})=>({id,identification:'0123456789',student_name:'Cliente',course:'Clase A - Moto',branch_id:branch,branch:'Caja autorizada',record_date:'2026-11-27',amount:'100',discount:'25',balance:'40',paid:'60',confirmed_paid:'60',payment_methods:['efectivo'],discount_benefit:'BLACK_FRIDAY',registered_by:'Caja',...extra});
beforeEach(()=>{raw=[];calls=[];audit=[];});

test('Caja acepta solamente tipos financieros y filtros conocidos',()=>{
 for(const type of['instructors','cycles','active_students','enrollments'])assert.throws(()=>Report.filters({},auth,{...query,type}),/Ventas o Cobros/);
 assert.throws(()=>Report.filters({},auth,{...query,promotion:'DROP TABLE'}),/Promocion/);
 assert.throws(()=>Report.filters({},auth,{...query,method:'descuento'}),/Metodo/);
 assert.throws(()=>Report.filters({},auth,{...query,courseType:'instructor'}),/producto/);
 assert.throws(()=>Report.filters({},auth,{...query,branchId:'otro'}),/Sucursal/);
 assert.throws(()=>Report.filters({},{permissions:['REPORT_VIEW']},query),/permiso/);
});
test('promocion filtra filas y totales de la misma vista previa sin inferir por abono',async()=>{
 raw=[row('bf'),row('normal',{amount:'125',discount:'0',discount_benefit:null,paid:'100',confirmed_paid:'100'}),row('manual',{discount_benefit:null})];
 const result=await Report.preview({},auth,{...query,promotion:'BLACK_FRIDAY'});
 assert.deepEqual(result.rows.map(r=>r.id),['bf']);assert.equal(result.totals.paid,60);assert.equal(result.totals.balance,40);
 assert(result.options.promotions.some(p=>p.value==='HALLOWEEN'));
 assert(result.options.promotions.some(p=>p.value==='SPONSORSHIP_PRIZE'));
 assert(calls[0].sql.includes("benefit.metadata->>'discountBenefit'"));
 assert(calls[0].sql.includes("a.action='STUDENT_ADDITIONAL_ENROLLMENT_CREATED'"));
});
test('transferencia pendiente se identifica y no aumenta el cobrado',async()=>{
 raw=[row('pending',{payment_methods:[],pending_transfer:true,confirmed_paid:'0',balance:'100'})];
 const result=await Report.preview({},auth,{...query,promotion:'BLACK_FRIDAY',method:'transferencia'});
 assert.equal(result.rows.length,1);assert.equal(result.totals.paid,0);assert.equal(result.totals.balance,100);
 assert.match(result.rows[0].payment_methods,/pendiente/);
});
test('la sucursal seleccionada no puede salir del alcance autorizado',async()=>{
 raw=[row('one')];
 await assert.rejects(()=>Report.preview({},auth,{...query,branchId:other}),/acceso/);
 assert.equal(calls[0].params[2],branch);
 assert(calls[0].sql.includes('session_branch.city_id=b.city_id'));
});
test('cobros incluyen servicios pagados y respetan su propia fecha, metodo y producto',async()=>{
 raw=[row('course',{source:'course'}),row('service',{source:'service',course:'Psicosensometrico',discount_benefit:null,discount:0,paid:'20',payment_methods:['tarjeta'],receipt:'SERV-01'})];
 const result=await Report.preview({},auth,{...query,type:'collections',courseType:'services',method:'tarjeta'});
 assert.deepEqual(result.rows.map(r=>r.id),['service']);assert.equal(result.totals.paid,20);assert.equal(result.totals.balance,0);
 assert(calls[0].sql.includes("pd.status='ACTIVE'"));assert(calls[0].sql.includes("st.status='PAID'"));
 assert(calls[0].sql.includes('pd.created_at>=$1'));assert(calls[0].sql.includes('st.paid_at>=$1'));
 assert(!calls[0].sql.includes('course_cycle'));assert(!calls[0].sql.includes('instructor'));
});
test('Excel conserva los filtros, totales y columnas financieras sin datos academicos',async()=>{
 raw=[row('bf'),row('normal',{discount_benefit:null,discount:0})];
 const file=await Report.export({id:'cashier'},auth,{...query,promotion:'BLACK_FRIDAY'},{});
 const book=new ExcelJS.Workbook();await book.xlsx.load(file.buffer);assert.equal(book.worksheets.length,1);
 const sheet=book.worksheets[0];assert.equal(sheet.rowCount,3);assert.equal(sheet.getColumn('B').numFmt,'@');
 const headers=sheet.getRow(1).values.slice(1);assert(headers.includes('Promocion'));assert(!headers.some(h=>/instructor|clase|horario|matriculado/i.test(h)));
 assert.equal(sheet.getRow(2).getCell(headers.indexOf('Promocion')+1).value,'Black Friday');
 assert.equal(sheet.getRow(3).getCell(headers.indexOf('Cobrado confirmado')+1).value,60);
 assert.equal(audit[0].action,'CASH_SALES_EXPORT');assert.equal(audit[0].metadata.promotion,'BLACK_FRIDAY');assert.equal(audit[0].metadata.rows,1);
});
test('exportacion de cobros audita el registro financiero sin saldos repetidos',async()=>{
 raw=[row('a',{source:'course',paid:'15',receipt:'REC-01'}),row('b',{source:'course',paid:'20',receipt:'REC-02'})];
 const file=await Report.export({id:'cashier'},auth,{...query,type:'collections'},{});
 const book=new ExcelJS.Workbook();await book.xlsx.load(file.buffer);const sheet=book.worksheets[0];
 assert.equal(sheet.name,'Cobros registrados');assert.equal(sheet.rowCount,4);
 assert(!sheet.getRow(1).values.includes('Saldo pendiente'));assert.equal(audit[0].action,'CASH_COLLECTIONS_EXPORT');
});

test('referido cruza promocion, recalcula totales y conserva atribucion en Excel',async()=>{
 raw=[row('referido',{referrer_id:other,referrer_name:'Persona referente'}),row('normal'),row('otra-promo',{referrer_id:other,referrer_name:'Persona referente',discount_benefit:null,discount:0})];
 assert.throws(()=>Report.filters({},auth,{...query,referrer:'invalido'}),/Referido/);
 const result=await Report.preview({},auth,{...query,referrer:other,promotion:'BLACK_FRIDAY'});
 assert.deepEqual(result.rows.map(r=>r.id),['referido']);assert.equal(result.totals.paid,60);
 assert.deepEqual(result.options.referrers,[{value:other,label:'Persona referente'}]);
 const file=await Report.exportCash({},result,{});const book=new ExcelJS.Workbook();await book.xlsx.load(file.buffer);
 const sheet=book.worksheets[0],headers=sheet.getRow(1).values;const column=headers.indexOf('Referido por');
 assert(column>0);assert.equal(sheet.getRow(2).getCell(column).value,'Persona referente');
 const none=await Report.preview({},auth,{...query,referrer:'NONE'});assert.deepEqual(none.rows.map(r=>r.id),['normal']);
 const any=await Report.preview({},auth,{...query,referrer:'ANY'});assert.equal(any.rows.length,2);
});
