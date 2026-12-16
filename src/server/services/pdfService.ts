import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export interface MarksheetPdfInput {
  institutionName: string;
  institutionAddress: string;
  institutionEmail: string;
  marksheetCode: string;
  version: number;
  isSuperseded: boolean;
  studentName: string;
  usn: string;
  departmentName: string;
  programName: string;
  academicYearLabel: string;
  semesterLabel: string;
  overallResultStatus: string;
  totalMarksObtained: number;
  totalMaxMarks: number;
  percentage: number;
  sgpa: number;
  cgpa: number;
  publishedAt: Date;
  snapshotHash: string;
  signatureKeyId: string | null;
  signatureBase64: string | null;
  verificationUrl: string;
  subjects: Array<{
    subjectCode: string;
    subjectName: string;
    credits: number;
    internalObtained: number;
    internalMax: number;
    externalObtained: number;
    externalMax: number;
    totalObtained: number;
    totalMax: number;
    grade: string;
    gradePoint: number;
    status: string;
  }>;
}

export async function generateMarksheetPdfBuffer(data: MarksheetPdfInput): Promise<Buffer> {
  const qrBuffer = await QRCode.toBuffer(data.verificationUrl, {
    type: 'png',
    width: 130,
    margin: 1,
    color: { dark: '#0f2142', light: '#ffffff' },
  });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;
    const navy = '#0f2142';
    const slate = '#334155';
    const muted = '#64748b';
    const lightBg = '#f8fafc';
    const borderCol = '#cbd5e1';

    // Outer official frame
    doc.rect(28, 28, doc.page.width - 56, doc.page.height - 56).lineWidth(1.5).stroke(navy);
    doc.rect(32, 32, doc.page.width - 64, doc.page.height - 64).lineWidth(0.5).stroke(borderCol);

    // Header band
    doc.rect(40, 40, pageWidth, 82).fill(navy);

    // Logo if present on disk
    const logoPath = path.resolve(process.cwd(), 'src/assets/images/university_crest_seal_1796285531596.jpg');
    if (fs.existsSync(logoPath)) {
      try {
        doc.image(logoPath, 50, 48, { width: 64, height: 64 });
      } catch {
        // Fallback silently if image unreadable
      }
    }

    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(15)
      .text(data.institutionName.toUpperCase(), 126, 52, { width: pageWidth - 100 });

    doc
      .fillColor('#cbd5e1')
      .font('Helvetica')
      .fontSize(9)
      .text(data.institutionAddress, 126, 72, { width: pageWidth - 100 });

    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text('OFFICIAL STATEMENT OF MARKS', 126, 94, { width: pageWidth - 100 });

    // Superseded banner if applicable
    let cursorY = 134;
    if (data.isSuperseded) {
      doc.rect(40, cursorY, pageWidth, 24).fill('#fef2f2').stroke('#dc2626');
      doc
        .fillColor('#991b1b')
        .font('Helvetica-Bold')
        .fontSize(9)
        .text('NOTICE: THIS MARKSHEET HAS BEEN SUPERSEDED BY AN AUTHORIZED CORRECTION.', 48, cursorY + 7);
      cursorY += 32;
    }

    // Marksheet ID & Status metadata strip
    doc.rect(40, cursorY, pageWidth, 26).fill(lightBg).stroke(borderCol);
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(`Marksheet ID: ${data.marksheetCode} (v${data.version})`, 50, cursorY + 8)
      .text(`Status: ${data.overallResultStatus.replace(/_/g, ' ').toUpperCase()}`, 260, cursorY + 8)
      .text(`Published: ${data.publishedAt.toISOString().slice(0, 10)}`, 420, cursorY + 8);
    cursorY += 36;

    // Student details grid
    doc.rect(40, cursorY, pageWidth, 72).stroke(borderCol);
    doc.fillColor(muted).font('Helvetica').fontSize(8.5);
    doc.text('STUDENT NAME', 50, cursorY + 10);
    doc.text('USN / REGISTRATION NO.', 310, cursorY + 10);
    doc.text('DEPARTMENT', 50, cursorY + 40);
    doc.text('PROGRAM / COURSE', 310, cursorY + 40);

    doc.fillColor(navy).font('Helvetica-Bold').fontSize(10);
    doc.text(data.studentName, 50, cursorY + 21, { width: 245 });
    doc.text(data.usn, 310, cursorY + 21, { width: 200 });
    doc.text(data.departmentName, 50, cursorY + 51, { width: 245 });
    doc.text(`${data.programName} (${data.academicYearLabel} · ${data.semesterLabel})`, 310, cursorY + 51, {
      width: 235,
    });
    cursorY += 84;

    // Marks Table Header
    const cols = [
      { label: 'Code', x: 40, w: 58, align: 'left' as const },
      { label: 'Subject Title', x: 98, w: 162, align: 'left' as const },
      { label: 'Cr', x: 260, w: 26, align: 'right' as const },
      { label: 'Internal', x: 286, w: 54, align: 'right' as const },
      { label: 'External', x: 340, w: 54, align: 'right' as const },
      { label: 'Total', x: 394, w: 56, align: 'right' as const },
      { label: 'Grade', x: 450, w: 40, align: 'center' as const },
      { label: 'GP', x: 490, w: 30, align: 'right' as const },
      { label: 'Result', x: 520, w: 35, align: 'center' as const },
    ];

    doc.rect(40, cursorY, pageWidth, 24).fill(navy);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
    for (const col of cols) {
      doc.text(col.label, col.x + 4, cursorY + 7, { width: col.w - 8, align: col.align });
    }
    cursorY += 24;

    // Table Rows
    data.subjects.forEach((subj, idx) => {
      const rowH = 26;
      if (idx % 2 === 1) {
        doc.rect(40, cursorY, pageWidth, rowH).fill('#f8fafc');
      }
      doc.rect(40, cursorY, pageWidth, rowH).stroke(borderCol);
      doc.fillColor(slate).font('Helvetica').fontSize(8.5);

      doc.font('Helvetica-Bold').text(subj.subjectCode, cols[0].x + 4, cursorY + 8, { width: cols[0].w - 8 });
      doc.font('Helvetica').text(subj.subjectName, cols[1].x + 4, cursorY + 8, { width: cols[1].w - 8, ellipsis: true });
      doc.text(String(subj.credits), cols[2].x + 4, cursorY + 8, { width: cols[2].w - 8, align: 'right' });
      doc.text(`${subj.internalObtained}/${subj.internalMax}`, cols[3].x + 4, cursorY + 8, {
        width: cols[3].w - 8,
        align: 'right',
      });
      doc.text(`${subj.externalObtained}/${subj.externalMax}`, cols[4].x + 4, cursorY + 8, {
        width: cols[4].w - 8,
        align: 'right',
      });
      doc.font('Helvetica-Bold').text(`${subj.totalObtained}/${subj.totalMax}`, cols[5].x + 4, cursorY + 8, {
        width: cols[5].w - 8,
        align: 'right',
      });
      doc.text(subj.grade, cols[6].x + 4, cursorY + 8, { width: cols[6].w - 8, align: 'center' });
      doc.font('Helvetica').text(subj.gradePoint.toFixed(1), cols[7].x + 4, cursorY + 8, {
        width: cols[7].w - 8,
        align: 'right',
      });
      doc.text(subj.status, cols[8].x + 2, cursorY + 8, { width: cols[8].w - 4, align: 'center' });

      cursorY += rowH;
    });

    cursorY += 14;

    // Summary Strip
    doc.rect(40, cursorY, pageWidth, 48).fill(lightBg).stroke(navy);
    doc.fillColor(muted).font('Helvetica').fontSize(8);
    doc.text('GRAND TOTAL', 52, cursorY + 9);
    doc.text('PERCENTAGE', 180, cursorY + 9);
    doc.text('SGPA', 300, cursorY + 9);
    doc.text('CGPA', 390, cursorY + 9);
    doc.text('RESULT STATUS', 465, cursorY + 9);

    doc.fillColor(navy).font('Helvetica-Bold').fontSize(12);
    doc.text(`${data.totalMarksObtained} / ${data.totalMaxMarks}`, 52, cursorY + 22);
    doc.text(`${data.percentage.toFixed(2)}%`, 180, cursorY + 22);
    doc.text(data.sgpa.toFixed(2), 300, cursorY + 22);
    doc.text(data.cgpa.toFixed(2), 390, cursorY + 22);
    doc.fontSize(10).text(data.overallResultStatus.replace(/_/g, ' ').toUpperCase(), 465, cursorY + 24);

    cursorY += 66;

    // Cryptographic Verification & QR Code block
    doc.rect(40, cursorY, pageWidth, 128).stroke(borderCol);
    doc.image(qrBuffer, 52, cursorY + 12, { width: 102, height: 102 });

    doc.fillColor(navy).font('Helvetica-Bold').fontSize(9.5).text('CRYPTOGRAPHIC INTEGRITY & AUTHENTICITY VERIFICATION', 170, cursorY + 14);
    doc
      .fillColor(slate)
      .font('Helvetica')
      .fontSize(8)
      .text(
        'This academic transcript is tamper-evident and cryptographically signed by the Office of the Controller of Examinations. Scan the QR code or visit the verification URL below to confirm authenticity and check whether this record is current or superseded.',
        170,
        cursorY + 30,
        { width: pageWidth - 144 }
      );

    doc.font('Courier').fontSize(7.5).fillColor(navy);
    doc.text(`Snapshot SHA-256: ${data.snapshotHash}`, 170, cursorY + 68, { width: pageWidth - 144 });
    doc.text(`Signing Key ID:   ${data.signatureKeyId || 'N/A'} (Ed25519)`, 170, cursorY + 80, {
      width: pageWidth - 144,
    });
    doc.text(`Verify URL:       ${data.verificationUrl}`, 170, cursorY + 92, { width: pageWidth - 144 });

    // Signature footer
    const footerY = doc.page.height - 96;
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(9);
    doc.text('Digitally Signed & Authorized', 360, footerY, { align: 'right', width: pageWidth - 320 });
    doc.fillColor(muted).font('Helvetica').fontSize(8.5);
    doc.text('Controller of Examinations', 360, footerY + 14, { align: 'right', width: pageWidth - 320 });
    doc.text(data.institutionEmail, 40, footerY + 14);

    doc.end();
  });
}
