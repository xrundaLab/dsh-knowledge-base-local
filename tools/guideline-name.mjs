/**
 * Guideline file-name parsing shared by the import and evaluation tools.
 *
 *  2026版CSCO结直肠癌诊疗指南.pdf
 *    → { year: '2026', society: 'CSCO', disease: '结直肠癌',
 *        tags: ['指南', 'CSCO', '2026', '结直肠癌'] }
 */
export function parseGuidelineFile(fileName) {
  const base = String(fileName ?? '').replace(/\.pdf$/i, '').trim()
  const year = (/(20\d{2})版/.exec(base) ?? [])[1] ?? ''
  const society = (/(CSCO|NCCN|ESMO|ASCO|ESGO|CSGO|CACA)/i.exec(base) ?? [])[1] ?? ''
  let disease = base
  if (year !== '') disease = disease.replace(new RegExp(`${year}版`), '')
  if (society !== '') disease = disease.replace(new RegExp(society, 'i'), '')
  disease = disease.replace(/(临床应用指南|临床实践指南|诊疗指南|指南)$/, '').trim()
  const tags = ['指南', society.toUpperCase(), year, disease].filter((tag) => tag !== '')
  return { base, year, society: society.toUpperCase(), disease, tags }
}
