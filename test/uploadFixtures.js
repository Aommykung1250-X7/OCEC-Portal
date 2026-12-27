export const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
export const jpgBytes = Buffer.from('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAB//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAFYaP/2Q==', 'base64');

// Two actual pages with a dark rectangle, so a blank canvas cannot pass.
export function reviewPdf() {
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents 5 0 R >>';
  const content = '0 g 20 20 160 260 re f';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', page, page,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let pdf = '%PDF-1.4\n';
  let table = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((value, index) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
  });
  return Buffer.from(pdf + table + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}
