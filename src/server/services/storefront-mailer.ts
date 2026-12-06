import nodemailer from "nodemailer";

function config() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM;
  const fixture = process.env.STOREFRONT_SYNTHETIC_ONLY === "1" && host==="127.0.0.1" && port===8465;
  if (!host || !user || !pass || !from || (!fixture && ![465, 587].includes(port))) return null;
  return { host, port, secure: fixture || port === 465, requireTLS: port === 587, auth: { user, pass }, from };
}
export function storefrontMailReady() {
  return config() !== null;
}
export async function sendStorefrontCode(to: string, code: string) {
  const settings = config();
  if (!settings) throw new Error("Storefront SMTP is not configured");
  const {from, ...smtp} = settings;
  const transport = nodemailer.createTransport({
    ...smtp, connectionTimeout: 7000, greetingTimeout:7000, socketTimeout:10000,
    tls:{rejectUnauthorized:true,minVersion:"TLSv1.2"},
  });
  await transport.sendMail({from,to,subject:"Код входа ХЛЕБНО",text:`Код входа: ${code}. Действует 10 минут. Если вы не запрашивали код, ничего делать не нужно.`});
}
