const db=require('../config/database');
const ExcelJS=require('exceljs');
const {createError}=require('../middleware/errorHandler');
const Audit=require('./AuditService');

class CashSalesReportService {
 static promotions=[['BLACK_FRIDAY','Black Friday'],['HALLOWEEN','Promo Halloween'],['COMBO','Combo'],['UNIVERSITY_STUDENT','Estudiante universitario'],['POLICE','Policia'],['SPONSORSHIP_PRIZE','Premios por auspicio'],['NONE','Sin promocion'],['UNIDENTIFIED_DISCOUNT','Descuento sin promocion identificada'],['NO_ACCOUNT','Sin cuenta de pago']];
 static promotionKey(row){
  const label=this.promotion(row);
  return this.promotions.find(([,name])=>name===label)?.[0]||'UNIDENTIFIED_DISCOUNT';
 }
 static paymentMethods(row){
  const labels={efectivo:'Efectivo',tarjeta:'Tarjeta',transferencia:'Transferencia bancaria'};
  const methods=[...new Set((row.payment_methods||[]).map(method=>labels[String(method).toLowerCase()]||method))];
  if(row.pending_transfer)methods.push('Transferencia pendiente de confirmacion');
  return methods.join(' / ')||'Sin pagos confirmados';
 }
 static promotion(row){
  // La promocion declarada no depende del monto del abono ni de su redondeo.
  if(row.discount_benefit==='SPONSORSHIP_PRIZE')return 'Premios por auspicio';
  if(row.discount_benefit==='BLACK_FRIDAY')return 'Black Friday';
  if(row.discount_benefit==='HALLOWEEN')return 'Promo Halloween';
  if(row.amount===null)return 'Sin cuenta de pago';
  if(Number(row.discount||0)<=0)return 'Sin promocion';
  const kind=/moto|clase\s*a/i.test(row.course)?'moto':/autom|clase\s*b/i.test(row.course)?'carro':null;
  const benefits={HALLOWEEN:{name:'Promo Halloween',moto:114.99,carro:164.99},COMBO:{name:'Combo',moto:115,carro:180},UNIVERSITY_STUDENT:{name:'Estudiante universitario',moto:117,carro:180},POLICE:{name:'Policia',moto:110,carro:170}};
  const benefit=benefits[row.discount_benefit];
  return benefit&&kind&&Math.round(Number(row.amount)*100)===Math.round(benefit[kind]*100)?benefit.name:'Descuento sin promocion identificada';
 }
 static filters(actor,auth,query){
  if(!auth?.permissions?.includes('PAYMENT_VIEW'))throw createError(403,'Sin permiso de Caja');
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
  const {from,to}=query;
  if(!valid(from)||!valid(to)||to<from||Date.parse(to)-Date.parse(from)>366*86400000)throw createError(422,'Selecciona Desde y Hasta validos, hasta 366 dias');
  const branch=auth.global?null:auth.operationalCoverage?.operational_branch_id||auth.branchId||actor.branch_id;
  if(!auth.global&&!branch)throw createError(403,'Sucursal requerida');
  if(!query.type)return {from,to,branch};
  if(!['sales','collections'].includes(query.type))throw createError(422,'Selecciona Ventas o Cobros registrados');
  const promotion=String(query.promotion||''),method=String(query.method||''),courseType=String(query.courseType||''),branchId=String(query.branchId||'');
  if(promotion&&!this.promotions.some(([key])=>key===promotion))throw createError(422,'Promocion no valida');
  if(method&&!['efectivo','tarjeta','transferencia'].includes(method))throw createError(422,'Metodo de pago no valido');
  if(courseType&&!['moto','carro','services','other'].includes(courseType))throw createError(422,'Tipo de producto no valido');
  if(branchId&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(branchId))throw createError(422,'Sucursal no valida');
  const referrer=String(query.referrer||'');
  if(referrer&&!['ANY','NONE'].includes(referrer)&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(referrer))throw createError(422,'Referido no valido');
  return {from,to,branch,type:query.type,promotion,method,courseType,branchId,referrer};
 }
 static async preview(actor,auth,query){
  const filters=this.filters(actor,auth,query);
  if(filters.type==='collections')return this.collections(filters);
  const result=await db.query(`SELECT e.id,s.referred_by_user_id referrer_id,NULLIF(TRIM(CONCAT_WS(' ',referrer.first_name,referrer.last_name)),'') referrer_name,s.identification,TRIM(CONCAT_WS(' ',s.first_name,s.last_name)) student_name,c.name course,b.name branch,
   b.id branch_id,e.enrollment_date::text record_date,TRIM(CONCAT_WS(' ',registrar.first_name,registrar.last_name)) registered_by,
   p.final_amount amount,p.discount,CASE WHEN benefit.id IS NOT NULL THEN benefit.metadata->>'discountBenefit' ELSE s.discount_benefit END discount_benefit,p.balance,CASE WHEN p.final_amount IS NULL THEN NULL ELSE p.final_amount-p.balance END paid,
   CASE WHEN p.id IS NULL THEN NULL ELSE COALESCE(details.paid,0) END confirmed_paid,
   COALESCE(details.methods,'[]'::jsonb) payment_methods,
   EXISTS(SELECT 1 FROM transfer_payment_verifications tv
    WHERE tv.enrollment_id=e.id AND tv.service_transaction_id IS NULL
      AND tv.status IN ('PENDING','AWAITING_APPROVAL')) pending_transfer
   FROM enrollments e JOIN students s ON s.id=e.student_id JOIN courses c ON c.id=e.course_id
   JOIN branches b ON b.id=e.sales_branch_id
   LEFT JOIN users referrer ON referrer.id=s.referred_by_user_id
   LEFT JOIN users registrar ON registrar.id=e.created_by
   LEFT JOIN LATERAL (SELECT a.id,a.metadata FROM audit_logs a WHERE a.entity_id=e.id AND a.action='STUDENT_ADDITIONAL_ENROLLMENT_CREATED' ORDER BY a.created_at DESC,a.id DESC LIMIT 1) benefit ON TRUE
   LEFT JOIN LATERAL (SELECT id,final_amount,discount,balance FROM payments WHERE enrollment_id=e.id AND status<>'anulado' ORDER BY created_at DESC,id DESC LIMIT 1) p ON TRUE
   LEFT JOIN LATERAL (SELECT jsonb_agg(pd.payment_method ORDER BY pd.created_at,pd.id) methods,SUM(pd.amount) paid
    FROM payment_details pd WHERE pd.payment_id=p.id AND pd.status='ACTIVE') details ON TRUE
   WHERE e.enrollment_date>=$1::date AND e.enrollment_date<($2::date+INTERVAL '1 day')
    AND ($3::uuid IS NULL OR e.sales_branch_id=$3 OR EXISTS (
      SELECT 1 FROM branches session_branch
      WHERE session_branch.id=$3 AND session_branch.city_id IS NOT NULL
        AND session_branch.city_id=b.city_id
    )) AND e.status NOT IN ('cancelado','inhabilitado') AND s.status<>'inhabilitado'
   ORDER BY e.enrollment_date,s.last_name,s.first_name,e.id`,[filters.from,filters.to,filters.branch]);
  if(filters.type)return this.cashReport(filters,result.rows.map(row=>({...row,paid:row.confirmed_paid,product_type:this.courseType(row.course)})));
  const totals={sales:result.rows.length,paid:0,withoutAccount:0};
  for(const row of result.rows){if(row.amount===null)totals.withoutAccount++;totals.paid+=Math.round(Number(row.paid||0)*100);}
  totals.paid/=100;
  const rows=result.rows.map(row=>({id:row.id,identification:row.identification,student_name:row.student_name,branch:row.branch,course:row.course,paid:row.paid,
   payment_methods:this.paymentMethods(row),promotion:this.promotion(row)}));
  return {filters,rows,totals};
 }
 static async export(actor,auth,query,context){
  const report=await this.preview(actor,auth,query);
  if(report.filters.type)return this.exportCash(actor,report,context);
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Ventas');
  workbook.title=`Ventas ${report.filters.from} al ${report.filters.to}`;
  sheet.columns=[{header:'Cedula',key:'identification',width:16},{header:'Estudiante',key:'student_name',width:42},{header:'Sucursal',key:'branch',width:30},{header:'Curso',key:'course',width:28},{header:'Valor cancelado',key:'paid',width:20},{header:'Metodo de pago',key:'payment_methods',width:30},{header:'Promocion',key:'promotion',width:38}];
  sheet.getColumn('student_name').alignment={wrapText:true,vertical:'top'};
  report.rows.forEach(row=>sheet.addRow({...row,paid:row.paid===null?null:Number(row.paid)}));
  sheet.getColumn('payment_methods').alignment={wrapText:true,vertical:'top'};
  sheet.addRow({identification:'TOTAL',paid:report.totals.paid}).font={bold:true};
  sheet.getColumn('paid').numFmt='$0.00';
  sheet.getColumn('identification').numFmt='@';sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter='A1:G1';
  const buffer=await workbook.xlsx.writeBuffer();
  await Audit.log({userId:actor.id,role:actor.role,branchId:report.filters.branch,action:'CASH_SALES_EXPORT',module:'CAJA',entityType:'REPORT',metadata:{...report.filters,rows:report.rows.length},requestContext:context});
  return {buffer,filename:`ventas-${report.filters.from}-${report.filters.to}.xlsx`};
 }
 static courseType(course){return /moto|clase\s*a\b/i.test(course)?'moto':/autom|carro|clase\s*b\b/i.test(course)?'carro':'other';}
 static async collections(filters){
  const result=await db.query(`SELECT * FROM (
   SELECT pd.id,s.identification,TRIM(CONCAT_WS(' ',s.first_name,s.last_name)) student_name,c.name course,b.id branch_id,b.name branch,
    pd.created_at::text record_date,pd.amount paid,p.final_amount amount,p.discount,p.balance,
    CASE WHEN benefit.id IS NOT NULL THEN benefit.metadata->>'discountBenefit' ELSE s.discount_benefit END discount_benefit,
    jsonb_build_array(pd.payment_method) payment_methods,FALSE pending_transfer,
    TRIM(CONCAT_WS(' ',collector.first_name,collector.last_name)) registered_by,r.receipt_number receipt,'course' source,s.referred_by_user_id referrer_id,NULLIF(TRIM(CONCAT_WS(' ',referrer.first_name,referrer.last_name)),'') referrer_name
   FROM payment_details pd JOIN payments p ON p.id=pd.payment_id
   JOIN enrollments e ON e.id=p.enrollment_id JOIN students s ON s.id=e.student_id JOIN courses c ON c.id=e.course_id
   LEFT JOIN users referrer ON referrer.id=s.referred_by_user_id
   JOIN branches b ON b.id=e.branch_id LEFT JOIN users collector ON collector.id=pd.received_by
   LEFT JOIN LATERAL (SELECT receipt_number FROM receipts WHERE payment_detail_id=pd.id ORDER BY created_at DESC,id DESC LIMIT 1) r ON TRUE
   LEFT JOIN LATERAL (SELECT a.id,a.metadata FROM audit_logs a WHERE a.entity_id=e.id AND a.action='STUDENT_ADDITIONAL_ENROLLMENT_CREATED' ORDER BY a.created_at DESC,a.id DESC LIMIT 1) benefit ON TRUE
   WHERE pd.status='ACTIVE' AND p.status<>'anulado' AND pd.created_at>=$1::date AND pd.created_at<($2::date+INTERVAL '1 day')
   UNION ALL
   SELECT st.id,st.customer_identification,st.customer_name,sc.name,b.id,b.name,st.paid_at::text,st.amount,st.amount,0,0,
    NULL::text,jsonb_build_array(st.payment_method),FALSE,TRIM(CONCAT_WS(' ',collector.first_name,collector.last_name)),r.receipt_number,'service',NULL::uuid,NULL::text
   FROM service_transactions st JOIN service_catalog sc ON sc.id=st.service_id JOIN branches b ON b.id=st.branch_id
   LEFT JOIN users collector ON collector.id=st.received_by LEFT JOIN service_receipts r ON r.transaction_id=st.id
   WHERE st.status='PAID' AND st.paid_at>=$1::date AND st.paid_at<($2::date+INTERVAL '1 day')
  ) records WHERE ($3::uuid IS NULL OR records.branch_id=$3 OR EXISTS(
   SELECT 1 FROM branches home JOIN branches target ON target.id=records.branch_id AND target.city_id=home.city_id WHERE home.id=$3 AND home.city_id IS NOT NULL
  )) ORDER BY record_date,id`,[filters.from,filters.to,filters.branch]);
  return this.cashReport(filters,result.rows.map(row=>({...row,product_type:row.source==='service'?'services':this.courseType(row.course)})));
 }
 static async cashReport(filters,rawRows){
  const branches=(await db.query(`SELECT b.id,b.name FROM branches b WHERE b.active=TRUE AND($1::uuid IS NULL OR b.id=$1 OR EXISTS(SELECT 1 FROM branches home WHERE home.id=$1 AND home.city_id IS NOT NULL AND b.city_id=home.city_id)) ORDER BY b.name`,[filters.branch])).rows;
  if(filters.branchId&&!branches.some(b=>b.id===filters.branchId))throw createError(403,'No tienes acceso a esa sucursal');
  const selected=rawRows.filter(row=>
   (!filters.branchId||row.branch_id===filters.branchId)
   &&(!filters.referrer||(filters.referrer==='ANY'?Boolean(row.referrer_id):filters.referrer==='NONE'?!row.referrer_id:row.referrer_id===filters.referrer))
   &&(!filters.courseType||row.product_type===filters.courseType)
   &&(!filters.promotion||this.promotionKey(row)===filters.promotion)
   &&(!filters.method||(row.payment_methods||[]).some(m=>String(m).toLowerCase()===filters.method)||(filters.type==='sales'&&filters.method==='transferencia'&&row.pending_transfer)));
  const rows=selected.map(row=>({id:row.id,record_date:row.record_date,identification:row.identification,student_name:row.student_name,branch:row.branch,course:row.course,
   amount:row.amount,discount:row.discount,paid:row.paid,balance:row.balance,payment_methods:this.paymentMethods(row),promotion:this.promotion(row),promotion_key:this.promotionKey(row),referrer_id:row.referrer_id||null,referrer_name:row.referrer_name||(row.referrer_id?'Referido registrado':'Sin referido'),registered_by:row.registered_by||'Sin informacion',receipt:row.receipt||'',pending_transfer:Boolean(row.pending_transfer)}));
  const cents=value=>Math.round(Number(value||0)*100);
  const totals={sales:rows.length,records:rows.length,paid:rows.reduce((sum,r)=>sum+cents(r.paid),0)/100,amount:rows.reduce((sum,r)=>sum+cents(r.amount),0)/100,balance:filters.type==='sales'?rows.reduce((sum,r)=>sum+cents(r.balance),0)/100:0,withoutAccount:rows.filter(r=>r.amount===null).length};
  return {filters,rows,totals,options:{branches,referrers:[...new Map(rawRows.filter(r=>r.referrer_id).map(r=>[r.referrer_id,{value:r.referrer_id,label:r.referrer_name||'Referido registrado'}])).values()].sort((a,b)=>a.label.localeCompare(b.label,'es')),promotions:this.promotions.map(([value,label])=>({value,label}))}};
 }
 static cashColumns(type){
  const common=[['record_date',type==='sales'?'Fecha de inscripcion':'Fecha de cobro',22],['identification','Cedula',16],['student_name','Estudiante / cliente',42],['branch','Sucursal',30],['course','Curso / servicio',28]];
  return [...common,...(type==='sales'?[['amount','Precio final',18],['discount','Descuento',18],['paid','Cobrado confirmado',22],['balance','Saldo pendiente',20]]:[['paid','Cobrado confirmado',22],['receipt','Comprobante',24]]),['payment_methods','Metodo de pago',34],['promotion','Promocion',38],['referrer_name','Referido por',34],['registered_by',type==='sales'?'Registrado por':'Cobrado por',34]];
 }
 static async exportCash(actor,report,context){
  const {type,from,to}=report.filters,title=type==='sales'?'Ventas':'Cobros registrados';
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet(title);
  book.title=`${title} ${from} al ${to}`;
  sheet.columns=this.cashColumns(type).map(([key,header,width])=>({key,header,width}));
  report.rows.forEach(row=>sheet.addRow({...row,record_date:String(row.record_date||'').slice(0,19).replace('T',' '),...Object.fromEntries(['amount','discount','paid','balance'].map(key=>[key,row[key]===null?null:Number(row[key]||0)]))}));
  sheet.addRow({identification:'TOTAL',paid:report.totals.paid,...(type==='sales'?{amount:report.totals.amount,balance:report.totals.balance}:{})}).font={bold:true};
  for(const column of sheet.columns){if(['amount','discount','paid','balance'].includes(column.key))column.numFmt='$0.00';column.alignment={vertical:'top',wrapText:true};}
  sheet.getColumn('identification').numFmt='@';sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:sheet.columnCount}};
  const buffer=await book.xlsx.writeBuffer();
  await Audit.log({userId:actor.id,role:actor.role,branchId:report.filters.branch,action:type==='sales'?'CASH_SALES_EXPORT':'CASH_COLLECTIONS_EXPORT',module:'CAJA',entityType:'REPORT',metadata:{...report.filters,rows:report.rows.length},requestContext:context});
  return {buffer,filename:`${type==='sales'?'ventas':'cobros'}-${from}-${to}.xlsx`};
 }
}
module.exports=CashSalesReportService;
