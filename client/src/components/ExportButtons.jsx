/**
 * Export evaluation results as multi-sheet XLSX.
 *
 * Sheet 1 — "Student Results":
 *   Roll No | Q1 | Q2 | … | Total Marks | Percentage | Grade
 *
 * Sheet 2 — "Summary" (Metric / Value):
 *   Total Students, Average Marks, Highest Marks, Lowest Marks,
 *   Average Percentage, Pass Rate (>40%), Distinction Rate (>75%)
 *
 * Folder name → class name and xlsx filename.
 */
import * as XLSX from 'xlsx';

function buildWorkbook(results, fileGroups, maxMarks) {
  const perQ = maxMarks || 10;

  // ── filename → class mapping ─────────────────────────────────────
  const classMap = {};
  for (const g of (fileGroups || [])) {
    const name = g.type === 'folder' ? g.name : '';
    for (const f of g.files || []) {
      classMap[f.name.replace(/\.pdf$/i, '')] = name;
    }
  }

  const valid = results.filter((r) => !r.error);
  if (!valid.length) return null;

  const maxQ = Math.max(...valid.map((r) => (r.questions || []).length), 0);

  // ────────────────────── Sheet 1: Student Results ──────────────────
  const headers = ['Roll No'];
  for (let q = 1; q <= maxQ; q++) headers.push(`Q${q}`);
  headers.push('Total Marks', 'Percentage', 'Grade');

  const rows = valid.map((r) => {
    const rollNo = r.studentFile.includes('/')
      ? r.studentFile.split('/').pop()
      : r.studentFile;
    const row = [rollNo];
    for (let q = 0; q < maxQ; q++) {
      const question = (r.questions || [])[q];
      row.push(question ? (question.scoreOutOfMax ?? question.scoreOutOf10 ?? 0) : 0);
    }
    row.push(
      r.totalScore,
      r.percentage,
      r.grade,
    );
    return row;
  });

  const ws1 = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws1['!cols'] = headers.map((h, i) => {
    const maxLen = Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length));
    return { wch: Math.min(20, Math.max(8, maxLen + 2)) };
  });

  // ────────────────────── Sheet 2: Summary ──────────────────────────
  const totalStudents = valid.length;
  const totalMarks = valid.map((r) => r.totalScore);
  const avgMarks = +(totalMarks.reduce((a, b) => a + b, 0) / totalStudents).toFixed(2);
  const highest = +Math.max(...totalMarks).toFixed(2);
  const lowest = +Math.min(...totalMarks).toFixed(2);
  const avgPct = +(valid.reduce((s, r) => s + r.percentage, 0) / totalStudents).toFixed(2);
  const passRate = +((valid.filter((r) => r.percentage >= 40).length / totalStudents) * 100).toFixed(1);
  const distinctionRate = +((valid.filter((r) => r.percentage >= 75).length / totalStudents) * 100).toFixed(1);

  const summaryData = [
    ['Metric', 'Value'],
    ['Total Students', totalStudents],
    ['Average Marks', avgMarks],
    ['Highest Marks', highest],
    ['Lowest Marks', lowest],
    ['Average Percentage', avgPct],
    ['Pass Rate (>40%)', `${passRate}%`],
    ['Distinction Rate (>75%)', `${distinctionRate}%`],
  ];

  const ws2 = XLSX.utils.aoa_to_sheet(summaryData);
  ws2['!cols'] = [{ wch: 22 }, { wch: 12 }];

  // ────────────────────── Sheet 3: Detailed Feedback ────────────────
  const hasFeedback = valid.some((r) =>
    (r.questions || []).some((q) => q.feedback)
  );

  let ws3 = null;
  if (hasFeedback) {
    const fbHeaders = ['Student', 'Question', 'Score', 'Grade', 'AI Feedback'];
    const fbRows = [];
    for (const r of valid) {
      const name = r.studentFile || 'Unknown';
      for (const q of (r.questions || [])) {
        if (q.feedback) {
          fbRows.push([
            name,
            `Q${q.questionNumber}`,
            `${q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0}/${q.maxMarks || perQ}`,
            q.grade || '',
            q.feedback,
          ]);
        }
      }
    }
    if (fbRows.length) {
      ws3 = XLSX.utils.aoa_to_sheet([fbHeaders, ...fbRows]);
      ws3['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 8 }, { wch: 80 }];
    }
  }

  // ────────────────────── Build workbook ────────────────────────────
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Student Results');
  XLSX.utils.book_append_sheet(wb, ws2, 'Summary');
  if (ws3) XLSX.utils.book_append_sheet(wb, ws3, 'Detailed Feedback');
  return wb;
}

export default function ExportButtons({ results, fileGroups, maxMarks }) {
  const handleExport = () => {
    const wb = buildWorkbook(results, fileGroups, maxMarks);
    if (!wb) return;
    const folder = (fileGroups || []).find((g) => g.type === 'folder');
    const rawName = folder ? folder.name : 'evaluation_results';
    // Strip path separators and characters unsafe in filenames
    const fileName = rawName.replace(/[/\\:*?"<>|]/g, '_').trim() || 'evaluation_results';
    XLSX.writeFile(wb, `${fileName}.xlsx`);
  };

  return (
    <button onClick={handleExport} className="btn-secondary text-xs">
      <svg className="mr-1.5 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
      Export XLSX
    </button>
  );
}
