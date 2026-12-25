// Fictional data for static previews only. The API-backed portal never loads these records.
export function demoRegistrationSchedule(today) {
  const offset = (days) => {
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  return { openDate: offset(-14), closeDate: offset(30), editCloseDate: offset(30), examDate: offset(45) };
}

export function createHomeDemoApplications(profile, examCatalog, papers = []) {
  const deadline = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const samples = [
    ['OCEC-DEMO-01842', 'Nicha Srisawat', 'confirmed', 'self', 'hkiso', '010001', '1234'],
    ['OCEC-DEMO-01843', 'Nicha Srisawat', 'pending', 'self', 'bbb', '', '1234'],
    ['OCEC-DEMO-01844', 'Pimchanok Suksai', 'confirmed', 'school', 'hkiso', '010002', '5678'],
    ['OCEC-DEMO-01846', 'Mali Example', 'confirmed', 'self', 'hkico', '010004', '2468'],
    ['OCEC-DEMO-01845', 'Thanakrit Jaidee', 'confirmed', 'school', 'hkiso', '010003', '9012'],
  ];
  return samples.flatMap(([id,candidate,status,source,competitionId,examNumber,phoneLast4]) => {
    const exam=examCatalog.find(e=>e.competitionId===competitionId && e.roundType==='HEAT');
    if(!exam)return [];
    const [firstName,lastName]=candidate.split(' ');
    const phone='080000'+phoneLast4;
    const paper = source === 'self' && papers.find(item => item.competitionId === competitionId);
    const pastPapersTotal = paper ? paper.price : 0;
    const totalPayment = 655 + pastPapersTotal;
    const school=source==='school' && candidate.startsWith('Pimchanok')?'OCEC Sample School':'Sample Academy';
    return [{id,candidate,status,source,school,year:exam.year,kind:'Heat',roundType:'HEAT',exam:exam.title,
      nameParts:{firstName,lastName}, contactEmail:profile.email,phone,phoneLast4,
      ...(source === 'school' && { coordinatorEmail: 'coordinator@example.test' }),
      owner:source==='self'?'candidate':'coordinator',groupName:source==='school'?'OCEC Sample Group':'',batchId:source==='school'?'DEMO-SCHOOL-001':null,
      submitted:new Date().toISOString(),editDeadline:exam.editCloseDate || deadline,canEdit:status==='confirmed',
      grade:'PRIMARY 3',format:'Online Exam',examEmail:profile.email,center:'Online',
      registrationFee:655,totalPayment,invoiceTotal:source==='school'?1310:totalPayment,
      pastPapers:paper ? [{ ...paper, fee: paper.price, quantity: 1 }] : [],pastPapersTotal,
      studentInformation:{firstName,lastName,thaiFirstName:'',thaiLastName:'',school,email:profile.email,phone,address1:'99 ถนนตัวอย่าง',city:'พญาไท',province:'กรุงเทพมหานคร',postalCode:'10400'},
      competitions:[{id:competitionId,name:exam.title,short:competitionId.toUpperCase(),roundId:exam.id,roundType:'HEAT',grade:'PRIMARY 3',format:'Online',examEmail:profile.email,fee:655,examNumber,applicationItemId:id+'-item',center:'Online'}],
    }];
  });
}
export function createDemoResultWorkflows(applications) {
  const workflows={};
  for(const app of applications.filter(a=>a.status==='confirmed'))for(const item of app.competitions){
    const workflow=workflows[item.roundId] ||= {published:true,publishedAt:new Date().toISOString(),rows:[]};
    workflow.rows.push({applicationId:app.id,applicationItemId:item.applicationItemId,candidateNo:item.examNumber,candidateName:app.candidate,schoolName:app.school,grade:item.grade,award:app.source==='self'?'GOLD AWARD':'SILVER AWARD',source:app.source,phoneLast4:app.phoneLast4});
  }
  return workflows;
}
