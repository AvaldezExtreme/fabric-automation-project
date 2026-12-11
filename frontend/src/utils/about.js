// FACE authorship - one place for the creator / copyright wording shown in the app
// (footer, sign-in page, topology PDF, Help > About).
// The backend has its own copy in backend/services/attribution.js - keep both in step.

export const CREATOR = 'Claudio Alexander Valdez';
export const COPYRIGHT_YEAR = '2026';
export const PRODUCT = 'FACE - Fabric Auto Configuration Engine';
export const COPYRIGHT = `© ${COPYRIGHT_YEAR} ${CREATOR}`;
export const BUILT_WITH = 'Built with Claude (Anthropic)';

// Open-source projects FACE ships with (package.json dependencies).
export const OPEN_SOURCE = {
  'Web app': ['React', 'vis.js', 'jsPDF', 'html2canvas', 'JSZip', 'Papa Parse', 'Axios', 'Lucide icons', 'DM Sans (Fontsource)'],
  'Server': ['Express', 'Helmet', 'express-rate-limit', 'Multer', 'SheetJS (xlsx)', 'ExcelJS', 'csv-stringify', 'jsonwebtoken', 'bcryptjs', 'node-postgres (pg)', 'uuid', 'dotenv', 'cors']
};
