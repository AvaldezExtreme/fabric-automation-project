// District web-server password (Claudio's format): district initials +
// 4 digits + 2 of @ # * - e.g. HCS4821@*. Only letters, digits and @#* are
// allowed: ? opens CLI help, ; splits Site Engine commands, $ is a template
// variable, ! and " break config files. The generator accepts 8-20 chars
// (FE 9.4 minimum 8, CmdRef p.752-753).

const SPECIALS = '@#*';
export const WEB_PASSWORD_RE = /^[A-Za-z0-9@#*]{8,20}$/;

export const districtInitials = (name) => {
  const words = String(name || '').toUpperCase().match(/[A-Z]+/g) || [];
  const initials = words.map(w => w[0]).join('');
  if (initials.length >= 2) return initials.substring(0, 6);
  return (words[0] || 'FACE').substring(0, 4);
};

const randomInt = (n) => {
  const buf = new Uint32Array(1);
  (globalThis.crypto || window.crypto).getRandomValues(buf);
  return buf[0] % n;
};

export const generateWebPassword = (districtName) => {
  const digits = Array.from({ length: 4 }, () => randomInt(10)).join('');
  const specials = Array.from({ length: 2 }, () => SPECIALS[randomInt(SPECIALS.length)]).join('');
  return `${districtInitials(districtName)}${digits}${specials}`;
};
