// The same password rules as the cloud (cloud/functions/pos-api/core.js), for instant feedback.
// The cloud checks again; this only saves a round trip.
export const PW_MIN = 6;
export const PW_MAX = 12;
export const TEMP_MIN = 4;
const PW_CHARS = /^[A-Za-z0-9!@#$%^&*._-]+$/;
const COMMON = ['password', 'passw0rd', 'qwerty', 'qwerty123', 'abc123', 'abcdef', 'abcd1234', 'admin', 'admin123',
  'iloveyou', '111111', '123123', '123456', '1234567', '12345678', '666666', '888888', '88888888', '000000', 'a123456'];
const SEQS = ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'zyxwvutsrqponmlkjihgfedcba', 'qwertyuiop', 'asdfghjkl'];

export const PASSWORD_HINT = `${PW_MIN}–${PW_MAX} 位，可用大小写字母（区分大小写）、数字和 !@#$%^&*._- ；不要用重复、连续或常见的密码`;

export function passwordProblem(pw: string, opts: { temp?: boolean; avoid?: (string | undefined)[] } = {}): string | null {
  const min = opts.temp ? TEMP_MIN : PW_MIN;
  if (pw.length < min || pw.length > PW_MAX) return `密码须为 ${min}–${PW_MAX} 位`;
  if (!PW_CHARS.test(pw)) return '密码只能使用大小写字母、数字和 !@#$%^&*._- 这些符号';
  if (opts.temp) return null;
  const low = pw.toLowerCase();
  if (/^(.)\1+$/.test(pw) || SEQS.some((q) => q.includes(low)) || COMMON.includes(low)) return '密码太简单，请不要用重复、连续或常见的密码';
  if ((opts.avoid ?? []).some((x) => x && x.toLowerCase() === low)) return '密码不能与工号、账号名或邮箱相同';
  return null;
}

/** A temporary password for a reset: 8 characters, easy to read out (no 0/O, 1/l/I). */
export function randomTempPassword() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const a = crypto.getRandomValues(new Uint32Array(8));
  return Array.from(a, (n) => chars[n % chars.length]).join('');
}
