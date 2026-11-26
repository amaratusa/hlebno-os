import bcrypt from "bcryptjs";

const COST = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Политика паролей: не короче 10 символов, буквы и цифры. */
export function passwordProblems(p: string): string | null {
  if (p.length < 10) return "Пароль должен быть не короче 10 символов";
  if (p.length > 128) return "Пароль слишком длинный";
  if (!/[A-Za-zА-Яа-яЁё]/.test(p) || !/\d/.test(p)) return "Пароль должен содержать буквы и цифры";
  return null;
}

let dummyHash: string | null = null;
/** Выравнивание времени ответа для несуществующих пользователей. */
export async function dummyVerify(plain: string): Promise<void> {
  dummyHash ??= await bcrypt.hash("dummy-password-0", COST);
  await bcrypt.compare(plain, dummyHash);
}
