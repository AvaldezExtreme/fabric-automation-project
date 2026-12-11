// FACE authorship - one place for the creator / copyright wording used in
// generated configs, the Site Engine template and the Excel template.
// The frontend has its own copy in frontend/src/utils/about.js - keep both in step.
//
// Configs use plain ASCII "(c)": switch consoles and the Site Engine SOAR flow
// are not trusted with non-ASCII characters, even inside comments.

export const CREATOR = 'Claudio Alexander Valdez';
export const COPYRIGHT_YEAR = '2026';
export const PRODUCT = 'FACE - Fabric Auto Configuration Engine';

// One comment line for the top of every generated file (prefix '#' or '##').
export const configCreditLine = (prefix = '#') =>
  `${prefix} Built with ${PRODUCT}, (c) ${COPYRIGHT_YEAR} ${CREATOR}`;

// Spreadsheet / document wording (non-config output, so the real symbol is fine).
export const copyrightText = `© ${COPYRIGHT_YEAR} ${CREATOR}`;
